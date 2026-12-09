const express = require('express');
const path = require('path');
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const admin = require('firebase-admin');
const { publicUser, roundMoney, history } = require('./products');

// ── Firebase init ─────────────────────────────────────────────────────────────
admin.initializeApp({
    credential: admin.credential.cert({
        projectId:   process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey:  process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
    })
});
const db = admin.firestore();

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ── Email: free via Gmail SMTP + App Password ─────────────────────────────────
// Uses your own Gmail account to send — no third-party signup, free for normal
// volumes (Gmail's own sending limit is ~500/day, far more than a password-reset
// flow needs). Requires GMAIL_USER and GMAIL_APP_PASSWORD env vars — see setup
// notes below the routes.
const mailTransport = (process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD)
    ? nodemailer.createTransport({
        service: 'gmail',
        auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD }
    })
    : null;

async function sendResetCodeEmail(toEmail, code, name) {
    if (!mailTransport) throw new Error('Email not configured (missing GMAIL_USER/GMAIL_APP_PASSWORD)');
    await mailTransport.sendMail({
        from: `"Brandsphere Investements Ltd" <${process.env.GMAIL_USER}>`,
        to: toEmail,
        subject: `Your Brandsphere Investements Ltd password reset code: ${code}`,
        text: `Hi ${name || ''},\n\nYour password reset code is ${code}. It expires in 15 minutes.\n\nIf you didn't request this, you can safely ignore this email.\n\n— Brandsphere Investements Ltd`,
        html: `<div style="font-family:Arial,sans-serif;max-width:420px;margin:0 auto;padding:24px">
            <h2 style="color:#3855dc;margin-bottom:4px">Brandsphere Investements Ltd</h2>
            <p>Hi ${name || ''},</p>
            <p>Your password reset code is:</p>
            <p style="font-size:32px;font-weight:700;letter-spacing:6px;color:#101c46;margin:16px 0">${code}</p>
            <p style="color:#626d83;font-size:13px">This code expires in 15 minutes. If you didn't request this, you can safely ignore this email.</p>
        </div>`
    });
}

// ── Helper: get user doc ──────────────────────────────────────────────────────
async function getUser(phone) {
    const doc = await db.collection('users').doc(phone).get();
    return doc.exists ? { ...doc.data(), phone } : null;
}
async function saveUser(phone, data) {
    await db.collection('users').doc(phone).set(data, { merge: true });
}

// ── Helper: session tokens ─────────────────────────────────────────────────────
// Every user gets a random session token on signup/login. The client stores it and
// sends it back on every request via the Authorization: Bearer header. Any endpoint
// that reads or changes one specific person's data must confirm that header matches
// the token on file for that phone — otherwise one user's balance, history, and
// referral data would be readable (and in a couple of cases, spendable) by anyone
// who knows their number.
function genToken() {
    return crypto.randomBytes(24).toString('hex');
}
function stripPrivate(user) {
    return publicUser(user);
}
async function requireAuth(req, res, phone) {
    const header = req.headers['authorization'] || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    const user = await getUser(phone);
    if (!user || !token || user.authToken !== token) {
        res.status(401).json({ error: 'Session expired. Please log in again.' });
        return null;
    }
    return user;
}

