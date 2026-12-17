# EMPIRE HQ v1.0

A mobile-first multi-venture owner command centre built with React, Firebase Authentication and Cloud Firestore. It includes a cashbook, inventory ledger, double-entry journal, ledger-based financial statements, operating registers, and owner data exports.

## 1. Create Firebase project
1. Open https://console.firebase.google.com/ and create a project named `empire-hq` (or your preferred project ID).
2. In Project settings, add a **Web app** and copy its Firebase configuration.
3. Under **Authentication → Sign-in method**, enable **Email/Password**.
4. Under **Firestore Database**, create a database. Start in production mode.
5. Open **Firestore → Rules**, paste the contents of `firestore.rules`, and publish.
6. Copy `.env.example` to `.env` and replace each value with your Web app configuration.

Firebase configuration values are public client configuration, not admin credentials. Never put service-account keys or private server credentials in this app.

## 2. Run locally
Install Node.js (18+ recommended), then in this folder:
```bash
npm install
npm run dev
```
Open the local URL Vite prints.

## 3. Build and deploy
```bash
npm run build
```
Deploy the `dist` folder to Firebase Hosting:
```bash
npm install -g firebase-tools
firebase login
firebase init hosting
# Choose the existing Firebase project; public directory: dist; configure as single-page app: Yes
firebase deploy
```
You can alternatively deploy `dist` to Netlify or another static host. Set the same `VITE_FIREBASE_*` environment variables in the hosting provider before building.

## 4. First use
Create your owner account in the app. All records are stored below `users/{your-auth-uid}/` in Firestore. Security rules restrict access to that signed-in account. Starter businesses are created on first sign-up and can be edited or paused; pausing preserves their history.

## What the built-in intelligence does
The Strategy tab uses transparent rules based on recorded data: revenue trends, expenses, estimated operating profit, customer activity, goals, and stock levels. The CEO briefing surfaces due obligations, low stock, overdue tasks, compliance renewals, open procurement, unpaid payroll and high-scoring risks. It is not an AI financial adviser and it does not invent missing costs or profit figures. Recommendations improve as you enter more complete records.

## Financial definitions
- Revenue: money received from sales/services.
- Cost of goods sold: cost attributable to the products actually sold.
- Operating expenses: running costs.
- Gross profit: revenue less cost of goods sold.
- Estimated operating profit: gross profit less operating expenses.
- Stock purchases: inventory cash outflow. They are not automatically treated as an expense in profit calculations, avoiding double-counting stock that has not yet sold.
- Owner withdrawals, capital contributions, and loans are cash movements, not sales revenue.
- Cashbook, inventory and manual journal entries accept USD, ZAR, ZWL, BWP, GBP, EUR or another currency using a manually entered USD-per-unit exchange rate. Ledger values and group reports are stored in USD. There is no live FX feed; obligations, payroll and owner-planning registers are currently entered in USD.

Employee access uses separate Firebase Authentication accounts and owner-issued invitation codes. The owner creates an invitation under Employees, chooses allowed businesses, and sends the code to the invited email address. The employee selects “Have an employee invitation?”, enters the exact invited email, creates a password and claims the code. The employee receives a separate task dashboard. Firestore rules permit staff to read only tasks assigned to their own UID within their approved business IDs and to update only task status, evidence and completion timestamps. Staff cannot read the owner cashbook, accounting, payroll, investments, stock, customer, or other private collections. The owner can revoke access from Employees. The role title is stored for workforce administration, but role-specific financial/HR/procurement module permissions and transaction approval workflows are not yet enabled; all non-task data remains owner-only. Never share the owner login with staff. Cashbook creation/archiving, operations record creation/updates/status changes/archives, obligation payments, inventory movements, manual journals, opening balances, business pauses and investment changes write audit records visible in Operations → Audit history. Posted journals are retained. The command bar includes a full JSON workspace backup; the module screens also provide CSV exports. The Owner Wealth screen tracks personal savings goals separately, projects 12/24/60-month contributions without assuming investment returns, and calculates a cautious owner-payment planning ceiling from current-month posted profit, ledger cash and protected commitments; it does not execute payments.


