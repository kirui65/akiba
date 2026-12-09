/* Signed-in presentation. All balances and transaction decisions come from the API. */
let balancesHidden = false;
let payoutBusy = false;
let activityFilter = 'all';
const accountIcon = (name) => `<i class="fas fa-${name}" aria-hidden="true"></i>`;
const accountMoney = amount => balancesHidden ? '••••••' : formatMoney(amount);

function accountHeading(title, description, label) {
    document.getElementById('userGreeting').textContent = title;
    document.getElementById('accountSubtitle').textContent = description;
    document.getElementById('accountEyebrow').textContent = label || 'BRANDSPHERE / YOUR MONEY';
}

function updateAvatarAndGreeting() {
    if (!currentUser) return;
    const name = currentUser.name || 'Your account';
    document.getElementById('avatarInitials').textContent = name.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
}

function toggleBalances() {
    balancesHidden = !balancesHidden;
    renderActiveNav();
}

function renderBalanceCards() {
    if (!currentUser) return;
    const grid = document.getElementById('balanceGrid');
    const visible = ['dashboard', 'wallet'].includes(activeNav);
    grid.hidden = !visible;
    if (!visible) return;
    const invested = currentUser.activeInvestment?.amount || 0;
    grid.innerHTML = `<section class="money-overview ${activeNav === 'wallet' ? 'wallet-overview' : ''}" aria-label="Your balances">
        <div class="money-card">
            <div class="money-card-top"><span>${accountIcon('wallet')} Available balance</span><button class="balance-visibility" onclick="toggleBalances()" aria-label="${balancesHidden ? 'Show' : 'Hide'} balances" aria-pressed="${balancesHidden}">${accountIcon(balancesHidden ? 'eye-slash' : 'eye')}</button></div>
            <div class="wallet-value">${accountMoney(getWithdrawable())}</div>
            <p class="wallet-caption">Ready to send, save or invest.</p>
            <div class="wallet-card-footer"><span>Wallet total <strong>${accountMoney(currentUser.balance)}</strong></span><span class="wallet-currency">KES ${accountIcon('circle-check')}</span></div>
        </div>
        <div class="balance-pockets">
            <button class="pocket-card" onclick="selectAccountTab('savings')"><span class="pocket-icon violet">${accountIcon('piggy-bank')}</span><span class="pocket-content"><span>Savings</span><strong>${accountMoney(currentUser.savingsBalance)}</strong><small>Money you’ve set aside</small></span>${accountIcon('arrow-up-right-from-square')}</button>
            <button class="pocket-card" onclick="selectAccountTab('invest')"><span class="pocket-icon amber">${accountIcon('chart-line')}</span><span class="pocket-content"><span>Investments</span><strong>${accountMoney(invested)}</strong><small>${invested ? 'Your money is at work' : 'Start with KES 300'}</small></span>${accountIcon('arrow-up-right-from-square')}</button>
        </div>
    </section>`;
}

function renderMoneyActions() {
    document.getElementById('moneyActions').innerHTML = [
        ['send', 'paper-plane', 'Send money', 'peach'],
        ['deposit', 'plus', 'Deposit', 'blue'],
        ['withdraw', 'arrow-up-from-bracket', 'Withdraw', 'violet'],
        ['invest', 'chart-line', 'Invest', 'amber']
    ].map(([tab, icon, label, color]) => `<button class="money-action ${activeNav === tab ? 'selected' : ''}" onclick="selectAccountTab('${tab}')" ${activeNav === tab ? 'aria-current="page"' : ''}><span class="action-icon ${color}">${accountIcon(icon)}</span><span>${label}</span><i class="fas fa-chevron-right action-chevron" aria-hidden="true"></i></button>`).join('');
}

