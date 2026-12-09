/* Savings and loan screens use balances and eligibility supplied by the server. */
var financeBusy = false;
var loanReview = { status: 'idle', message: '', startedAt: 0, inFlight: false };

function formatMoney(amount) { return 'KES ' + Number(amount || 0).toLocaleString('en-KE', { maximumFractionDigits: 2 }); }
function formatDate(timestamp) { return new Date(timestamp).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }); }
function newRequestId() { return crypto.randomUUID(); }
function pendingLoanKey() { return 'brandsphere_pending_loan_' + currentUser.phone; }
function pendingLoanRequest() {
    try { return JSON.parse(sessionStorage.getItem(pendingLoanKey()) || 'null'); } catch (error) { return null; }
}
function setLoanMessage(message) {
    var feedback = document.getElementById('loanFeedback');
    if (feedback) feedback.textContent = message;
}

function renderSavingsTab() {
    var saved = Number(currentUser.savingsBalance || 0);
    document.getElementById('dynamicContent').innerHTML = `
        <div class="dashboard-toolbar"><div><h2>Your savings, your pace.</h2><p>Set money aside. Bring it back to your wallet when you need it.</p></div><span class="cycle-badge"><i class="fas fa-piggy-bank" aria-hidden="true"></i> Flexible savings</span></div>
        <div class="finance-layout">
            <section class="card savings-summary"><div class="section-label">Set aside for tomorrow</div><h3>Savings balance</h3><div class="finance-amount">${formatMoney(saved)}</div><p>Separate from your everyday wallet. No lock-in period.</p><div class="finance-detail"><span>Available in wallet</span><strong>${formatMoney(getWithdrawable())}</strong></div><div class="finance-detail"><span>Transfer fee</span><strong>KES 0</strong></div></section>
            <section class="card"><h3><i class="fas fa-arrows-left-right" aria-hidden="true"></i> Move your money</h3>
                <div class="form-group"><label for="savingsDirection">Transfer</label><select id="savingsDirection"><option value="save">Wallet → Savings</option><option value="release">Savings → Wallet</option></select></div>
                <div class="form-group"><label for="savingsAmount">Amount (KES)</label><input id="savingsAmount" type="number" inputmode="decimal" min="0.01" step="0.01" placeholder="Enter an amount"></div>
                <p class="finance-help">Transfers use your available balance. Welcome and referral bonuses stay in your wallet.</p>
                <p class="form-feedback" id="savingsFeedback" role="status"></p>
                <button class="btn-primary" id="savingsTransferButton" onclick="processSavingsTransfer()" ${financeBusy ? 'disabled' : ''}>${financeBusy ? 'Moving money…' : 'Transfer money'} <i class="fas fa-arrow-right" aria-hidden="true"></i></button>
            </section>
        </div>`;
}

async function processSavingsTransfer() {
    if (!currentUser || financeBusy) return;
    var amount = Number(document.getElementById('savingsAmount').value);
    var direction = document.getElementById('savingsDirection').value;
    var feedback = document.getElementById('savingsFeedback');
    if (!Number.isFinite(amount) || amount <= 0) { feedback.textContent = 'Enter an amount greater than zero.'; return; }
    var storageKey = 'brandsphere_pending_savings_' + currentUser.phone;
    var pending;
    try { pending = JSON.parse(sessionStorage.getItem(storageKey)); } catch (error) {}
    if (pending && (pending.amount !== amount || pending.direction !== direction)) {
        feedback.textContent = 'Retry your previous transfer with the same amount and direction to confirm its result first.';
        return;
    }
    var requestId = pending ? pending.requestId : newRequestId();
    sessionStorage.setItem(storageKey, JSON.stringify({ requestId, amount, direction }));
    var phone = currentUser.phone;
    var token = authToken;
    financeBusy = true;
    document.getElementById('savingsTransferButton').disabled = true;
    feedback.textContent = 'Moving your money…';
    try {
        var data = await api('/api/savings/transfer', 'POST', { phone, amount, direction, requestId });
        sessionStorage.removeItem(storageKey);
        if (!currentUser || currentUser.phone !== phone || authToken !== token) return;
        currentUser = data.user; saveSession(currentUser);
        financeBusy = false; updateUIAfterChange();
        showToast(direction === 'save' ? 'Money added to savings.' : 'Money moved to your wallet.');
        resetIdleTimer();
    } catch (error) {
        if (error.status && error.status < 500) sessionStorage.removeItem(storageKey);
        var node = document.getElementById('savingsFeedback');
        if (node) node.textContent = error.status ? error.message : 'Could not confirm the transfer. Retry the same amount and direction safely.';
    } finally {
        financeBusy = false;
        var button = document.getElementById('savingsTransferButton');
        if (button) button.disabled = false;
    }
}

