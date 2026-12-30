// Administrator sign-in: /admin/login, /admin/logout, /admin/me, /admin/mfa/*,
// /admin/session/*, /admin/forgot-password, /admin/reset-password, /admin/change-password
const express = require("express");
const QRCode = require("qrcode");
const { request } = require("../db-wrapper");
const pool = require("../db");
const { ADMIN_IDLE_MINUTES } = require("../lib/config");
const { text } = require("../lib/input");
const { hashPassword, verifyPassword, problemWith, ADMIN_MIN } = require("../lib/passwords");
const { rateLimit, failures } = require("../lib/rateLimit");
const sessions = require("../lib/adminSessions");
const mfa = require("../lib/mfa");
const codes = require("../lib/codes");
const mailer = require("../lib/mailer");
const audit = require("../lib/auditTrail");
const { HOME } = require("../lib/security");

const router = express.Router();
const HOUR = 3600e3;
const fail = (res, status, code, message, extra) => res.status(status).json({ code, message, ...extra });
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch((e) => {
  console.error(`${req.method} /admin${req.path}:`, e.message);
  if (!res.headersSent) fail(res, 500, "FAILED", "Something went wrong on the server. Try again shortly.");
});

const loginIp = rateLimit({ max: 30, failuresOnly: true });
const codeIp = rateLimit({ max: 50, windowMs: HOUR, failuresOnly: true });
const mailIp = rateLimit({ max: 20, windowMs: HOUR });
const loginTries = failures();
const resetTries = failures({ perAddress: 5, total: 60 });

const findByEmail = async (email) => (await request("SELECT Id, fullname, email, password, role, active FROM admins WHERE email = @email LIMIT 1").inputs({ email }).run()).recordset[0];

/** Save a password and sign the administrator out everywhere. */
async function setPassword(admin, password) {
  await pool.execute("UPDATE admins SET password = ? WHERE Id = ?", [await hashPassword(password), admin.Id]);
  await sessions.endAll(admin.Id);
  loginTries.clear(String(admin.Id));
  mailer.notify(admin.email, "Your OCDA administrator password was changed",
    "Your administrator password was just changed and you were signed out everywhere.\n\nIf this wasn't you, tell another super administrator at once.");
}

// ---------------------------------------------------------------- sign in
router.post("/login", loginIp, wrap(async (req, res) => {
  const email = text(req.body?.email), password = req.body?.password;
  if (!email || typeof password !== "string" || !password) return fail(res, 400, "MISSING", "Enter your email and password.");
  const admin = await findByEmail(email);
  const who = admin ? String(admin.Id) : `?${email.toLowerCase().slice(0, 100)}`;
  if (!loginTries.take(who, req, res)) return;

  const { ok, needsUpgrade } = await verifyPassword(password, admin && admin.password);
  if (!ok) {
    audit.note(req, { action: "sign-in failed", status: 401, actor: email });
    return fail(res, 401, "WRONG", "That email and password don't match an administrator account.");
  }
  loginTries.ok(who, req);
  // From here on the caller knows the password.
  const role = sessions.roleOf(admin.role);
  if (!sessions.isActive(admin.active)) return fail(res, 403, "INACTIVE", "This account is deactivated. Ask a super administrator to reactivate it.");
  if (!role) return fail(res, 403, "NO_ROLE", "This account has no administrator role. Ask a super administrator to set one.");
  if (needsUpgrade) await pool.execute("UPDATE admins SET password = ? WHERE Id = ?", [await hashPassword(password), admin.Id]);

  await sessions.start(req, res, admin.Id);
  audit.note(req, { action: "password accepted, second step next", status: 200, actor: admin.email, role });
  res.json({ next: "/verify-2fa.html" });
}));

router.post("/logout", wrap(async (req, res) => {
  const a = await sessions.load(req);
  if (a) { await sessions.end(a.sid); audit.note(Object.assign(req, { admin: a }), { action: "signed out", status: 200 }); }
  sessions.clearCookie(req, res);
  res.json({ message: "Signed out." });
}));

/** Any administrator session, finished or not. */
const session = wrap(async (req, res, next) => {
  req.admin = await sessions.load(req);
  if (!req.admin || !req.admin.role) return fail(res, 401, "SIGN_IN", "Your session has ended. Sign in again.");
  next();
});
const finished = [session, (req, res, next) =>
  !req.admin.mfa ? fail(res, 403, "MFA_REQUIRED", "Finish the second sign-in step to continue.")
    : req.admin.locked ? fail(res, 423, "LOCKED", "The session is locked. Enter your password to unlock it.") : next()];

router.get("/me", session, (req, res) => {
  const { id, fullname, email, role, mfa: done, locked } = req.admin;
  res.json({ id, fullname, email, role, mfa: done, locked, idleMinutes: ADMIN_IDLE_MINUTES, home: HOME[role] });
});

