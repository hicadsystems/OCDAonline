// The second sign-in step for administrators: an authenticator app
// (RFC 6238), or a one-time recovery code. App secrets are encrypted; codes work
// once; five wrong tries stop the step for 15 minutes.
const crypto = require("crypto");
const pool = require("../db");
const { MFA_KEY } = require("./config");

const MAX_FAILS = 5, LOCK_MS = 15 * 60e3, ISSUER = "OCDA Admin";
const key = (label) => crypto.createHmac("sha256", MFA_KEY).update(label).digest();
const q = async (sql, params) => (await pool.execute(sql, params))[0];

async function row(id) {
  await q("INSERT IGNORE INTO admin_security (admin_id) VALUES (?)", [id]);
  return (await q("SELECT * FROM admin_security WHERE admin_id = ?", [id]))[0];
}
const hasApp = async (id) => !!(await row(id)).totp_secret;

/** Use up one try; counted before the check, in one statement. */
async function takeTry(id) {
  const now = Date.now();
  await row(id);
  await q("UPDATE admin_security SET fails = 0, locked_until = 0 WHERE admin_id = ? AND locked_until > 0 AND locked_until <= ?", [id, now]);
  // MySQL assigns left to right: locked_until must read the old `fails`
  const r = await q("UPDATE admin_security SET locked_until = IF(fails + 1 >= ?, ?, 0), fails = fails + 1 WHERE admin_id = ? AND locked_until = 0", [MAX_FAILS, now + LOCK_MS, id]);
  return r.affectedRows > 0;
}
const clearTries = (id) => q("UPDATE admin_security SET fails = 0, locked_until = 0 WHERE admin_id = ?", [id]);

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32(buf) {
  let bits = "", out = "";
  for (const b of buf) bits += b.toString(2).padStart(8, "0");
  for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, "0"), 2)];
  return out;
}
function totpAt(secret, step) {
  const c = Buffer.alloc(8);
  c.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac("sha1", secret).update(c).digest();
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, "0");
}
/** The 30-second step the code belongs to (one either side allowed), or 0. */
function stepOf(secret, given) {
  const code = String(given || "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(code)) return 0;
  const s = Math.floor(Date.now() / 30e3);
  return [0, -1, 1].map((d) => s + d).find((x) => crypto.timingSafeEqual(Buffer.from(totpAt(secret, x)), Buffer.from(code))) || 0;
}
function seal(buf, id) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key("totp"), iv).setAAD(Buffer.from(String(id)));
  const x = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), x]).toString("base64");
}
function open(sealed, id) {
  const b = Buffer.from(sealed, "base64");
  const d = crypto.createDecipheriv("aes-256-gcm", key("totp"), b.subarray(0, 12)).setAAD(Buffer.from(String(id)));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]);
}

async function start(id, label) {
  const secret = crypto.randomBytes(20);
  await row(id);
  await q("UPDATE admin_security SET totp_pending = ? WHERE admin_id = ?", [seal(secret, id), id]);
  const k = base32(secret);
  return { key: k, uri: `otpauth://totp/${encodeURIComponent(`${ISSUER}:${label}`)}?secret=${k}&issuer=${encodeURIComponent(ISSUER)}` };
}
async function confirm(id, code) {
  const r = await row(id);
  const step = r.totp_pending ? stepOf(open(r.totp_pending, id), code) : 0;
  if (!step) return false;
  await q("UPDATE admin_security SET totp_secret = totp_pending, totp_pending = NULL, totp_last_step = ? WHERE admin_id = ?", [step, id]);
  return true;
}
async function verify(id, code) {
  const r = await row(id);
  const step = r.totp_secret ? stepOf(open(r.totp_secret, id), code) : 0;
  if (!step) return false;
  // A code already used, or an older one, is refused; two at once: one wins.
  return (await q("UPDATE admin_security SET totp_last_step = ? WHERE admin_id = ? AND totp_last_step < ?", [step, id, step])).affectedRows === 1;
}

const recHash = (id, code) => crypto.createHmac("sha256", key("recovery")).update(`${id}:${String(code || "").toUpperCase().replace(/[^A-Z2-7]/g, "")}`).digest("hex");
async function newRecovery(id) {
  await q("DELETE FROM admin_recovery_codes WHERE admin_id = ?", [id]);
  const codes = Array.from({ length: 10 }, () => base32(crypto.randomBytes(10)));
  for (const c of codes) await q("INSERT INTO admin_recovery_codes (admin_id, code_hash) VALUES (?, ?)", [id, recHash(id, c)]);
  return codes.map((c) => c.match(/.{4}/g).join("-"));
}
const useRecovery = async (id, code) =>
  (await q("UPDATE admin_recovery_codes SET used_at = ? WHERE admin_id = ? AND code_hash = ? AND used_at IS NULL", [Date.now(), id, recHash(id, code)])).affectedRows === 1;
const recoveryLeft = async (id) => Number((await q("SELECT COUNT(*) AS n FROM admin_recovery_codes WHERE admin_id = ? AND used_at IS NULL", [id]))[0].n);

/** Forget the app and the recovery codes: the next sign-in sets them up again. */
async function reset(id) {
  await q("DELETE FROM admin_recovery_codes WHERE admin_id = ?", [id]);
  await q("DELETE FROM admin_security WHERE admin_id = ?", [id]);
}

module.exports = { hasApp, takeTry, clearTries, start, confirm, verify, totpAt, newRecovery, useRecovery, recoveryLeft, reset };