function loanReviewMarkup() {
    if (loanReview.status !== 'checking') return '';
    var elapsed = Math.min(5000, Date.now() - loanReview.startedAt);
    return `<div class="loan-review" role="status" aria-live="polite"><div class="loan-review-card"><div class="loan-review-orbit" aria-hidden="true"><i class="fas fa-shield-alt"></i></div><div><strong>Reviewing your loan request</strong><p>Checking your recent investments and available limit…</p></div><div class="loan-review-track" aria-hidden="true"><span style="animation-delay:-${elapsed}ms"></span></div><small>This review takes up to 5 seconds.</small></div></div>`;
}

function renderLoansTab() {
    var eligibility = currentUser.loanEligibility;
    var activeLoan = currentUser.activeLoan;
    var pending = pendingLoanRequest();
    if (loanReview.status === 'checking' && Date.now() - loanReview.startedAt >= 5000) loanReview.status = 'pending';
    if (pending && loanReview.status === 'idle') {
        loanReview.status = 'pending';
        loanReview.message = 'A previous request needs confirmation. Check its status before requesting again.';
    }
    var loanLimit = eligibility ? eligibility.limit : 0;
    var invested = eligibility ? eligibility.investedAmount : 0;
    var eligible = eligibility && eligibility.eligible;
    var statusLabel = activeLoan ? 'You have an active loan' : eligible ? 'You’re eligible to borrow' : 'Build your loan eligibility';
    var detail = activeLoan ? 'Repay your current loan before making another request.' : eligible ? 'Your investment activity has unlocked a loan limit.' : 'Invest at least KES 500 within the last 14 days to qualify.';
    var review = loanReviewMarkup();
    var requestForm = `
        <section class="card"><h3><i class="fas fa-hand-holding-usd" aria-hidden="true"></i> Request a loan</h3>
            <p class="finance-help">Your limit is 60% of principal invested within the last 14 days. Investments of KES 500 qualify for a KES 300 limit.</p>
            <div class="form-group"><label for="loanAmount">Amount to borrow (KES)</label><input type="number" id="loanAmount" inputmode="decimal" min="1" step="0.01" max="${loanLimit}" value="${pending ? Number(pending.amount) : ''}" placeholder="${eligible ? 'Up to ' + formatMoney(loanLimit) : 'Invest to unlock your limit'}" ${!eligible || pending ? 'disabled' : ''}></div>
            <div class="loan-terms"><div><span>Repayment period</span><strong>7 days</strong></div><div><span>Interest & fees</span><strong>KES 0</strong></div><div><span>Total to repay</span><strong id="loanRepaymentPreview">${pending ? formatMoney(pending.amount) : '—'}</strong></div></div>
            <p class="finance-help">Approved funds go to your wallet. You can request an M-Pesa withdrawal from Wallet.</p>
            ${review}<p class="form-feedback" id="loanFeedback" role="status">${escapeHTML(loanReview.message)}</p>
            ${pending ? `<div class="finance-actions"><button class="btn-primary" onclick="checkLoanRequestStatus()">Check request status</button><button class="btn-outline" onclick="retryLoanRequest()" ${loanReview.inFlight ? 'disabled' : ''}>Retry same request</button></div>` : `<button class="btn-primary" id="requestLoanButton" onclick="processLoanRequest()" ${!eligible || loanReview.inFlight ? 'disabled' : ''}>Request loan <i class="fas fa-arrow-right" aria-hidden="true"></i></button>`}
        </section>`;
    if (activeLoan) {
        var overdue = activeLoan.dueAt < Date.now();
        requestForm = `
            <section class="card"><div class="loan-card-heading"><h3><i class="fas fa-calendar-alt" aria-hidden="true"></i> Your active loan</h3><span class="badge-pill">${overdue ? 'Repayment overdue' : 'Repayment due in 7 days from issue'}</span></div>
                <div class="finance-amount">${formatMoney(activeLoan.outstandingAmount)}</div><p class="finance-help">Outstanding balance · Due ${formatDate(activeLoan.dueAt)}</p>
                <div class="finance-detail"><span>Amount borrowed</span><strong>${formatMoney(activeLoan.amount)}</strong></div><div class="finance-detail"><span>Repaid so far</span><strong>${formatMoney(activeLoan.repaidAmount)}</strong></div><div class="finance-detail"><span>Available in wallet</span><strong>${formatMoney(getWithdrawable())}</strong></div>
                <div class="form-group repayment-field"><label for="loanRepaymentAmount">Repay from wallet (KES)</label><input type="number" inputmode="decimal" step="0.01" min="0.01" max="${activeLoan.outstandingAmount}" id="loanRepaymentAmount" value="${activeLoan.outstandingAmount}"></div>
                <p class="form-feedback" id="loanFeedback" role="status">${escapeHTML(loanReview.message)}</p>
                <div class="finance-actions"><button class="btn-primary" id="repayLoanButton" onclick="processLoanRepayment()" ${financeBusy ? 'disabled' : ''}>Repay loan</button><button class="btn-outline" onclick="selectAccountTab('deposit')">Add money to wallet</button></div>
            </section>`;
    }
    var examples = [[500, 300], [1000, 600], [5000, 3000]].map(pair => `<div class="loan-example"><span>${formatMoney(pair[0])} invested</span><i class="fas fa-arrow-right" aria-hidden="true"></i><strong>${formatMoney(pair[1])} limit</strong></div>`).join('');
    document.getElementById('dynamicContent').innerHTML = `
        <div class="dashboard-toolbar"><div><h2>A little support for your next move.</h2><p>Loans shaped by your recent investment activity.</p></div><span class="cycle-badge"><i class="far fa-clock" aria-hidden="true"></i> Repay in 7 days</span></div>
        <div class="finance-layout"><section class="card loan-summary"><div class="section-label">Your borrowing power</div><h3>${statusLabel}</h3><div class="finance-amount">${formatMoney(activeLoan ? 0 : loanLimit)}</div><p>${detail}</p><div class="finance-detail"><span>Invested in the last 14 days</span><strong>${formatMoney(invested)}</strong></div><div class="finance-detail"><span>Loan limit ratio</span><strong>60% of invested principal</strong></div>${!eligible && !activeLoan ? `<button class="btn-outline" onclick="selectAccountTab('invest')">Explore investment plans <i class="fas fa-arrow-right" aria-hidden="true"></i></button>` : ''}</section>${requestForm}</div>
        <section class="card"><h3>Your investments set the limit</h3><div class="loan-examples">${examples}</div><p class="finance-help">Only dated investments made within the last 14 days count. Savings, deposits, bonuses and investment profits do not count toward the limit. One outstanding loan at a time.</p></section>`;
    var input = document.getElementById('loanAmount');
    if (input) input.addEventListener('input', function () { document.getElementById('loanRepaymentPreview').textContent = Number(input.value) > 0 ? formatMoney(Number(input.value)) : '—'; });
}

