# VINDU HAVELI: Windows Setup Guide (beginner friendly)

Everything below is typed into **Windows PowerShell**. (Start menu → type `PowerShell` → open it.)

## 1. Install Node.js (one time)
```powershell
winget install OpenJS.NodeJS.LTS
```
Close PowerShell, open it again, then check (you need **Node 22.13 or newer**; Node 24 works):
```powershell
node -v
npm -v
```
You should see version numbers, and `node -v` must be v22.13 or higher.

## 2. Unzip the project and open it
Right-click the ZIP → *Extract All*, or:
```powershell
cd $HOME\Downloads
Expand-Archive .\VINDU-HAVELI-ADVANCED-RESTAURANT.zip -DestinationPath $HOME\Documents\
cd $HOME\Documents\vindu-haveli
```
(If your folder name differs, `cd` into the folder that contains `package.json`.)

## 3. Install the packages
```powershell
npm install
```
Needs internet. The database is SQLite built into Node, so nothing needs compiling. If an earlier attempt failed halfway, first run `Remove-Item -Recurse -Force node_modules` (close VS Code or any program using the folder).

## 4. Create your settings file
```powershell
Copy-Item .env.example .env.local
notepad .env.local
```
Change at least:
- `OWNER_EMAIL` and `OWNER_PASSWORD`: your restaurant-owner login (created automatically on first start).
- `NEXT_PUBLIC_RESTAURANT_ADDRESS`: printed on receipts.

Save and close Notepad. **Never share `.env.local`.**

## 5. Add food photos, videos and your logo (optional but recommended)
```powershell
npm run images -- YOUR_PEXELS_API_KEY
```
(as before; free key at pexels.com/api)
- **Videos:** copy your `.mp4` files into `public\videos\` with the names in `public\videos\README.md`.
- **Logo:** copy your logo to `public\images\branding\restaurant-logo.png`.

Missing videos/logo are fine: the site falls back to its normal look.

## 6. Run the website
```powershell
npm run dev
```
Open http://localhost:3000. The database file is created automatically at `storage\vindu-haveli.db` (schema: `db\schema.sql`). Stop the site with **Ctrl + C**.

### Try it out
1. Click **Login/Sign up** → create a **Customer** account (no codes or OTP needed).
2. Dashboard → **BOOK DINE** → pick date, time, guests → pick a table → pay the advance.
   Without Razorpay keys you will see a clear **DEMO MODE** label and no money is charged.
3. After booking, answer **YES: ORDER FOOD** (menu → cart → checkout is linked to your table) or **NO**.
4. Log out, then log in with the owner email/password → **Owner Dashboard**: accept the booking, see the food order, open **Kitchen** and move the order New → Accepted → Preparing → Ready → Completed. The customer's **My Orders** page updates by itself.

## 7. Payments, refunds and emails (Razorpay + EmailJS)

### 7a. Razorpay (use TEST mode first)
1. https://dashboard.razorpay.com -> switch to **Test Mode** -> *Account & Settings -> API Keys* -> generate keys. Put `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` in `.env.local` (and in Vercel). Never commit them.
2. *Webhooks -> Add new webhook*: URL `https://YOUR-SITE/api/payments/webhook`, choose your own secret, put it in `RAZORPAY_WEBHOOK_SECRET`. Tick: `payment.captured`, `order.paid`, `payment.failed`, `refund.processed`, `refund.failed`.
   (Razorpay cannot reach `localhost`; for local webhook tests use a tunnel such as ngrok.)
3. Demo payments: only for local development (`ALLOW_DEMO_PAYMENTS=true` and no Razorpay keys). They can never run when `NODE_ENV=production`.

### 7b. Database migration
Nothing to do: every start applies the safe migration (adds `refunds`, `webhook_events`, `email_log` and two columns on `payments`; deletes nothing). To run it by hand against Turso: `npm run migrate`.

### 7c. Refunds (owner)
Owner dashboard -> reject/cancel a paid booking or order (a reason is required) -> it shows **Refund needed** -> **Payments & Refunds** tab (or the button on the card) -> **Initiate refund** -> choose full/partial -> confirm. The server calls Razorpay `POST /v1/payments/{id}/refund`. "Processed" is shown only when Razorpay says so (the webhook updates it). If a refund shows "being confirmed", press **Check status**; never start a second one.
Partial refunds can be switched off in Owner > Settings.

