# OCDA Online

Website, member portal and admin console for the Oyin-Akoko Community Development Association — https://oyinakokocda.org

## Run it

```bash
npm install
cp .env.example .env   # then fill in the database details and JWT_SECRET
npm start              # http://localhost:5500
```

Requires Node 20+ and MySQL. The database user must be able to create tables and triggers on first start, or run `sql/security_tables.sql` by hand.

## What's where

| Path | Purpose |
| --- | --- |
| `server.js` | Express app: member sign up / sign in, member portal API, static files |
| `routes/admin.js` | Admin API (`/admin/*`): members, ledger, expenses, reports, website content |
| `routes/adminAuth.js` | Administrator sign-in, two-step sign-in, lock, password reset |
| `lib/` | Security: sessions, two-step sign-in, codes, access rules, audit trail, headers, limits |
| `lib/accessRules.js` | Which role may call each admin route. A route not listed is refused |
| `scripts/security.js` | Account tasks on the server (run it with no arguments for the list) |
| `test/` | Attack tests |
| `db.js`, `db-wrapper.js` | MySQL pool and the `request` query helper (`@name` parameters) |
| `public/` | Pages, styles and browser scripts |
| `public/styles/tokens.css` | Colours, type and spacing shared by every page |
| `public/styles/site.css` | Public site, sign-in pages and form components |
| `public/styles/portal.css` | Member portal layout |
| `public/styles/admin-theme.css` | Admin consoles (re-skins the Tailwind utilities those pages use) |
| `sql/` | One-off SQL scripts (schema notes, seed data, migrations) |

## Pages

- Public: `/` (home), `/aboutus.html`, `/news.html`, `/faq.html`, `/contact.html`
- Members: `/member.html` (sign in), `/signup.html`, `/forgotpassword.html`, `/dashboard`
- Administrators: `/adminlog.html`, `/admin-dashboard.html`, `/viewadmin-dashboard.html` (view-only role)

## Putting the security update live

1. Back up the database. Fill in the new lines of `.env` (see `.env.example`): keys, e-mail, `TRUST_PROXY`.
2. `npm install`, then `npm start`. Look for "Security tables ready."
3. `node scripts/security.js list`: every administrator needs a real e-mail address and a valid role.
4. `node scripts/security.js hash-passwords`: hashes any password still stored in plain text.
5. Each administrator signs in, enters the emailed code, scans the picture with an authenticator app and keeps the recovery codes.

No e-mail service yet? `node scripts/security.js setup-code <email>` makes the code on the server.
First administrator of a new installation: `node scripts/security.js create-admin <email> "<full name>"`.

## Security notes

**Administrators**
- Password, then an authenticator app, every time. Ten one-time recovery codes; a super administrator can reset a lost phone (Administrators, Reset 2FA).
- The session is a random id in a cookie page scripts can't read. Role and status are checked on every request. Changing a password, deactivating or resetting 2FA signs the person out everywhere.
- The console locks after 5 idle minutes and sessions end after 10 hours.
- Every change is written to the audit trail before it is made. "Check for tampering" shows edited or removed entries.

**Members**
- No second step. Wrong passwords: 5 per account and address in 15 minutes, 30 per account in an hour. Easy-to-guess passwords don't work.
- A forgotten password needs a one-time code sent to the e-mail (or phone, with Termii SMS) on record. Without either, an administrator sets a new one.
- Changing the e-mail address or password needs the current password. A new password signs other devices out.
- Members only ever get their own records; ward and quarter enquiries give totals only.

**Everywhere**
- Scripts run only from this site's own files, so pages can't use inline scripts or `onclick`. Use `data-act` in the admin pages (`public/script/admin-security.js`) and wrap every inserted value in `esc()`.
- Changes sent from other websites are refused.
- Member sessions and limits are kept in memory: a restart signs members out. Run one copy of the app.

## Tests

They need an empty MySQL or MariaDB database whose name ends in `_test`. **Every table in it is dropped.**

```bash
TEST_MYSQL_DATABASE=ocda_test TEST_MYSQL_USER=ocda TEST_MYSQL_PASSWORD=test npm test
```
