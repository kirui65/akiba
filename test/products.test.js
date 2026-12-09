const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DAY_MS, loanEligibility, startInvestment, matureInvestment, transferSavings, requestLoan, repayLoan, publicUser } = require('../products');

const now = Date.UTC(2026, 11, 9, 12);
function account(investments = []) {
    return { phone: '0712345678', balance: 1000, bonusAmount: 50, savingsBalance: 0, investmentHistory: investments, transactionHistory: [], authToken: 'private-token', password: 'private-password', resetCode: '123456' };
}
function invested(amount, daysAgo = 1, id = 'investment-1') { return { id, amount, startDate: now - daysAgo * DAY_MS }; }

test('KES 500 qualifies for KES 300; deposits, savings, bonuses and returns are excluded', () => {
    assert.equal(loanEligibility(account([invested(499.99)]), now).eligible, false);
    assert.equal(loanEligibility(account([invested(500)]), now).availableLimit, 300);
    const uninvested = { ...account(), balance: 100000, savingsBalance: 20000, bonusAmount: 5000, totalReturnsEarned: 10000 };
    assert.equal(loanEligibility(uninvested, now).limit, 0);
});

test('rolling window includes exactly 14 days and excludes expired or future investments', () => {
    assert.equal(loanEligibility(account([invested(1000, 14)]), now).limit, 600);
    assert.equal(loanEligibility(account([invested(1000, 14)]), now + 1).limit, 0);
    assert.equal(loanEligibility(account([invested(1000, -1)]), now).limit, 0);
    const user = account([invested(800, 3, 'one'), invested(1000, 10, 'two'), invested(5000, 15, 'old')]);
    assert.equal(loanEligibility(user, now).limit, 1080);
});

test('active investments and repeated history entries cannot be counted twice', () => {
    const record = invested(1000);
    const user = { ...account([record, record]), activeInvestment: { ...record, returnAmount: 1600 } };
    assert.equal(loanEligibility(user, now).investedAmount, 1000);
    assert.equal(loanEligibility({ ...account(), activeInvestment: { amount: 500, startDate: now - DAY_MS } }, now).limit, 300);
    assert.equal(loanEligibility({ ...account(), transactionHistory: ['Invested KES 5,000'] }, now).limit, 0);
});

test('matured investments continue to qualify until their original start date leaves the window', () => {
    let user = account();
    user = { ...user, ...startInvestment(user, 800, 'plan', now - 8 * DAY_MS) };
    user = { ...user, ...matureInvestment(user, now) };
    assert.equal(user.activeInvestment, null);
    assert.equal(user.balance, 1400);
    assert.equal(loanEligibility(user, now).limit, 480);
    assert.equal(loanEligibility(user, now + 7 * DAY_MS).limit, 0);
    assert.equal(matureInvestment(user, now), null);
});

test('savings round trips conserve funds and bonuses cannot be moved', () => {
    const user = account();
    const saved = { ...user, ...transferSavings(user, 250.25, 'save', now) };
    assert.equal(saved.balance, 749.75);
    assert.equal(saved.savingsBalance, 250.25);
    const released = { ...saved, ...transferSavings(saved, 250.25, 'release', now) };
    assert.equal(released.balance, user.balance);
    assert.equal(released.savingsBalance, 0);
    assert.throws(() => transferSavings(user, 951, 'save', now), /Bonuses cannot/);
    assert.throws(() => transferSavings(user, 1, 'release', now), /Insufficient savings/);
    assert.throws(() => transferSavings(user, 0.001, 'save', now), /two decimal places/);
    assert.throws(() => transferSavings(user, -1, 'save', now), /valid amount/);
});

test('only eligible borrowers can request within their limit and the due date is seven days', () => {
    assert.throws(() => requestLoan(account(), 1, 'loan', now), /Invest at least/);
    const user = account([invested(500)]);
    assert.throws(() => requestLoan(user, 300.01, 'loan', now), /loan limit/);
    const approved = { ...user, ...requestLoan(user, 300, 'loan', now) };
    assert.equal(approved.balance, 1300);
    assert.equal(approved.activeLoan.dueAt - now, 7 * DAY_MS);
    assert.equal(approved.activeLoan.repaymentAmount, 300);
    assert.equal(loanEligibility(approved, now).availableLimit, 0);
    assert.throws(() => requestLoan(approved, 1, 'another-loan', now), /outstanding loan/);
});

test('partial and full repayments debit the wallet and preserve loan history', () => {
    let user = account([invested(1000)]);
    user = { ...user, ...requestLoan(user, 300, 'loan', now) };
    user = { ...user, ...repayLoan(user, 100, now + DAY_MS) };
    assert.equal(user.activeLoan.outstandingAmount, 200);
    assert.equal(user.activeLoan.repaidAmount, 100);
    assert.throws(() => repayLoan(user, 201, now), /exceeds/);
    user = { ...user, ...repayLoan(user, 200, now + 2 * DAY_MS) };
    assert.equal(user.balance, 1000);
    assert.equal(user.activeLoan, null);
    assert.equal(user.loanHistory[0].status, 'repaid');
    assert.equal(user.loanHistory[0].repaidAmount, 300);
    assert.throws(() => repayLoan(user, 1, now), /do not have/);
});

test('bonus funds cannot repay a loan and confidential fields never leave the server', () => {
    const user = { ...account([invested(1000)]), balance: 50 };
    const loan = requestLoan(user, 300, 'loan', now);
    assert.throws(() => repayLoan({ ...user, ...loan, balance: 50 }, 1, now), /Bonuses cannot/);
    const safe = publicUser(user, now);
    for (const field of ['password', 'authToken', 'resetCode', 'resetCodeExpiry']) assert.equal(field in safe, false);
    assert.equal(safe.loanEligibility.limit, 600);
});