### 7d. EmailJS (exactly two templates)
1. EmailJS dashboard -> *Email Services*: connect your sender (Gmail etc.) -> copy the **Service ID**.
2. *Account -> General*: copy the **Public Key**. *Account -> Security*: copy/create the **Private Key (Access Token)** and turn ON **Allow EmailJS API for non-browser applications**.
3. *Email Templates -> Create* two templates. For each one, open the *Settings* tab and set: **To Email** `{{to_email}}`, **Subject** `{{subject}}`, **From Name** `{{restaurant_name}}`, **Reply To** `{{reply_to}}`. In the *Content* tab choose the code editor and paste the HTML:
   - Customer: `docs/emailjs/customer-template.html` -> copy its Template ID to `EMAILJS_CUSTOMER_TEMPLATE_ID`
   - Owner: `docs/emailjs/owner-template.html` -> copy its Template ID to `EMAILJS_OWNER_TEMPLATE_ID`
4. Fill `EMAILJS_SERVICE_ID`, `NEXT_PUBLIC_EMAILJS_PUBLIC_KEY`, `EMAILJS_PRIVATE_KEY`, `OWNER_NOTIFY_EMAIL`, `NEXT_PUBLIC_SITE_URL`.
All 30 email types reuse these two templates; only the variables change.

### 7e. Test (Razorpay Test Mode)
Cards/UPI for test mode: https://razorpay.com/docs/payments/payments/test-card-details/ (UPI success `success@razorpay`, failure `failure@razorpay`).
1. Book a table, pay -> booking appears for the owner, both emails arrive once.
2. Pay with the failure UPI -> the checkout shows the failure and you can retry; nothing is confirmed.
3. Owner rejects the paid booking -> "Refund needed" -> Initiate refund -> check Razorpay Dashboard (Test) -> Transactions -> Refunds, and the customer's page.
4. Order food with a card, then reject/cancel as owner and refund the same way.
5. `npm test` runs 61 automated tests (they use a fake Razorpay/EmailJS; they do NOT replace step 1-4).

### 7f. Go live
Razorpay: complete KYC, switch to **Live Mode**, generate Live keys, create the webhook again in Live mode (new secret), replace the three values in Vercel, redeploy. Keep `ALLOW_DEMO_PAYMENTS=false`. Make one small real payment and refund it yourself before opening to customers.

### 7g. Vercel
Add every variable from `.env.example` (Project -> Settings -> Environment Variables), including `TURSO_*`, `COOKIE_SECURE=true`, `NEXT_PUBLIC_SITE_URL` and `CRON_SECRET`, then redeploy. `vercel.json` schedules the daily owner summary at 17:30 UTC (11:00 PM IST).

## 8. Owner settings
Owner Dashboard → **Settings**: advance amount (default ₹200), booking duration (default 90 min), opening hours, slot interval, auto-confirm, and a form to give a customer a temporary password if they forgot theirs.

## 9. Check and build for production
```powershell
npm test
npm run build
npm start
```

## 10. Deploy

### Vercel (free) with a Turso online database
Vercel cannot keep files, so the website stores its data in Turso (a free online SQLite database).
1. Create a free account at https://turso.tech, create a database (pick the location nearest your customers) and copy its **URL** (starts with `libsql://`) and a **token**.
2. In Vercel > Project > Settings > Environment Variables add: `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `OWNER_EMAIL`, `OWNER_PASSWORD`, `OWNER_NAME`, `OWNER_PHONE`, `COOKIE_SECURE=true` (do not set `DATABASE_PATH`).
3. Redeploy. The tables and the owner account are created automatically on the first visit.

### Your own PC / a server with a disk
Leave `TURSO_DATABASE_URL` empty. The site then uses the local SQLite file (`DATABASE_PATH`). Run `npm run build` then `npm start`, behind HTTPS with `COOKIE_SECURE=true`. Back up the `.db` file regularly.

## Troubleshooting
- **"needs Node.js 22.13 or newer" error:** install the latest LTS: `winget install OpenJS.NodeJS.LTS`, reopen PowerShell.
- **EPERM / cannot remove folder during `npm install`:** close anything using the folder, then `Remove-Item -Recurse -Force node_modules` and run `npm install` again.
- You may see "SQLite is an experimental feature" in the console on some Node versions. It is harmless.
- **Port 3000 busy:** `npm run dev -- -p 3001`.
- **Start fresh (deletes all bookings/orders/users):** stop the site, then `Remove-Item .\storage\vindu-haveli.db*`.
- **Customer forgot password:** Owner Dashboard → Settings → temporary password.
- **Videos do not show:** names must match `public\videos\README.md` exactly; use MP4 (H.264); press Ctrl+F5.