// ── AUTH: Signup ──────────────────────────────────────────────────────────────
app.post('/api/signup', async (req, res) => {
    const { name, phone, password, email, refCode } = req.body;
    if (!name || !phone || !password || !email) return res.status(400).json({ error: 'Fill all fields' });
    if (!/^0(7|1)[0-9]{8}$/.test(phone)) return res.status(400).json({ error: 'Valid M-Pesa number required (07 or 01)' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Valid email required for password recovery' });
    if (password.length < 6) return res.status(400).json({ error: 'Password min 6 chars' });

    const existing = await getUser(phone);
    if (existing) return res.status(400).json({ error: 'Phone already registered' });

    // Validate referral code
    let referredBy = null;
    if (refCode) {
        const code = refCode.toUpperCase();
        if (!/^(AK|BS)[A-Z0-9]{6}$/.test(code)) return res.status(400).json({ error: 'Invalid referral code' });
        // Find inviter by code
        const snap = await db.collection('users').where('inviteCode', '==', code).limit(1).get();
        if (snap.empty) return res.status(400).json({ error: 'Invalid referral code' });
        const inviterPhone = snap.docs[0].id;
        if (inviterPhone === phone) return res.status(400).json({ error: 'You cannot refer yourself' });
        referredBy = inviterPhone;
    }

    // Generate invite code for new user
    let h = 0;
    for (let i = 0; i < phone.length; i++) h = Math.imul(31, h) + phone.charCodeAt(i) | 0;
    const inviteCode = 'BS' + Math.abs(h).toString(36).toUpperCase().padStart(6, '0').slice(0, 6);
    const authToken = genToken();

    const newUser = {
        name, phone, password, email, inviteCode, authToken,
        balance: 50,
        bonusAmount: 50,
        activeInvestment: null,
        investmentHistory: [],
        savingsBalance: 0,
        activeLoan: null,
        loanHistory: [],
        totalReturnsEarned: 0,
        referralBonus: 0,
        totalReferrals: 0,
        referralHistory: [],
        firstDepositBonusGiven: false,
        referredBy: referredBy || null,
        referralBonusPaid: false,
        transactionHistory: ['🎉 Welcome bonus +KES 50 (non-withdrawable)', '📝 Account created'],
        createdAt: Date.now()
    };
    await saveUser(phone, newUser);

    // Record the join against the inviter right away, so they can see who used their
    // link even before that person makes their first deposit. This entry gets updated
    // (not duplicated) once the referral bonus is actually earned.
    if (referredBy) {
        const inviter = await getUser(referredBy);
        if (inviter) {
            await saveUser(referredBy, {
                totalReferrals: (inviter.totalReferrals || 0) + 1,
                referralHistory: [
                    { phone, name, status: 'joined', amount: 0, date: Date.now() },
                    ...(inviter.referralHistory || [])
                ]
            });
        }
    }

    res.json({ success: true, message: 'Account created! KES 50 bonus added.' });
});

// ── AUTH: Login ───────────────────────────────────────────────────────────────
app.post('/api/login', async (req, res) => {
    const { phone, password } = req.body;
    if (!phone || !password) return res.status(400).json({ error: 'Enter phone and password' });
    const user = await getUser(phone);
    if (!user || user.password !== password) return res.status(401).json({ error: 'Invalid phone or password' });
    const token = genToken();
    await saveUser(phone, { authToken: token });
    res.json({ success: true, user: stripPrivate({ ...user, authToken: token }), token });
});

// ── AUTH: Forgot password — email a reset code ────────────────────────────────
app.post('/api/forgot-password', async (req, res) => {
    const { phone } = req.body;
    if (!phone || !/^0(7|1)[0-9]{8}$/.test(phone)) return res.status(400).json({ error: 'Valid M-Pesa number required' });
    const user = await getUser(phone);
    // Don't reveal whether the phone is registered — same generic message either way.
    const generic = { success: true, message: 'If that number has an account with an email on file, a reset code has been sent.' };
    if (!user || !user.email) return res.json(generic);

    const code = String(Math.floor(100000 + Math.random() * 900000)); // 6 digits
    await saveUser(phone, { resetCode: code, resetCodeExpiry: Date.now() + 15 * 60 * 1000 });

    try {
        await sendResetCodeEmail(user.email, code, user.name);
    } catch (err) {
        console.error('Failed to send reset email:', err);
        return res.status(502).json({ error: 'Could not send reset email right now. Try again shortly.' });
    }
    res.json(generic);
});

// ── AUTH: Reset password with emailed code ────────────────────────────────────
app.post('/api/reset-password', async (req, res) => {
    const { phone, code, newPassword } = req.body;
    if (!phone || !code || !newPassword) return res.status(400).json({ error: 'All fields required' });
    if (newPassword.length < 6) return res.status(400).json({ error: 'Password min 6 chars' });
    const user = await getUser(phone);
    if (!user) return res.status(400).json({ error: 'Phone number not registered' });
    if (!user.resetCode || !user.resetCodeExpiry || Date.now() > user.resetCodeExpiry) {
        return res.status(400).json({ error: 'Code expired. Request a new one.' });
    }
    if (user.resetCode !== String(code).trim()) return res.status(400).json({ error: 'Incorrect code' });

    // Password changed — burn the code and rotate the session token so any
    // previously-leaked token/session is invalidated too.
    await saveUser(phone, {
        password: newPassword,
        authToken: genToken(),
        resetCode: null,
        resetCodeExpiry: null
    });
    res.json({ success: true });
});

// ── USER: Get current user data ───────────────────────────────────────────────
app.get('/api/user/:phone', async (req, res) => {
    const user = await requireAuth(req, res, req.params.phone);
    if (!user) return; // requireAuth already sent the 401 response
    res.json(stripPrivate(user));
});

// ── USER: Update profile ──────────────────────────────────────────────────────
app.post('/api/update-profile', async (req, res) => {
    const { phone, name, email } = req.body;
    const user = await requireAuth(req, res, phone);
    if (!user) return;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Valid email required' });
    const update = { name };
    if (email !== undefined) update.email = email || null;
    await saveUser(phone, update);
    res.json({ success: true });
});

// ── USER: Change password ─────────────────────────────────────────────────────
app.post('/api/change-password', async (req, res) => {
    const { phone, currentPassword, newPassword } = req.body;
    const user = await requireAuth(req, res, phone);
    if (!user) return;
    if (user.password !== currentPassword) return res.status(401).json({ error: 'Current password incorrect' });
    if (newPassword.length < 6) return res.status(400).json({ error: 'Password min 6 chars' });
    await saveUser(phone, { password: newPassword });
    res.json({ success: true });
});

// Investments, savings, loans and withdrawals share atomic account updates.
require('./account-routes')(app, { db });

// ── DEPOSIT: Trigger Lipwa STK push ──────────────────────────────────────────
app.post('/api/deposit', async (req, res) => {
    const { phone, amount, phone_number } = req.body;
    console.log('=== DEPOSIT REQUEST ===');
    console.log('User phone:', phone);
    console.log('Amount:', amount);
    console.log('M-Pesa phone:', phone_number);

    if (!amount || isNaN(amount) || Number(amount) < 100) return res.status(400).json({ error: 'Minimum deposit is KES 100.' });
    if (!phone_number || !/^(07|01|254)\d{8,9}$/.test(String(phone_number).replace('+', ''))) return res.status(400).json({ error: 'Invalid phone number.' });

    const user = await requireAuth(req, res, phone);
    if (!user) return;

    // Build api_ref server-side
    const api_ref = `BRANDSPHERE-DEP-${phone}-${Date.now()}`;
    console.log('Generated api_ref:', api_ref);

    const LIPWA_KEY     = process.env.LIPWA_API_KEY;
    const LIPWA_CHANNEL = process.env.LIPWA_CHANNEL_ID;
    const CALLBACK_URL  = process.env.CALLBACK_URL;

    if (!LIPWA_KEY || !LIPWA_CHANNEL || !CALLBACK_URL) {
        console.error('Missing Lipwa env vars');
        return res.status(500).json({ error: 'Payment service not configured.' });
    }

    try {
        console.log('Calling Lipwa API with callback:', CALLBACK_URL);
        const lipwaRes = await fetch('https://pay.lipwa.app/api/payments', {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${LIPWA_KEY}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ amount: Number(amount), callback_url: CALLBACK_URL, channel_id: LIPWA_CHANNEL, phone_number, api_ref })
        });
        const data = await lipwaRes.json();
        console.log('Lipwa response:', data);

        if (lipwaRes.status === 201 && data.ResponseCode === '0') {
            console.log('✓ STK push sent successfully');
            return res.json({ success: true, checkoutRequestId: data.CheckoutRequestID, message: data.CustomerMessage || 'STK push sent. Enter M-Pesa PIN.' });
        }
        console.error('✗ Lipwa error:', data);
        return res.status(400).json({ error: data.ResponseDescription || data.message || 'Payment request failed.' });
    } catch (err) {
        console.error('✗ Lipwa fetch error:', err);
        return res.status(502).json({ error: 'Could not reach payment provider. Try again.' });
    }
});