// ---------------------------------------------------------------- second step
const pending = [session, (req, res, next) => (req.admin.mfa ? fail(res, 409, "DONE", "You've already finished this step.") : next())];
const mayEnrol = wrap(async (req, res, next) => {
  if (await mfa.hasApp(req.admin.id)) return fail(res, 403, "USE_APP", "Use the authenticator app you already set up.");
  if (!req.admin.enrol) return fail(res, 403, "CONFIRM_FIRST", "Confirm the code sent to your email first.");
  next();
});

async function attempt(req, res, what, checkCode) {
  if (!(await mfa.takeTry(req.admin.id))) { fail(res, 429, "TOO_MANY", "Too many wrong codes. Try again in 15 minutes."); return false; }
  let ok = false;
  try { ok = await checkCode(); } catch (e) { console.error(`2FA ${what}:`, e.message); }
  if (!ok) {
    audit.note(req, { action: `second step failed (${what})`, status: 401 });
    fail(res, 422, "WRONG_CODE", "That code wasn't accepted. Check it and try again.");
    return false;
  }
  await mfa.clearTries(req.admin.id);
  return true;
}
/** A new session id once the step is done, so an earlier copy is no use. */
async function finish(req, res, what, extra = {}) {
  await sessions.start(req, res, req.admin.id, { mfa: true });
  await sessions.end(req.admin.sid);
  audit.note(req, { action: `signed in (${what})`, status: 200 });
  const { id, fullname, role } = req.admin;
  res.json({ admin: { id, fullname, role }, home: HOME[role], ...extra });
}

router.get("/mfa/status", pending, wrap(async (req, res) => {
  res.json({ app: await mfa.hasApp(req.admin.id), confirmed: req.admin.enrol, canEmail: mailer.canEmail(), recoveryLeft: await mfa.recoveryLeft(req.admin.id) });
}));

// Setting up an app needs a code from the registered e-mail (or from the server's
// own command line), so a stolen password alone can't register the thief's phone.
router.post("/mfa/email", mailIp, pending, wrap(async (req, res) => {
  const { id, email } = req.admin;
  if (await mfa.hasApp(id)) return fail(res, 400, "USE_APP", "Use your authenticator app.");
  if (!mailer.canEmail()) return fail(res, 503, "NO_MAIL", "Email isn't set up on this server. Ask your technical team for a set-up code.");
  const code = await codes.issue("admin-2fa", id);
  if (!code) return fail(res, 429, "WAIT", "A code was just sent. Wait a minute before asking for another.");
  try { await mailer.emailCode(email, code, "set up two-step sign-in", codes.MINUTES); } catch (e) {
    console.error("⛔ 2FA code not sent:", e.message);
    await codes.drop("admin-2fa", id);
    return fail(res, 503, "NOT_SENT", "The code couldn't be sent. Try again shortly.");
  }
  const [name, domain] = String(email).split("@");
  res.json({ sentTo: `${name.slice(0, 2)}***@${domain}`, minutes: codes.MINUTES });
}));
router.post("/mfa/email/confirm", codeIp, pending, wrap(async (req, res) => {
  if (await mfa.hasApp(req.admin.id)) return fail(res, 400, "USE_APP", "Use your authenticator app.");
  if (!(await attempt(req, res, "email code", () => codes.use("admin-2fa", req.admin.id, text(req.body?.code))))) return;
  await sessions.allowEnrol(req.admin.sid);
  res.json({ ok: true });
}));
router.post("/mfa/app/start", pending, mayEnrol, wrap(async (req, res) => {
  const { key, uri } = await mfa.start(req.admin.id, req.admin.email);
  res.json({ key, qr: await QRCode.toDataURL(uri, { margin: 1, width: 220 }) });
}));
router.post("/mfa/app/confirm", codeIp, pending, mayEnrol, wrap(async (req, res) => {
  if (!(await attempt(req, res, "app set-up", () => mfa.confirm(req.admin.id, text(req.body?.code))))) return;
  await audit.record(req, { action: "authenticator app added", status: 200 });
  mailer.notify(req.admin.email, "Two-step sign-in was set up on your OCDA account",
    "An authenticator app was just added to your administrator account.\n\nIf this wasn't you, tell another super administrator at once.");
  await finish(req, res, "authenticator app", { recoveryCodes: await mfa.newRecovery(req.admin.id) });
}));
router.post("/mfa/verify", codeIp, pending, wrap(async (req, res) => {
  if (await attempt(req, res, "authenticator app", () => mfa.verify(req.admin.id, text(req.body?.code)))) await finish(req, res, "authenticator app");
}));
router.post("/mfa/recovery", codeIp, pending, wrap(async (req, res) => {
  if (await attempt(req, res, "recovery code", () => mfa.useRecovery(req.admin.id, text(req.body?.code))))
    await finish(req, res, "recovery code", { recoveryLeft: await mfa.recoveryLeft(req.admin.id) });
}));