async function processLoanRequest(existingRequest) {
    if (!currentUser || loanReview.inFlight) return;
    var amount = existingRequest ? existingRequest.amount : Number(document.getElementById('loanAmount').value);
    if (!existingRequest && (!Number.isFinite(amount) || amount < 1 || amount > (currentUser.loanEligibility?.availableLimit || 0))) {
        setLoanMessage('Enter an amount between KES 1 and your available loan limit.'); return;
    }
    var request = existingRequest || { requestId: newRequestId(), amount };
    var phone = currentUser.phone;
    var token = authToken;
    var key = pendingLoanKey();
    sessionStorage.setItem(key, JSON.stringify(request));
    loanReview = { status: 'checking', message: '', startedAt: Date.now(), inFlight: true };
    renderLoansTab(); resetIdleTimer();
    var controller = new AbortController();
    var sameSession = function () { return currentUser && currentUser.phone === phone && authToken === token; };
    var deadline = setTimeout(function () {
        controller.abort();
        if (!sameSession()) return;
        loanReview.status = 'pending';
        loanReview.message = 'The review is taking longer than expected. Check request status before trying again.';
        if (activeNav === 'loans') renderLoansTab();
    }, 5000);
    try {
        var results = await Promise.all([api('/api/loans/request', 'POST', { phone, amount, requestId: request.requestId }, { signal: controller.signal }), new Promise(resolve => setTimeout(resolve, 850))]);
        clearTimeout(deadline);
        sessionStorage.removeItem(key);
        if (!sameSession()) return;
        currentUser = results[0].user; saveSession(currentUser);
        loanReview = { status: 'complete', message: 'Your loan was added to your wallet. Repay within 7 days.', inFlight: false, startedAt: 0 };
        updateUIAfterChange(); showToast('Loan approved: ' + formatMoney(amount) + ' added to your wallet.');
    } catch (error) {
        clearTimeout(deadline);
        if (!sameSession()) return;
        if (error.status && error.status < 500) sessionStorage.removeItem(key);
        loanReview = { status: 'pending', message: error.status ? error.message : 'Could not confirm the result. Check request status or retry the same request safely.', inFlight: false, startedAt: 0 };
        if (activeNav === 'loans') renderLoansTab();
    } finally {
        if (sameSession()) loanReview.inFlight = false;
    }
}

