// One-time codes sent by e-mail or SMS. Kept hashed, work once, expire, and
// stop working after 30 wrong tries however many addresses they come from.
const crypto = require("crypto");
const pool = require("../db");
const { CODE_KEY } = require("./config");

const MINUTES = 15, RESEND_MS = 60e3, HOUR = 3600e3, PER_HOUR = 5, MAX_TRIES = 30;
const hash = (kind, id, code) => crypto.createHmac("sha256", CODE_KEY).update(`${kind}:${id}:${code}`).digest("hex");

/** A new code, or null when one was just sent or too many were asked for. */
async function issue(kind, id, { force = false } = {}) {
  const now = Date.now();
  const code = String(crypto.randomInt(0, 1e8)).padStart(8, "0");
  await pool.execute("INSERT IGNORE INTO security_codes (kind, subject_id) VALUES (?, ?)", [kind, id]);
  // window_sent before window_start: MySQL uses the new value of a column in later assignments
  const [r] = await pool.execute(
    `UPDATE security_codes SET code_hash = ?, expires_at = ?, sent_at = ?, tries = 0,
        window_sent = IF(window_start <= ?, 1, window_sent + 1),
        window_start = IF(window_start <= ?, ?, window_start)
      WHERE kind = ? AND subject_id = ? AND (? OR (sent_at <= ? AND (window_start <= ? OR window_sent < ?)))`,
    [hash(kind, id, code), now + MINUTES * 60e3, now, now - HOUR, now - HOUR, now, kind, id, force ? 1 : 0, now - RESEND_MS, now - HOUR, PER_HOUR]);
  return r.affectedRows ? code : null;
}

/** It could not be sent: drop it, so another can be asked for at once. */
const drop = (kind, id) => pool.execute("UPDATE security_codes SET code_hash = NULL, sent_at = 0 WHERE kind = ? AND subject_id = ?", [kind, id]);

/** True once for the right code. The try is counted before the check. */
async function use(kind, id, given) {
  const code = String(given || "").replace(/\D/g, "");
  const [t] = await pool.execute(
    "UPDATE security_codes SET tries = tries + 1 WHERE kind = ? AND subject_id = ? AND code_hash IS NOT NULL AND expires_at > ? AND tries < ?",
    [kind, id, Date.now(), MAX_TRIES]);
  if (!t.affectedRows || code.length !== 8) return false;
  const [r] = await pool.execute("UPDATE security_codes SET code_hash = NULL WHERE kind = ? AND subject_id = ? AND code_hash = ?", [kind, id, hash(kind, id, code)]);
  return r.affectedRows === 1;
}

module.exports = { MINUTES, issue, drop, use };