function investmentProgress() {
    const inv = currentUser.activeInvestment;
    if (!inv) return '';
    const elapsed = Math.max(0, Math.min(7, Math.floor((Date.now() - inv.startDate) / 86400000)));
    const days = 7 - elapsed;
    return `<section class="active-investment"><div class="section-heading"><h2>${accountIcon('chart-line')} Investment in progress</h2><span class="badge-pill">${days ? days + ' days left' : 'Maturing'}</span></div><div class="investment-numbers"><div><small>Invested</small><strong>${formatMoney(inv.amount)}</strong></div>${accountIcon('arrow-right')}<div><small>At maturity</small><strong>${formatMoney(inv.returnAmount)}</strong></div></div><div class="progress-bar" role="progressbar" aria-label="Investment cycle" aria-valuenow="${elapsed}" aria-valuemin="0" aria-valuemax="7"><div class="progress-fill" style="width:${elapsed / 7 * 100}%"></div></div><p>Day ${elapsed} of 7 · ${days ? 'Returns go straight to your wallet at maturity.' : 'Your account will update when maturity is confirmed.'}</p></section>`;
}

function transactionInfo(tx) {
    const structured = typeof tx !== 'string';
    const text = (structured ? tx.text : tx) || 'Account activity';
    const type = structured ? tx.type || '' : '';
    const amount = structured && Number.isFinite(tx.amount) ? tx.amount : null;
    const titles = { deposit: 'M-Pesa deposit', withdrawal: 'M-Pesa payout', investment: 'Investment started', investment_matured: 'Investment matured', savings_deposit: 'Added to savings', savings_withdrawal: 'Moved to wallet', loan_issued: 'Loan received', loan_repayment: 'Loan repayment' };
    const title = titles[type] || text.replace(/^[^\p{L}\p{N}]+/u, '');
    const credit = amount !== null ? amount > 0 : text.includes('+');
    const icon = /saving/.test(type + text.toLowerCase()) ? 'piggy-bank' : /invest/.test(type + text.toLowerCase()) ? 'chart-line' : /loan/.test(type + text.toLowerCase()) ? 'hand-holding-usd' : amount === null ? 'receipt' : credit ? 'arrow-down' : 'arrow-up';
    const date = structured && tx.date ? new Date(tx.date).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
    return { text, title, amount, credit, icon, date };
}

function activityMarkup(limit) {
    let transactions = (currentUser.transactionHistory || []).map(transactionInfo);
    if (activityFilter === 'in') transactions = transactions.filter(tx => tx.amount !== null && tx.amount > 0);
    if (activityFilter === 'out') transactions = transactions.filter(tx => tx.amount !== null && tx.amount < 0);
    if (limit) transactions = transactions.slice(0, limit);
    if (!transactions.length) return `<div class="activity-empty"><span>${accountIcon('receipt')}</span><strong>${activityFilter === 'all' ? 'Your story starts here' : 'No matching transactions'}</strong><p>${activityFilter === 'all' ? 'Deposits, transfers and investments will appear here.' : 'Try another filter to see more activity.'}</p>${activityFilter === 'all' ? `<button class="text-button" onclick="selectAccountTab('deposit')">Make your first deposit ${accountIcon('arrow-right')}</button>` : ''}</div>`;
    return transactions.map(tx => `<div class="activity-row"><span class="activity-icon ${tx.credit ? 'blue' : 'neutral'}">${accountIcon(tx.icon)}</span><div class="activity-description"><strong>${escapeHTML(tx.title)}</strong><small>${escapeHTML([tx.date, tx.title === tx.text ? '' : tx.text].filter(Boolean).join(' · ') || 'Account activity')}</small></div>${tx.amount !== null ? `<strong class="activity-amount ${tx.credit ? 'incoming' : ''}">${tx.amount > 0 ? '+' : tx.amount < 0 ? '−' : ''}${formatMoney(Math.abs(tx.amount))}</strong>` : ''}</div>`).join('');
}

