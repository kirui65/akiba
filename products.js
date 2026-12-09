const DAY_MS = 24 * 60 * 60 * 1000;
const LOAN_POLICY = Object.freeze({ minimumInvestment: 500, lookbackDays: 14, limitPercent: 60, repaymentDays: 7, interestPercent: 0 });
const INVESTMENT_RULES = Object.freeze({ 300: 400, 800: 1200, 1000: 1600, 2000: 3000, 5000: 6500, 10000: 15000, 20000: 30000 });

class AccountError extends Error {
    constructor(message, status = 400) { super(message); this.status = status; }
}

function money(value) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || !Number.isSafeInteger(Math.round(value * 100)) || Math.abs(value * 100 - Math.round(value * 100)) > 0.000001) {
        throw new AccountError('Enter a valid amount with no more than two decimal places.');
    }
    return Math.round(value * 100) / 100;
}
function roundMoney(value) { return Math.round(value * 100) / 100; }
function availableBalance(user) { return Math.max(0, roundMoney((user.balance || 0) - (user.bonusAmount || 0))); }
function history(user, entry) { return [entry, ...(user.transactionHistory || [])].slice(0, 100); }

// Legacy active investments have a trustworthy start date. Undated activity text
// cannot establish that a completed investment falls within the rolling window.
function investmentHistory(user) {
    const records = [...(user.investmentHistory || [])];
    const active = user.activeInvestment;
    if (active && Number.isFinite(active.startDate) && !records.some(record => record.startDate === active.startDate && record.amount === active.amount)) {
        records.push({ id: active.id || `legacy-${active.startDate}-${active.amount}`, amount: active.amount, returnAmount: active.returnAmount, startDate: active.startDate });
    }
    return records;
}

function loanEligibility(user, now = Date.now()) {
    const cutoff = now - LOAN_POLICY.lookbackDays * DAY_MS;
    const seen = new Set();
    const qualifying = investmentHistory(user).filter(record => {
        const key = record.id || `${record.startDate}-${record.amount}`;
        if (seen.has(key) || !Number.isFinite(record.amount) || record.amount <= 0 || !Number.isFinite(record.startDate) || record.startDate < cutoff || record.startDate > now) return false;
        seen.add(key);
        return true;
    });
    const investedAmount = roundMoney(qualifying.reduce((total, record) => total + record.amount, 0));
    const limit = investedAmount >= LOAN_POLICY.minimumInvestment ? Math.floor(investedAmount * LOAN_POLICY.limitPercent / 100) : 0;
    const hasActiveLoan = Boolean(user.activeLoan);
    return { ...LOAN_POLICY, investedAmount, limit, availableLimit: hasActiveLoan ? 0 : limit, eligible: limit > 0 && !hasActiveLoan, hasActiveLoan, calculatedAt: now };
}

function publicUser(user, now = Date.now()) {
    const { password, authToken, resetCode, resetCodeExpiry, productRequests, ...safe } = user;
    return { ...safe, savingsBalance: user.savingsBalance || 0, activeLoan: user.activeLoan || null, loanEligibility: loanEligibility(user, now) };
}

function startInvestment(user, amount, id, now = Date.now()) {
    amount = money(amount);
    const returnAmount = INVESTMENT_RULES[amount];
    if (!returnAmount) throw new AccountError('Invalid plan amount.');
    if (user.activeInvestment) throw new AccountError('You have an active investment. Wait for maturity.');
    if (user.balance < amount) throw new AccountError('Insufficient wallet balance.');
    const investment = { id, amount, returnAmount, startDate: now };
    return {
        balance: roundMoney(user.balance - amount), activeInvestment: investment,
        investmentHistory: [...investmentHistory(user), investment],
        transactionHistory: history(user, { type: 'investment', amount: -amount, date: now, text: `Invested KES ${amount.toLocaleString()} — 7-day cycle` })
    };
}

