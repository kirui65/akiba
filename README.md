# Brandsphere Investements Ltd

Savings, investments and loans, with an M-Pesa wallet and a navy/cobalt interface.

Run `npm install`, then `npm start`. The server requires `FIREBASE_PROJECT_ID`,
`FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY` in its environment. Existing
Firebase accounts and Google configuration continue to work. M-Pesa deposits also
require `LIPWA_API_KEY`, `LIPWA_CHANNEL_ID`, and `CALLBACK_URL`; password reset emails
use `GMAIL_USER` and `GMAIL_APP_PASSWORD`.

## Product rules

- Savings transfers move available funds between the wallet and a separate savings
  balance. Transfers have no fee or lock-in. Bonuses cannot move to savings.
- Loan eligibility uses total investment principal started within the preceding
  14 days, including investments that have since matured. At least KES 500 qualifies.
  The limit is 60% of that principal, rounded down to the nearest shilling:
  KES 500 → KES 300; KES 1,000 → KES 600.
- One outstanding loan is allowed. Approved loans credit the wallet and are due
  seven days after issuance. The current terms are principal only, with no interest
  or fees. Repayment uses available wallet funds and supports partial payments.
- Loan requests show an animated review for up to five seconds. A slow connection
  produces a status/retry message, never an assumed approval. The client retains a
  request ID so a timeout or retry cannot credit a loan twice.

The inclusive KES 500 threshold and 60% ratio follow the supplied example. No
additional loan interest, savings interest, or investment return rates were added.
The investment plans retain their existing amounts and returns.

Investment history is recorded on new investments and retained at maturity. Legacy
active investments are included using their stored start dates. Old completed
investments recorded only as undated text cannot establish a 14-day eligibility
window; verified dated records must be migrated before they can count.

## Verification

Run `npm test` for eligibility boundaries, savings conservation, loan repayment,
authentication, concurrent account changes, and safe request retries. These tests
use isolated account data and do not connect to a live Firebase project.

`public/index.html` and `public/index-with-google.html` share their styles and
finance screens. The latter retains the existing Firebase web configuration.
