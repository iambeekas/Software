# Lekha Accounting — v3 foundation

Two programs:

| Folder | Runs on | Purpose |
|---|---|---|
| `office/` | One PC in each customer's office | The accounting software. All data stays on this PC (one file per company in `office/data/companies`). Other PCs and phones on the office network open it in a browser. |
| `licence-server/` | Your server (VPS) | Activates installations by email code, issues signed licences, lets you block / renew / set limits. Holds **no accounting data**. |

## 1. Set up the licence server (once, by you)
1. Install Node.js 20+ on the server. In `licence-server/`: `npm install`, then `npm run keygen`.
2. Copy `keys/licence-key.js` to `office/src/licence-key.js` (replaces the development key). Keep `keys/private.pem` secret and backed up — losing it means re-issuing every office build.
3. Copy `.env.example` to `.env`: set `ADMIN_EMAILS`, and Gmail `SMTP_USER` + `SMTP_PASS` (a Google **App Password**, not your normal password).
4. `npm start`, put it behind HTTPS (e.g. Caddy or Nginx), and open `https://your-domain/admin`.
5. In admin: choose free trial or manual approval for new sign-ups, default limits (companies, users, installations, offline grace days). Per customer: active/blocked, expiry (+30 d / +1 year), limits; deactivate a PC.

## 2. Install at a customer office
1. Install Node.js LTS on the office PC. Copy the `office/` folder (with your `licence-key.js`).
2. Create `lekha.config` from `lekha.config.example` with your `LICENCE_SERVER` address.
3. Double-click `start.bat`. It prints the address for other devices, e.g. `http://192.168.1.20:8080`. Allow Node.js on **private networks** when Windows Firewall asks.
4. In the browser: activate with the customer's email code → create the owner → create the company.

Daily automatic backups are kept 30 days in `data/backups`. Copy them off the PC regularly.

## 3. Tests
In `office/`: `npm test` (engine scenarios + randomized fuzz with invariant checks).
With both servers running in dev mode: `node test/smoke-api.js` (API end to end) and `node test/e2e-browser.js` (browser, needs `playwright-core` and Chrome).
Dev without licence server: `LEKHA_DEV_LICENCE=1 node src/server.js`.