function matureInvestment(user, now = Date.now()) {
    const investment = user.activeInvestment;
    if (!investment || now - investment.startDate < 7 * DAY_MS) return null;
    const profit = investment.returnAmount - investment.amount;
    return {
        balance: roundMoney(user.balance + investment.returnAmount),
        totalReturnsEarned: roundMoney((user.totalReturnsEarned || 0) + profit),
        investmentHistory: investmentHistory(user).map(record => record.startDate === investment.startDate && record.amount === investment.amount ? { ...record, maturedAt: now } : record),
        activeInvestment: null,
        transactionHistory: history(user, { type: 'investment_matured', amount: investment.returnAmount, date: now, text: `Investment matured: +KES ${investment.returnAmount.toLocaleString()} (profit KES ${profit.toLocaleString()})` })
    };
}

function transferSavings(user, amount, direction, now = Date.now()) {
    amount = money(amount);
    if (!['save', 'release'].includes(direction)) throw new AccountError('Choose whether to save or move funds back to your wallet.');
    const savings = user.savingsBalance || 0;
    if (direction === 'save' && amount > availableBalance(user)) throw new AccountError('Insufficient available wallet balance. Bonuses cannot be moved to savings.');
    if (direction === 'release' && amount > savings) throw new AccountError('Insufficient savings balance.');
    const sign = direction === 'save' ? -1 : 1;
    return {
        balance: roundMoney(user.balance + sign * amount), savingsBalance: roundMoney(savings - sign * amount),
        transactionHistory: history(user, { type: 'savings_transfer', amount: sign * amount, date: now, text: direction === 'save' ? `Moved KES ${amount.toLocaleString()} to savings` : `Moved KES ${amount.toLocaleString()} from savings to wallet` })
    };
}

function requestLoan(user, amount, id, now = Date.now()) {
    amount = money(amount);
    const eligibility = loanEligibility(user, now);
    if (user.activeLoan) throw new AccountError('Repay your outstanding loan before requesting another.', 409);
    if (!eligibility.eligible) throw new AccountError(`Invest at least KES ${LOAN_POLICY.minimumInvestment} within the last ${LOAN_POLICY.lookbackDays} days to qualify for a loan.`, 403);
    if (amount < 1 || amount > eligibility.limit) throw new AccountError(`Request between KES 1 and your loan limit of KES ${eligibility.limit.toLocaleString()}.`);
    const loan = { id, amount, repaymentAmount: amount, repaidAmount: 0, outstandingAmount: amount, interestAmount: 0, issuedAt: now, dueAt: now + LOAN_POLICY.repaymentDays * DAY_MS, status: 'active' };
    return {
        balance: roundMoney(user.balance + amount), activeLoan: loan,
        loanHistory: [loan, ...(user.loanHistory || [])],
        transactionHistory: history(user, { type: 'loan_issued', amount, date: now, text: `Loan credited to wallet: KES ${amount.toLocaleString()} — repay in 7 days` })
    };
}

function repayLoan(user, amount, now = Date.now()) {
    amount = money(amount);
    const loan = user.activeLoan;
    if (!loan) throw new AccountError('You do not have an outstanding loan.', 409);
    if (amount > loan.outstandingAmount) throw new AccountError('The repayment exceeds your outstanding loan.');
    if (amount > availableBalance(user)) throw new AccountError('Insufficient available wallet balance. Add money before repaying. Bonuses cannot repay loans.');
    const outstandingAmount = roundMoney(loan.outstandingAmount - amount);
    const updatedLoan = { ...loan, repaidAmount: roundMoney(loan.repaidAmount + amount), outstandingAmount, status: outstandingAmount === 0 ? 'repaid' : 'active' };
    if (outstandingAmount === 0) updatedLoan.repaidAt = now;
    return {
        balance: roundMoney(user.balance - amount), activeLoan: outstandingAmount === 0 ? null : updatedLoan,
        loanHistory: (user.loanHistory || [loan]).map(record => record.id === loan.id ? updatedLoan : record),
        transactionHistory: history(user, { type: 'loan_repayment', amount: -amount, date: now, text: `Loan repayment: KES ${amount.toLocaleString()}${outstandingAmount === 0 ? ' — fully repaid' : ''}` })
    };
}

module.exports = { DAY_MS, LOAN_POLICY, INVESTMENT_RULES, AccountError, money, roundMoney, availableBalance, history, investmentHistory, loanEligibility, publicUser, startInvestment, matureInvestment, transferSavings, requestLoan, repayLoan };
