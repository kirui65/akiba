const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const registerRoutes = require('../account-routes');

// A serialized transaction store exercises HTTP validation, retries, and competing
// requests without production Firebase credentials or modifying live balances.
function database(initial) {
    const rows = new Map(Object.entries(initial).map(([key, value]) => [key, structuredClone(value)]));
    let queue = Promise.resolve();
    function ref(path) {
        return { path, collection: name => ({ doc: id => ref(`${path}/${name}/${id || crypto.randomUUID()}`) }), get: async () => snapshot(path) };
    }
    function snapshot(path) { return { exists: rows.has(path), data: () => structuredClone(rows.get(path)) }; }
    return {
        rows,
        collection: name => ({ doc: id => ref(`${name}/${id || crypto.randomUUID()}`) }),
        runTransaction: callback => {
            const result = queue.then(async () => {
                const writes = [];
                const value = await callback({ get: async reference => snapshot(reference.path), update: (reference, patch) => writes.push(() => rows.set(reference.path, { ...rows.get(reference.path), ...structuredClone(patch) })), set: (reference, data) => writes.push(() => rows.set(reference.path, structuredClone(data))) });
                writes.forEach(write => write());
                return value;
            });
            queue = result.catch(() => {});
            return result;
        }
    };
}

async function fixture(t, investments = [{ id: 'investment', amount: 1000, startDate: Date.now() - 86400000 }]) {
    const db = database({ 'users/0712345678': { name: 'Test User', phone: '0712345678', authToken: 'session-token', password: 'private', balance: 1000, bonusAmount: 50, investmentHistory: investments } });
    const app = express(); app.use(express.json()); registerRoutes(app, { db });
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    const send = async (path, body, token = 'session-token') => {
        const response = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ phone: '0712345678', ...body }) });
        return { status: response.status, data: await response.json() };
    };
    return { send, db, base };
}

test('loan API enforces authentication, amount validation and the 14-day rule', async t => {
    const { send } = await fixture(t, []);
    assert.equal((await send('/api/loans/request', { amount: 100, requestId: 'request-invalid-auth' }, 'wrong')).status, 401);
    assert.equal((await send('/api/loans/request', { amount: 100, requestId: 'request-not-eligible' })).status, 403);
    assert.equal((await send('/api/savings/transfer', { amount: -100, direction: 'save', requestId: 'invalid-savings-request' })).status, 400);
    assert.equal((await send('/api/loans/request', { amount: 100 })).status, 400);
});

test('simultaneous loan requests cannot issue two loans and retrying cannot double-credit', async t => {
    const { send, db } = await fixture(t);
    const first = { amount: 300, requestId: 'same-loan-request-001' };
    const results = await Promise.all([send('/api/loans/request', first), send('/api/loans/request', first)]);
    assert.deepEqual(results.map(result => result.status), [200, 200]);
    assert.equal(db.rows.get('users/0712345678').balance, 1300);
    assert.equal(db.rows.get('users/0712345678').loanHistory.length, 1);
    assert.equal((await send('/api/loans/request', { amount: 300, requestId: 'different-request-002' })).status, 409);
    assert.equal(results[0].data.user.password, undefined);
});

test('saving and loan requests share the latest wallet balance; repayments are idempotent', async t => {
    const { send, db } = await fixture(t);
    const loanRequest = { amount: 300, requestId: 'loan-request-atomic-001' };
    await Promise.all([send('/api/savings/transfer', { amount: 900, direction: 'save', requestId: 'save-request-atomic-001' }), send('/api/loans/request', loanRequest)]);
    assert.equal(db.rows.get('users/0712345678').balance, 400);
    assert.equal(db.rows.get('users/0712345678').savingsBalance, 900);
    const repayment = { amount: 100, requestId: 'repayment-request-001' };
    await send('/api/loans/repay', repayment);
    await send('/api/loans/repay', repayment);
    assert.equal(db.rows.get('users/0712345678').balance, 300);
    assert.equal(db.rows.get('users/0712345678').activeLoan.outstandingAmount, 200);
});

test('savings retries conserve funds and withdrawals cannot race past the balance', async t => {
    const { send, db } = await fixture(t);
    const save = { amount: 900, direction: 'save', requestId: 'save-request-retry-001' };
    await send('/api/savings/transfer', save);
    await send('/api/savings/transfer', save);
    assert.equal(db.rows.get('users/0712345678').savingsBalance, 900);
    assert.equal((await send('/api/withdraw', { amount: 200, withdrawPhone: '0712345678' })).status, 400);
    await send('/api/savings/transfer', { amount: 900, direction: 'release', requestId: 'release-request-001' });
    const requests = await Promise.all([send('/api/withdraw', { amount: 800, withdrawPhone: '0712345678' }), send('/api/savings/transfer', { amount: 800, direction: 'save', requestId: 'racing-save-request-001' })]);
    assert.deepEqual(requests.map(result => result.status).sort(), [200, 400]);
    const user = db.rows.get('users/0712345678');
    assert.equal(user.balance + (user.savingsBalance || 0) + (requests[0].status === 200 ? 800 : 0), 1000);
});