// ── DEPOSIT: Poll status ──────────────────────────────────────────────────────
app.get('/api/status', async (req, res) => {
    const { ref } = req.query;
    if (!ref) return res.status(400).json({ error: 'Invalid ref.' });
    const LIPWA_KEY = process.env.LIPWA_API_KEY;
    try {
        const lipwaRes = await fetch(`https://pay.lipwa.app/api/status?ref=${encodeURIComponent(ref)}`, {
            headers: { 'Authorization': `Bearer ${LIPWA_KEY}` }
        });
        const data = await lipwaRes.json();
        res.json({ status: data.status, amount: data.amount, receipt: data.receipt, transaction_date: data.transaction_date });
    } catch (err) {
        res.status(502).json({ error: 'Could not check status.' });
    }
});

// ── DIAGNOSTIC: Log all webhook calls ──────────────────────────────────────
app.post('/api/webhook-test', async (req, res) => {
    console.log('\n=== WEBHOOK TEST CALLED ===');
    console.log('Time:', new Date().toISOString());
    console.log('Body:', JSON.stringify(req.body, null, 2));
    res.json({ status: 'webhook test working' });
});

// ── Lipwa webhook: payment confirmed ─────────────────────────────────────────
app.post('/api/callback', async (req, res) => {
    const payload = req.body;
    console.log('Lipwa callback:', JSON.stringify(payload));

    if (payload.status === 'payment.success') {
        const parts = payload.api_ref?.split('-');
        const phone = parts?.[2];
        const amount = Number(payload.amount);
        if (!/^0[17]\d{8}$/.test(phone || '') || !Number.isFinite(amount) || amount <= 0) {
            return res.status(400).json({ error: 'Invalid payment confirmation.' });
        }
        // The receipt prevents duplicate callbacks from crediting the same deposit.
        const receiptId = crypto.createHash('sha256').update(String(payload.api_ref)).digest('hex');
        const paymentRef = db.collection('transactions').doc(receiptId);
        const userRef = db.collection('users').doc(phone);
        try {
            await db.runTransaction(async transaction => {
                const payment = await transaction.get(paymentRef);
                if (payment.exists) return;
                const snapshot = await transaction.get(userRef);
                if (!snapshot.exists) return;
                const user = snapshot.data();
                const isFirstDeposit = !user.firstDepositBonusGiven;
                const firstDepositBonus = isFirstDeposit && amount >= 200 ? 75 : 0;
                const now = Date.now();
                const update = {
                    balance: roundMoney(user.balance + amount + firstDepositBonus),
                    bonusAmount: (user.bonusAmount || 0) + firstDepositBonus,
                    firstDepositBonusGiven: true,
                    transactionHistory: history(user, { type: 'deposit', amount, date: now, text: `Deposited KES ${amount.toLocaleString()} via M-Pesa${firstDepositBonus ? ' + KES 75 first deposit bonus' : ''}` })
                };
                let inviterSnapshot = null;
                const inviterRef = user.referredBy && user.referredBy !== phone ? db.collection('users').doc(user.referredBy) : null;
                if (!user.referralBonusPaid && inviterRef && amount >= 200) inviterSnapshot = await transaction.get(inviterRef);
                if (inviterSnapshot?.exists) {
                    const inviter = inviterSnapshot.data();
                    transaction.update(inviterRef, {
                        balance: roundMoney(inviter.balance + 50), bonusAmount: (inviter.bonusAmount || 0) + 50,
                        referralBonus: (inviter.referralBonus || 0) + 50,
                        referralHistory: (inviter.referralHistory || []).map(entry => entry.phone === phone && entry.status === 'joined' ? { ...entry, status: 'bonus earned', amount, date: now } : entry),
                        transactionHistory: history(inviter, { type: 'referral_bonus', amount: 50, date: now, text: `Referral bonus +KES 50 — ${user.name} deposited` })
                    });
                    update.referralBonusPaid = true;
                }
                transaction.update(userRef, update);
                transaction.set(paymentRef, { phone, amount, receipt: payload.mpesa_code || null, status: 'success', createdAt: now, api_ref: payload.api_ref });
            });
        } catch (error) {
            console.error('Payment confirmation failed:', error.message);
            return res.status(500).json({ error: 'Could not record payment. Retry the callback.' });
        }
    }
    res.json({ received: true });
});

// ── GOOGLE SIGN-IN (see google-auth.js) ──────────────────────────────────────
require('./google-auth')(app, { db, admin, publicUser });

// SPA fallback
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Brandsphere Investements Ltd running on port ${PORT}`));