## Initial portfolio supplied for this build
The starter portfolio includes KwaPS LP Gas, Butchery, Liquor Store, Silwane EcoLodge & Campsite (tour organiser), Agriculture & Rabbit Farming, Lekokesh, Taskora Marketplace, and Primary School Mark Schedule.

On first owner sign-in, the application idempotently creates missing opening records from the owner-supplied facts: LP Gas stock starts from 100kg less the 9.92kg of supplied sales (90.08kg remaining) at the stated $1.55/kg supplier estimate; Russian sausages start from 120 units less 12 sold (108 remaining) at a derived $0.125/unit cost; Black Label is recorded at zero remaining stock after the 12 bottles bought for $19 were sold out by 27 November. These are flagged as opening balances and are not posted to the general ledger.

The agriculture asset register is also seeded with 3 × 585W solar panels, 100m 32mm poly pipe, 2,500L JoJo tank, 1,500W submersible pump, 2 window frames, 2 door frames, 300m fencing, sliding gate, furniture, window glass, hot chips machine, and a 5kg gas cylinder with 5kg gas. These records have no assumed monetary valuation. The farm register includes 4 rabbits (3 female, 1 male; 2 females pregnant), and an opening US$80 rabbit-supplier payable is recorded. Seed logic checks existing records before adding data and does not create opening accounting journals. Verify physical counts, invoices and current balances before relying on them.

## Accounting automation and limitations
- Cashbook sales and service revenue support cash or credit. Credit sales debit receivables; customer receipts clear receivables. Cashbook expenses and stock purchases support cash or supplier credit; supplier payments clear payables. Capital contributions, withdrawals and loan receipts create balanced journals.
- Inventory purchases post to Inventory (debit) and Cash or Accounts Payable (credit). Inventory sales post to Cash or Accounts Receivable, record revenue and a separate cost-of-goods-sold journal that reduces inventory. Wastage/damage and physical stocktakes adjust inventory and post shrinkage or surplus entries.
- Loan payments can be entered as principal and interest/fees separately. Principal reduces Loans Payable; interest/fees post to Interest Expense.
- The Accounting screen calculates an income statement and a statement of financial position from posted journals.
- Existing historical cashbook and stock records created before automatic posting are not back-posted. The Accounting screen includes a dedicated opening-balance workflow that posts each verified asset, liability, contra-asset or owner-equity balance against Opening Balance Equity, with duplicate protection and an audit event. Enter amounts only from verified source records and supporting documents.
- Manual journal entries remain available. The application does not replace review by a qualified accountant or local tax/payroll advice.
- The Investments screen tracks holdings, watchlist candidates, research thesis, risks and manually sourced valuations across USD/ZAR/ZWL/other currencies using a manually entered FX rate. It is not a live market feed, broker integration or personalised investment recommendation.
- Loan interest accrual schedules, automated tax/payroll calculations, bank feeds, automatic foreign-exchange rate feeds, consolidated intercompany eliminations, and employee role-based access are not yet enabled. The owner-payment estimate is a planning aid only and is not a substitute for cash reconciliation, tax/legal review or a formal period close.

## Installable app
The application includes a web app manifest, install icon and service worker for caching the static app shell. Firestore data requires an internet connection; offline form submissions are not queued or synced automatically.


## Employee access and task security
1. Publish the updated `firestore.rules` in Firebase Console → Firestore Database → Rules. This is required before using employee invitations; the Netlify ZIP does not publish Firestore rules.
2. Keep Email/Password enabled in Firebase Authentication.
3. Sign in as the owner, open **Employees**, create an invitation, select the employee's permitted businesses, and send the invitation code to the invited email.
4. The employee opens EMPIRE HQ, chooses **Have an employee invitation?**, enters the code and the exact invited email, then creates their own password.
5. In Operations → Tasks & performance, enter the employee's UID in **Assigned employee account UID** and select the matching business. The UID is displayed in Employees.
6. The employee signs in to see only tasks assigned to their UID and approved business scope. They can update task status and completion evidence. Revoke access from Employees when needed.

The invitation code is a one-time bearer token; share it only with the intended employee. Staff roles are descriptive at this stage: all non-task collections and all owner financial data remain inaccessible to employees. This is intentionally restrictive until each additional role-specific permission and approval workflow has been implemented and tested.


<!-- Deployment trigger: redeploy the unchanged 10 December application baseline. -->