function retryLoanRequest() { var request = pendingLoanRequest(); if (request) processLoanRequest(request); }

async function checkLoanRequestStatus() {
    if (!currentUser) return;
    var phone = currentUser.phone;
    var token = authToken;
    var key = pendingLoanKey();
    var request = pendingLoanRequest();
    setLoanMessage('Checking your account…');
    try {
        var user = await api('/api/user/' + phone);
        if (!currentUser || currentUser.phone !== phone || authToken !== token) return;
        currentUser = user; saveSession(user);
        if (request && ((user.activeLoan && user.activeLoan.id === request.requestId) || (user.loanHistory || []).some(loan => loan.id === request.requestId))) {
            sessionStorage.removeItem(key);
            loanReview.message = 'Your loan request was completed. Your account is up to date.';
        } else loanReview.message = 'No completed request is visible yet. You can safely retry the same request.';
        loanReview.status = 'pending';
        if (activeNav === 'loans') renderLoansTab();
    } catch (error) { setLoanMessage(error.message); }
}

async function processLoanRepayment() {
    if (!currentUser || financeBusy) return;
    var amount = Number(document.getElementById('loanRepaymentAmount').value);
    if (!Number.isFinite(amount) || amount <= 0) { setLoanMessage('Enter a repayment amount greater than zero.'); return; }
    var phone = currentUser.phone;
    var token = authToken;
    var key = 'brandsphere_pending_repayment_' + phone;
    var pending;
    try { pending = JSON.parse(sessionStorage.getItem(key)); } catch (error) {}
    if (pending && pending.amount !== amount) { setLoanMessage('Retry the previous repayment amount to confirm its result first.'); return; }
    var requestId = pending ? pending.requestId : newRequestId();
    sessionStorage.setItem(key, JSON.stringify({ requestId, amount }));
    financeBusy = true;
    document.getElementById('repayLoanButton').disabled = true;
    setLoanMessage('Processing your repayment…');
    try {
        var data = await api('/api/loans/repay', 'POST', { phone, amount, requestId });
        sessionStorage.removeItem(key);
        if (!currentUser || currentUser.phone !== phone || authToken !== token) return;
        currentUser = data.user; saveSession(currentUser); financeBusy = false;
        loanReview.message = currentUser.activeLoan ? 'Repayment received.' : 'Your loan is fully repaid.';
        updateUIAfterChange(); showToast(loanReview.message); resetIdleTimer();
    } catch (error) {
        if (error.status && error.status < 500) sessionStorage.removeItem(key);
        setLoanMessage(error.status ? error.message : 'Could not confirm repayment. Retry the same amount safely.');
    } finally {
        financeBusy = false;
        var button = document.getElementById('repayLoanButton');
        if (button) button.disabled = false;
    }
}