function renderDashboardContent() {
    const limit = currentUser.loanEligibility?.availableLimit || 0;
    activityFilter = 'all';
    document.getElementById('dynamicContent').innerHTML = `
        <section class="services-section"><div class="section-heading"><h2>More ways to move forward</h2><span>Made for your next move</span></div><div class="service-grid">
            <button class="service-tile" onclick="selectAccountTab('savings')"><span class="service-icon violet">${accountIcon('piggy-bank')}</span><strong>Save a little.<br>Build something.</strong><small>Move money in and out, anytime.</small><span class="service-link">Open savings ${accountIcon('arrow-right')}</span></button>
            <button class="service-tile" onclick="selectAccountTab('loans')"><span class="service-icon peach">${accountIcon('hand-holding-usd')}</span><strong>${currentUser.activeLoan ? 'Your loan,<br>under control.' : 'A little extra,<br>when you need it.'}</strong><small>${currentUser.activeLoan ? 'Due ' + formatDate(currentUser.activeLoan.dueAt) : limit ? formatMoney(limit) + ' available to borrow' : 'Check your investment-based limit.'}</small><span class="service-link">${currentUser.activeLoan ? 'Manage loan' : 'View loan limit'} ${accountIcon('arrow-right')}</span></button>
            <button class="service-tile" onclick="selectAccountTab('referrals')"><span class="service-icon blue">${accountIcon('gift')}</span><strong>Good things<br>are better shared.</strong><small>Invite a friend. Earn a KES 50 bonus.</small><span class="service-link">Invite & earn ${accountIcon('arrow-right')}</span></button>
        </div></section>
        ${investmentProgress()}
        ${currentUser.activeLoan ? `<button class="loan-reminder" onclick="selectAccountTab('loans')"><span class="service-icon peach">${accountIcon('calendar')}</span><span><strong>${formatMoney(currentUser.activeLoan.outstandingAmount)} left to repay</strong><small>Due ${formatDate(currentUser.activeLoan.dueAt)}</small></span>${accountIcon('arrow-right')}</button>` : ''}
        <section class="card activity-card"><div class="section-heading"><h2>Recent activity</h2><button class="text-button" onclick="selectAccountTab('activity')">View all ${accountIcon('arrow-right')}</button></div>${activityMarkup(5)}</section>`;
}

function renderWalletTab() {
    activityFilter = 'all';
    document.getElementById('dynamicContent').innerHTML = `<div class="wallet-details"><div><span>Available to use</span><strong>${formatMoney(getWithdrawable())}</strong></div><div><span>Bonus balance</span><strong>${formatMoney(currentUser.bonusAmount)}</strong><small>For investing · cannot be withdrawn</small></div></div><section class="card activity-card"><div class="section-heading"><h2>Wallet activity</h2><button class="text-button" onclick="selectAccountTab('activity')">View all ${accountIcon('arrow-right')}</button></div>${activityMarkup(8)}</section>`;
}

function renderActivityTab() {
    document.getElementById('dynamicContent').innerHTML = `<section class="card activity-card"><div class="activity-filters" aria-label="Filter activity">${[['all', 'All activity'], ['in', 'Money in'], ['out', 'Money out']].map(([value, label]) => `<button class="filter-chip ${activityFilter === value ? 'active' : ''}" aria-pressed="${activityFilter === value}" onclick="activityFilter='${value}';renderActivityTab()">${label}</button>`).join('')}</div>${activityMarkup()}</section>`;
}

