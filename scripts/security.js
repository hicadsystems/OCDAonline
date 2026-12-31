#!/usr/bin/env node
// Account tasks done on the server itself, for set-up and for when nobody can sign in.
const crypto = require("crypto");
const pool = require("../db");
const schema = require("../lib/schema");
const { hashPassword, isHash, problemWith, ADMIN_MIN } = require("../lib/passwords");
const { isEmail, isPlain } = require("../lib/input");
const sessions = require("../lib/adminSessions");
const mfa = require("../lib/mfa");
const codes = require("../lib/codes");
const audit = require("../lib/auditTrail");

const HELP = `node scripts/security.js <command>

  create-admin <email> "<full name>" [role]   role: superadmin (default), admin or VIEWADMIN
                               the password is read from ADMIN_PASSWORD, or made for you
  list                         administrators, their role and two-step sign-in
  setup-code <email>           a one-time code to use where the page asks for the emailed one
  reset-2fa <email>            forget a lost phone; they set it up again at the next sign-in
  set-role <email> <role>
  hash-passwords               hash every password still stored in plain text
  verify-audit                 check the audit trail for tampering`;

async function find(email) {
  const [[a]] = await pool.execute("SELECT Id, fullname, email, role, active FROM admins WHERE email = ? LIMIT 1", [String(email || "")]);
  if (!a) throw new Error(`No administrator has the email "${email || ""}".`);
  return a;
}
const log = (action, target) => audit.record(null, { action, target, actor: "server command line", status: 200 });

const COMMANDS = {
  async "create-admin"([email, name, role = "superadmin"]) {
    if (!isEmail(String(email || "")) || !name || !isPlain(name, 50)) throw new Error("Give an email address and a full name.");
    const r = sessions.roleOf(role);
    if (!r) throw new Error("The role is superadmin, admin or VIEWADMIN.");
    const password = process.env.ADMIN_PASSWORD || crypto.randomBytes(12).toString("base64url");
    const problem = problemWith(password, { min: ADMIN_MIN, who: { names: name, email } });
    if (problem) throw new Error(problem);
    const [[taken]] = await pool.execute("SELECT Id FROM admins WHERE email = ? LIMIT 1", [email]);
    if (taken) throw new Error("An administrator with this email already exists.");
    await log("administrator created", email);
    await pool.execute("INSERT INTO admins (fullname, email, password, role, active, created_at) VALUES (?, ?, ?, ?, 1, ?)",
      [name, email, await hashPassword(password), r, new Date()]);
    console.log(`Created ${email} (${r}).${process.env.ADMIN_PASSWORD ? "" : ` Password: ${password}`}`);
  },
  async list() {
    const [rows] = await pool.query("SELECT a.Id, a.email, a.fullname, a.role, a.active, s.totp_secret IS NOT NULL AS app FROM admins a LEFT JOIN admin_security s ON s.admin_id = a.Id ORDER BY a.Id");
    console.table(rows.map((r) => ({ id: r.Id, email: r.email, name: r.fullname, role: sessions.roleOf(r.role) || `NOT VALID: ${r.role}`, active: sessions.isActive(r.active), twoStep: !!r.app })));
  },
  async "setup-code"([email]) {
    const a = await find(email);
    await log("two-step set-up code made", a.email);
    console.log(`Set-up code for ${a.email}: ${await codes.issue("admin-2fa", a.Id, { force: true })}  (works once, for ${codes.MINUTES} minutes)`);
  },
  async "reset-2fa"([email]) {
    const a = await find(email);
    await log("two-step sign-in reset", a.email);
    await mfa.reset(a.Id);
    await sessions.endAll(a.Id);
    console.log(`Two-step sign-in reset for ${a.email}.`);
  },
  async "set-role"([email, role]) {
    const a = await find(email), r = sessions.roleOf(role);
    if (!r) throw new Error("The role is superadmin, admin or VIEWADMIN.");
    await log(`role set to ${r}`, a.email);
    await pool.execute("UPDATE admins SET role = ? WHERE Id = ?", [r, a.Id]);
    console.log(`${a.email} is now ${r}.`);
  },
  async "hash-passwords"() {
    for (const [table, column] of [["members", "Password"], ["admins", "password"]]) {
      const [rows] = await pool.query(`SELECT Id, ${column} AS pw FROM ${table} WHERE ${column} IS NOT NULL AND ${column} <> ''`);
      let n = 0;
      for (const r of rows) {
        if (isHash(r.pw)) continue;
        // Only if it hasn't been changed meanwhile
        const [u] = await pool.execute(`UPDATE ${table} SET ${column} = ? WHERE Id = ? AND ${column} = ?`, [await hashPassword(r.pw), r.Id, r.pw]);
        n += u.affectedRows;
      }
      console.log(`${table}: ${n} plain-text password${n === 1 ? "" : "s"} hashed, ${rows.length - n} already done.`);
    }
  },
  async "verify-audit"() {
    const v = await audit.verify();
    console.log(v.ok ? `Intact: ${v.checked} entries.${v.locked ? "" : " Warning: the database doesn't block changes to it."}` : `PROBLEM: ${v.problem}`);
    if (!v.ok) process.exitCode = 1;
  },
};

(async () => {
  const [cmd, ...args] = process.argv.slice(2);
  if (!Object.hasOwn(COMMANDS, cmd || "")) return console.log(HELP);
  await schema.ready();
  await COMMANDS[cmd](args);
})().catch((e) => { console.error(e.message); process.exitCode = 1; }).finally(() => pool.end());
