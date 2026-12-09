const crypto = require('crypto');
const { AccountError, publicUser, loanEligibility, startInvestment, matureInvestment, transferSavings, requestLoan, repayLoan, money, availableBalance, history, roundMoney } = require('./products');

module.exports = function registerAccountRoutes(app, { db }) {
    function authenticatedPhone(req) {
        const phone = req.body?.phone || req.params?.phone;
        const header = req.headers.authorization || '';
        const token = header.startsWith('Bearer ') ? header.slice(7) : '';
        if (typeof phone !== 'string' || !/^0[17]\d{8}$/.test(phone) || !token) throw new AccountError('Session expired. Please log in again.', 401);
        return { phone, token };
    }

    // All wallet changes read the latest balance inside the same transaction.
    // A per-request receipt makes retries safe, including a timed-out loan request.
    async function transact(req, operation, buildPatch, requireRequestId = true) {
        const { phone, token } = authenticatedPhone(req);
        const key = req.body.requestId;
        if (requireRequestId && (typeof key !== 'string' || !/^[a-zA-Z0-9-]{16,80}$/.test(key))) throw new AccountError('A valid request ID is required. Please try again.');
        const userRef = db.collection('users').doc(phone);
        const receiptRef = key ? userRef.collection('requests').doc(key) : null;
        return db.runTransaction(async transaction => {
            const snapshot = await transaction.get(userRef);
            const user = snapshot.exists ? { ...snapshot.data(), phone } : null;
            if (!user || user.authToken !== token) throw new AccountError('Session expired. Please log in again.', 401);
            const receipt = receiptRef ? await transaction.get(receiptRef) : null;
            if (receipt?.exists) {
                if (receipt.data().operation !== operation) throw new AccountError('This request ID has already been used.', 409);
                return { success: true, user: publicUser(user), replayed: true, result: receipt.data().result };
            }
            const now = Date.now();
            const { patch, result = {} } = await buildPatch(user, now, transaction);
            if (patch) transaction.update(userRef, patch);
            if (receiptRef) transaction.set(receiptRef, { operation, result, createdAt: now });
            return { success: true, user: publicUser({ ...user, ...patch }, now), ...result, result };
        });
    }

    function route(path, operation, buildPatch, requireRequestId = true) {
        app.post(path, async (req, res) => {
            try { res.json(await transact(req, operation, (user, now, transaction) => buildPatch(user, now, req.body, transaction), requireRequestId)); }
            catch (error) {
                if (!(error instanceof AccountError)) console.error(`${operation} failed:`, error.message);
                res.status(error.status || 500).json({ error: error instanceof AccountError ? error.message : 'Could not update your account. Please try again.' });
            }
        });
    }

    app.get('/api/loans/:phone', async (req, res) => {
        try {
            const { phone, token } = authenticatedPhone(req);
            const snapshot = await db.collection('users').doc(phone).get();
            if (!snapshot.exists || snapshot.data().authToken !== token) throw new AccountError('Session expired. Please log in again.', 401);
            const user = snapshot.data();
            res.json({ eligibility: loanEligibility(user), activeLoan: user.activeLoan || null });
        } catch (error) { res.status(error.status || 500).json({ error: error.status ? error.message : 'Could not check loan eligibility.' }); }
    });

    route('/api/invest', 'investment', (user, now, body) => ({ patch: startInvestment(user, Number(body.amount), crypto.randomUUID(), now) }), false);
    route('/api/check-matured', 'investment_maturity', (user, now) => {
        const patch = matureInvestment(user, now);
        return { patch, result: { matured: Boolean(patch) } };
    }, false);
    route('/api/savings/transfer', 'savings_transfer', (user, now, body) => ({ patch: transferSavings(user, body.amount, body.direction, now) }));
    route('/api/loans/request', 'loan_request', (user, now, body) => {
        const patch = requestLoan(user, body.amount, body.requestId, now);
        return { patch, result: { loanId: patch.activeLoan.id } };
    });
    route('/api/loans/repay', 'loan_repayment', (user, now, body) => ({ patch: repayLoan(user, body.amount, now) }));
    route('/api/withdraw', 'withdrawal', (user, now, body, transaction) => {
        const amount = money(Number(body.amount));
        if (amount < 200) throw new AccountError('Minimum withdrawal is KES 200.');
        if (typeof body.withdrawPhone !== 'string' || !/^0[17]\d{8}$/.test(body.withdrawPhone)) throw new AccountError('A valid M-Pesa number is required.');
        if (amount > availableBalance(user)) throw new AccountError('Insufficient available wallet balance.');
        const withdrawalRef = db.collection('withdrawals').doc();
        transaction.set(withdrawalRef, { phone: user.phone, withdrawPhone: body.withdrawPhone, amount, status: 'pending', requestedAt: now });
        return {
            patch: { balance: roundMoney(user.balance - amount), transactionHistory: history(user, { type: 'withdrawal', amount: -amount, date: now, text: `Withdrawal KES ${amount.toLocaleString()} to ${body.withdrawPhone} — processing` }) },
            result: { message: 'Withdrawal request submitted. Processing within 24 hours.' }
        };
    }, false);
};