function renderInvestTab() {
    const plans = Object.entries(INVESTMENT_RULES).map(([amount, returns], index) => `<button type="button" class="investment-plan-card" data-amt="${amount}" aria-pressed="false"><span class="plan-top"><span>PLAN ${String(index + 1).padStart(2, '0')}</span><span class="plan-check">${accountIcon('check')}</span></span><span class="plan-amount">${formatMoney(amount)}</span><span class="plan-return">Receive <strong>${formatMoney(returns)}</strong></span><span class="plan-profit">+${formatMoney(returns - amount)} profit ${accountIcon('arrow-up-right-from-square')}</span><small>7-day investment</small></button>`).join('');
    document.getElementById('dynamicContent').innerHTML = `${investmentProgress()}<div class="section-heading"><h2>Choose your investment</h2><span>7-day plans</span></div><div class="plans-grid" id="plansGrid">${plans}</div><section class="card investment-checkout"><div><h2>Make your next move</h2><p>Your chosen amount is invested for 7 days.</p></div><div class="investment-selection"><label class="sr-only" for="planSelect">Investment plan</label><select id="planSelect">${Object.entries(INVESTMENT_RULES).map(([amount, returns]) => `<option value="${amount}">${formatMoney(amount)} → ${formatMoney(returns)}</option>`).join('')}</select><button class="btn-primary" onclick="investSelected()">Invest now ${accountIcon('arrow-right')}</button></div></section>`;
    document.querySelectorAll('.investment-plan-card').forEach(card => card.addEventListener('click', () => { document.getElementById('planSelect').value = card.dataset.amt; syncPlanSelection(); }));
    document.getElementById('planSelect').addEventListener('change', syncPlanSelection);
    syncPlanSelection();
}

function syncPlanSelection() {
    const value = document.getElementById('planSelect').value;
    document.querySelectorAll('.investment-plan-card').forEach(card => { const selected = card.dataset.amt === value; card.classList.toggle('selected', selected); card.setAttribute('aria-pressed', String(selected)); });
}

function moneySteps(steps) {
    return `<aside class="money-guide"><span class="guide-eyebrow">SIMPLE, FROM START TO FINISH</span><h2>You’re in control.</h2>${steps.map((step, index) => `<div class="guide-step"><span>${index + 1}</span><div><strong>${step[0]}</strong><p>${step[1]}</p></div></div>`).join('')}<div class="guide-note">${accountIcon('shield-alt')} Never share your password or M-Pesa PIN.</div></aside>`;
}

function renderDepositTab() {
    document.getElementById('dynamicContent').innerHTML = `<div class="money-form-layout"><section class="card money-form"><span class="form-symbol blue">${accountIcon('plus')}</span><h2>Add money with M-Pesa</h2><p class="form-intro">A quick top-up for your next move.</p><div class="form-group"><label for="depositPhone">M-Pesa number</label><input type="tel" inputmode="tel" autocomplete="tel" id="depositPhone" value="${escapeHTML(currentUser.phone || '')}" placeholder="0712 345 678"></div><div class="form-group amount-field"><label for="depositAmount">How much would you like to add?</label><div class="currency-input"><span>KES</span><input type="number" inputmode="decimal" id="depositAmount" min="100" step="0.01" placeholder="0.00" aria-describedby="depositMinimum"></div><small id="depositMinimum">Minimum deposit KES 100</small></div><div class="preset-group">${[100, 200, 500, 1000].map(amount => `<button class="preset-btn" onclick="setDeposit(${amount})">KES ${amount.toLocaleString()}</button>`).join('')}</div>${!currentUser.firstDepositBonusGiven ? `<div class="deposit-bonus">${accountIcon('gift')} Your first deposit of KES 200+ earns a KES 75 bonus.</div>` : ''}<button class="btn-primary full-button" onclick="processDeposit()">Continue to M-Pesa ${accountIcon('arrow-right')}</button><p class="form-footnote">You’ll confirm the payment on your phone.</p></section>${moneySteps([['Enter your details', 'Choose an M-Pesa number and an amount.'], ['Approve on your phone', 'Enter your PIN in the M-Pesa prompt.'], ['You’re ready to go', 'Your wallet updates once payment is confirmed.']])}</div>`;
}