// ---------------------------------------------------------------- the owner's own account
const confirmPassword = async (req, res) => {
  const who = String(req.admin.id);
  if (!loginTries.take(who, req, res)) return false;
  const [[row]] = await pool.execute("SELECT password FROM admins WHERE Id = ?", [req.admin.id]);
  if (!(await verifyPassword(req.body?.password, row && row.password)).ok) { fail(res, 422, "WRONG_PASSWORD", "That password is incorrect."); return false; }
  loginTries.ok(who, req);
  return true;
};
router.post("/mfa/recovery/new", finished, wrap(async (req, res) => {
  if (!(await confirmPassword(req, res))) return;
  await audit.record(req, { action: "new recovery codes", status: 200 });
  res.json({ recoveryCodes: await mfa.newRecovery(req.admin.id) });
}));
router.post("/change-password", finished, wrap(async (req, res) => {
  const next = req.body?.newPassword;
  const problem = problemWith(next, { min: ADMIN_MIN, who: { names: req.admin.fullname, email: req.admin.email } });
  if (problem) return fail(res, 400, "WEAK", problem);
  if (!(await confirmPassword(req, res))) return;
  if (next === req.body.password) return fail(res, 400, "SAME", "Choose a password you aren't using now.");
  await audit.record(req, { action: "changed own password", status: 200 });
  await setPassword({ Id: req.admin.id, email: req.admin.email }, next);
  sessions.clearCookie(req, res);
  res.json({ message: "Password changed. Sign in again." });
}));

// ---------------------------------------------------------------- lock screen
router.post("/session/touch", finished, (req, res) => res.json({ ok: true })); // loading the session notes the time
router.post("/session/lock", session, wrap(async (req, res) => { await sessions.lock(req.admin.sid); res.json({ locked: true }); }));
router.post("/session/unlock", session, wrap(async (req, res) => {
  if (!req.admin.mfa) return fail(res, 403, "MFA_REQUIRED", "Finish the second sign-in step to continue.");
  if (!(await sessions.unlockTry(req.admin.sid))) {
    audit.note(req, { action: "locked session ended after wrong passwords", status: 401 });
    sessions.clearCookie(req, res);
    return fail(res, 401, "SIGN_IN", "Too many wrong passwords. Sign in again.");
  }
  if (!(await confirmPassword(req, res))) return;
  await sessions.unlock(req.admin.sid);
  res.json({ locked: false });
}));

// ---------------------------------------------------------------- forgotten password
router.post("/forgot-password", mailIp, wrap(async (req, res) => {
  const email = text(req.body?.email);
  if (!email) return fail(res, 400, "MISSING", "Enter your email address.");
  const admin = await findByEmail(email);
  // The same answer, before anything is sent, whether or not the account exists.
  res.json({ message: `If that email belongs to an administrator, a code is on its way. It works for ${codes.MINUTES} minutes.` });
  if (!admin || !sessions.isActive(admin.active)) return;
  try {
    const code = await codes.issue("admin-reset", admin.Id);
    if (!code) return;
    try { await mailer.emailCode(admin.email, code, "set a new administrator password", codes.MINUTES); } catch (e) { await codes.drop("admin-reset", admin.Id); throw e; }
  } catch (e) { console.error("⛔ Reset code not sent:", e.message); }
}));
router.post("/reset-password", codeIp, wrap(async (req, res) => {
  const email = text(req.body?.email), code = text(req.body?.code), next = req.body?.newPassword;
  if (!email || !code) return fail(res, 400, "MISSING", "Enter your email address and the code we sent.");
  const problem = problemWith(next, { min: ADMIN_MIN, who: { email } });
  if (problem) return fail(res, 400, "WEAK", problem, { field: "newPassword" });
  const admin = await findByEmail(email);
  if (!resetTries.take(admin ? String(admin.Id) : `?${email.toLowerCase().slice(0, 100)}`, req, res)) return;
  if (!admin || !sessions.isActive(admin.active) || !(await codes.use("admin-reset", admin.Id, code)))
    return fail(res, 400, "BAD_CODE", "That code is wrong, has expired or was already used. Ask for a new one.", { field: "code" });
  await audit.record(req, { action: "password reset with emailed code", status: 200, actor: admin.email, role: admin.role });
  await setPassword(admin, next);
  resetTries.clear(String(admin.Id));
  res.json({ message: "Password updated. Sign in with your new password." });
}));

module.exports = { router, clearLoginTries: (id) => loginTries.clear(String(id)) };