function renderWithdrawTab() { renderPayoutForm(false); }
function renderSendTab() { renderPayoutForm(true); }
function renderPayoutForm(send) {
    document.getElementById('dynamicContent').innerHTML = `<div class="money-form-layout"><section class="card money-form"><span class="form-symbol ${send ? 'peach' : 'violet'}">${accountIcon(send ? 'paper-plane' : 'arrow-up-from-bracket')}</span><h2>${send ? 'Send to an M-Pesa number' : 'Withdraw to your M-Pesa'}</h2><p class="form-intro">${send ? 'Move money from your wallet to a recipient’s M-Pesa.' : 'Move available money back to your phone.'}</p><div class="available-inline"><span>Available balance</span><strong>${formatMoney(getWithdrawable())}</strong></div><div class="form-group"><label for="withdrawPhone">${send ? 'Recipient’s M-Pesa number' : 'Your M-Pesa number'}</label><input type="tel" inputmode="tel" id="withdrawPhone" value="${send ? '' : escapeHTML(currentUser.phone || '')}" placeholder="0712 345 678" autocomplete="off"></div><div class="form-group amount-field"><label for="withdrawAmount">${send ? 'Amount to send' : 'Amount to withdraw'}</label><div class="currency-input"><span>KES</span><input type="number" inputmode="decimal" id="withdrawAmount" min="200" max="${getWithdrawable()}" step="0.01" placeholder="0.00" aria-describedby="payoutMinimum"></div><small id="payoutMinimum">Minimum KES 200 · Bonuses cannot be withdrawn</small></div><div class="payout-timing">${accountIcon('clock')} <span><strong>Processed within 24 hours</strong>This uses the M-Pesa withdrawal service.</span></div><p class="form-feedback" id="payoutFeedback" role="status"></p><button class="btn-primary full-button" onclick="reviewPayout(${send})" ${payoutBusy ? 'disabled' : ''}>Review ${send ? 'transfer' : 'withdrawal'} ${accountIcon('arrow-right')}</button></section>${moneySteps([['Enter the M-Pesa number', send ? 'Check the recipient’s number carefully.' : 'Choose the M-Pesa number to receive your funds.'], ['Review before sending', 'Confirm the number, amount and processing time.'], ['We process your request', 'Payouts are processed within 24 hours.']])}</div>`;
}

function reviewPayout(send) {
    if (!currentUser || payoutBusy) return;
    const phone = document.getElementById('withdrawPhone').value.trim();
    const amount = Number(document.getElementById('withdrawAmount').value);
    const feedback = document.getElementById('payoutFeedback');
    if (!/^0[17]\d{8}$/.test(phone)) { feedback.textContent = 'Enter a valid M-Pesa number, starting with 07 or 01.'; return; }
    if (!Number.isFinite(amount) || amount < 200 || Math.round(amount * 100) !== amount * 100) { feedback.textContent = 'Enter at least KES 200, with up to two decimal places.'; return; }
    if (amount > getWithdrawable()) { feedback.textContent = 'Your available wallet balance is too low for this amount.'; return; }
    const content = document.getElementById('dynamicContent');
    content.innerHTML = `<section class="card money-form payout-review"><span class="form-symbol ${send ? 'peach' : 'violet'}">${accountIcon('paper-plane')}</span><h2>Everything look right?</h2><p class="form-intro">Confirm your ${send ? 'transfer' : 'withdrawal'} request.</p><div class="review-amount">${formatMoney(amount)}</div><div class="finance-detail"><span>To M-Pesa</span><strong>${escapeHTML(phone)}</strong></div><div class="finance-detail"><span>Processing time</span><strong>Within 24 hours</strong></div><div class="finance-detail"><span>Wallet balance after request</span><strong>${formatMoney(getWithdrawable() - amount)}</strong></div><p class="form-feedback" id="payoutFeedback" role="status"></p><div class="finance-actions"><button class="btn-outline" onclick="renderPayoutForm(${send})">Go back</button><button class="btn-primary" id="confirmPayoutButton">Confirm ${send ? 'send request' : 'withdrawal'}</button></div></section>`;
    document.getElementById('confirmPayoutButton').addEventListener('click', () => submitPayout({ phone, amount, send }));
}

async function submitPayout({ phone, amount, send }) {
    if (!currentUser || payoutBusy) return;
    const accountPhone = currentUser.phone;
    const sessionToken = authToken;
    payoutBusy = true;
    const button = document.getElementById('confirmPayoutButton');
    button.disabled = true; button.textContent = 'Submitting…';
    try {
        const data = await api('/api/withdraw', 'POST', { phone: accountPhone, amount, withdrawPhone: phone });
        if (!currentUser || currentUser.phone !== accountPhone || authToken !== sessionToken) return;
        currentUser = data.user; saveSession(currentUser); renderBalanceCards();
        document.getElementById('dynamicContent').innerHTML = `<section class="card payout-success"><span class="success-symbol">${accountIcon('check')}</span><span class="badge-pill">REQUEST SUBMITTED</span><h2>${send ? 'Your send request is in.' : 'Your withdrawal is in.'}</h2><p>${formatMoney(amount)} will be sent to <strong>${escapeHTML(phone)}</strong>.</p><div class="payout-timing">${accountIcon('clock')} Processing within 24 hours</div><button class="btn-primary" onclick="selectAccountTab('wallet')">Back to wallet ${accountIcon('arrow-right')}</button></section>`;
        resetIdleTimer();
    } catch (error) {
        const feedback = document.getElementById('payoutFeedback');
        if (feedback) feedback.textContent = error.status ? error.message : 'We could not confirm this request. Check your wallet and activity before making another request.';
        if (button.isConnected) { button.disabled = !error.status; button.textContent = error.status ? 'Try again' : 'Check your wallet'; }
    } finally { payoutBusy = false; }
}

function renderReferralsTab() {
    const referrals = currentUser.referralHistory || [];
    document.getElementById('dynamicContent').innerHTML = `<section class="card referral-hero"><span class="form-symbol blue">${accountIcon('gift')}</span><h2>A good move, shared.</h2><p>Earn KES 50 when a friend joins with your link and makes a first deposit of KES 200 or more.</p><div class="referral-stats"><div><strong>${currentUser.totalReferrals || 0}</strong><span>Friends invited</span></div><div><strong>${formatMoney(currentUser.referralBonus)}</strong><span>Bonus earned</span></div></div><div class="form-group"><label for="refLinkInput">Your invite link</label><div class="copy-link"><input id="refLinkInput" value="${escapeHTML(getInviteLink(currentUser.phone))}" readonly><button class="btn-primary" onclick="copyRefLink()">Copy link</button></div></div><button class="btn-outline" onclick="shareWhatsApp()">${accountIcon('share-nodes')} Share on WhatsApp</button></section><section class="card activity-card"><div class="section-heading"><h2>Your referrals</h2></div>${referrals.length ? referrals.map(referral => `<div class="activity-row"><span class="activity-icon blue">${accountIcon('user-plus')}</span><div class="activity-description"><strong>${escapeHTML(referral.name || 'Friend')}</strong><small>${formatDate(referral.date)}</small></div><span class="badge-pill">${referral.status === 'bonus earned' ? '+KES 50 bonus' : 'Awaiting deposit'}</span></div>`).join('') : '<div class="activity-empty"><strong>Your first invite starts here.</strong><p>Share your link to see your referrals.</p></div>'}</section>`;
}

function renderSettingsTab() {
    const google = googleEnabled() ? `<section class="card"><h2>Google sign-in</h2><p class="finance-help">${currentUser.googleEmail ? 'Linked to ' + escapeHTML(currentUser.googleEmail) : 'Link Google for a quicker way to sign in.'}</p>${currentUser.googleEmail ? '' : '<button class="btn-outline" onclick="linkGoogle()">Link Google account</button>'}</section>` : '';
    document.getElementById('dynamicContent').innerHTML = `<div class="account-profile"><span class="profile-avatar">${escapeHTML((currentUser.name || 'B')[0])}</span><div><h2>${escapeHTML(currentUser.name || 'Your account')}</h2><p>${escapeHTML(currentUser.phone || '')}</p></div><span class="badge-pill">Personal account</span></div><div class="account-shortcuts"><button onclick="selectAccountTab('savings')"><span class="service-icon violet">${accountIcon('piggy-bank')}</span><span><strong>Savings</strong><small>${formatMoney(currentUser.savingsBalance)} set aside</small></span>${accountIcon('chevron-right')}</button><button aria-label="View referrals" onclick="selectAccountTab('referrals')"><span class="service-icon blue">${accountIcon('gift')}</span><span><strong>Invite & earn</strong><small>Share your link with friends</small></span>${accountIcon('chevron-right')}</button><button onclick="selectAccountTab('activity')"><span class="service-icon peach">${accountIcon('receipt')}</span><span><strong>Transaction history</strong><small>All your money activity</small></span>${accountIcon('chevron-right')}</button></div><div class="settings-grid"><section class="card"><h2>Personal details</h2><div class="form-group"><label for="profileName">Full name</label><input id="profileName" value="${escapeHTML(currentUser.name || '')}" autocomplete="name"></div><div class="form-group"><label for="profileEmail">Email address</label><input type="email" id="profileEmail" value="${escapeHTML(currentUser.email || '')}" autocomplete="email"></div><button class="btn-primary" onclick="updateProfile()">Save changes</button></section><section class="card"><h2>Password & security</h2><div class="form-group"><label for="currentPass">Current password</label><input type="password" id="currentPass" autocomplete="current-password"></div><div class="form-group"><label for="newPass">New password</label><input type="password" id="newPass" autocomplete="new-password" placeholder="At least 6 characters"></div><div class="form-group"><label for="confirmPass">Confirm new password</label><input type="password" id="confirmPass" autocomplete="new-password"></div><button class="btn-outline" onclick="changePassword()">Update password</button></section>${google}<section class="card account-preferences"><h2>Make yourself at home</h2><button class="preference-row" onclick="toggleDarkMode()"><span>${accountIcon('moon')} Dark appearance</span>${accountIcon('circle-half-stroke')}</button><button class="preference-row" onclick="openResetPasswordModal()"><span>${accountIcon('key')} Reset password by email</span>${accountIcon('chevron-right')}</button><button class="preference-row sign-out" onclick="manualLogout()"><span>${accountIcon('right-from-bracket')} Log out</span>${accountIcon('arrow-right')}</button></section></div>`;
}

function renderActiveNav() {
    if (!currentUser) { manualLogout(); return; }
    const firstName = (currentUser.name || 'there').split(' ')[0];
    const headings = {
        dashboard: ['Hello, ' + firstName + ' 👋', 'Good to have you here. Let’s make your next move.', 'YOUR EVERYDAY MONEY'],
        wallet: ['Your wallet', 'Send, add and move your money in one place.'],
        deposit: ['Deposit money', 'Top up your wallet from M-Pesa.'],
        send: ['Send money', 'From your wallet to an M-Pesa number.'],
        withdraw: ['Withdraw money', 'Your money, back on your phone.'],
        invest: ['Grow your money', 'Find a plan that fits your next chapter.'],
        savings: ['Your savings', 'A little today. More possibilities tomorrow.'],
        loans: ['Your loans', 'A clear limit. A simple repayment.'],
        settings: ['Your account', 'The details that make this space yours.'],
        activity: ['Your activity', 'Every move, all in one place.'],
        referrals: ['Invite & earn', 'Bring your people along.']
    };
    accountHeading(...(headings[activeNav] || headings.dashboard));
    renderBalanceCards(); renderMoneyActions();
    const renderers = { dashboard: renderDashboardContent, wallet: renderWalletTab, deposit: renderDepositTab, send: renderSendTab, withdraw: renderWithdrawTab, invest: renderInvestTab, savings: renderSavingsTab, loans: renderLoansTab, settings: renderSettingsTab, referrals: renderReferralsTab, activity: renderActivityTab };
    (renderers[activeNav] || renderDashboardContent)();
}

function updateUIAfterChange() { updateAvatarAndGreeting(); renderActiveNav(); }
