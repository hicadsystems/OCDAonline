// Administrator sessions, kept in the database. The browser only holds a random
// id in an HttpOnly cookie, which page scripts cannot read. Role and status are
// read on every request, so a change applies at once.
const crypto = require("crypto");
const pool = require("../db");
const { ADMIN_IDLE_MINUTES } = require("./config");

const COOKIE = "ocda.admin";
const HOURS = 3600e3;
const LIFE = 10 * HOURS;          // sign in again after this, however busy
const PENDING_LIFE = 30 * 60e3;   // time to finish the second step
const IDLE = (ADMIN_IDLE_MINUTES + 2) * 60e3; // the page locks itself first; this is the backstop
const q = async (sql, params) => (await pool.execute(sql, params))[0];
const hash = (id) => crypto.createHash("sha256").update(id).digest("hex");

const ROLES = { superadmin: "superadmin", admin: "admin", viewadmin: "VIEWADMIN" };
const roleOf = (r) => ROLES[String(r || "").trim().toLowerCase()] || null;
const isActive = (v) => !(v === 0 || v === false || v === "0" || (Buffer.isBuffer(v) && v[0] === 0));

function cookieOf(req) {
  for (const part of String(req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === COOKIE) return /^[\w-]{43}$/.test(part.slice(i + 1).trim()) ? part.slice(i + 1).trim() : null;
  }
  return null;
}
const options = (req) => ({ httpOnly: true, sameSite: "lax", secure: !!req.secure, path: "/" });
const clearCookie = (req, res) => res.clearCookie(COOKIE, options(req));

/** Start a session, replacing the one this browser had. */
async function start(req, res, adminId, { mfa = false } = {}) {
  const old = cookieOf(req);
  if (old) await q("DELETE FROM admin_sessions WHERE id_hash = ?", [hash(old)]);
  const id = crypto.randomBytes(32).toString("base64url"), now = Date.now();
  await q("DELETE FROM admin_sessions WHERE expires_at <= ?", [now]);
  await q("INSERT INTO admin_sessions (id_hash, admin_id, created_at, last_seen, expires_at, mfa, ip) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [hash(id), adminId, now, now, now + (mfa ? LIFE : PENDING_LIFE), mfa ? 1 : 0, String(req.ip || "").slice(0, 45)]);
  res.cookie(COOKIE, id, options(req));
}

/** The signed-in administrator, or null. { id, fullname, email, role, mfa, locked, sid } */
async function load(req) {
  const cookie = cookieOf(req);
  if (!cookie) return null;
  const sid = hash(cookie), now = Date.now();
  const s = (await q(
    `SELECT s.*, a.Id AS aid, a.fullname, a.email, a.role, a.active
       FROM admin_sessions s JOIN admins a ON a.Id = s.admin_id WHERE s.id_hash = ? AND s.expires_at > ?`, [sid, now]))[0];
  if (!s || !isActive(s.active)) return null;
  const idle = s.mfa && now - Number(s.last_seen) > IDLE;
  if (idle && !s.locked) await q("UPDATE admin_sessions SET locked = 1 WHERE id_hash = ?", [sid]);
  else if (!s.locked && now - Number(s.last_seen) > 15e3) await q("UPDATE admin_sessions SET last_seen = ? WHERE id_hash = ?", [now, sid]);
  return { id: s.aid, fullname: s.fullname, email: s.email, role: roleOf(s.role), mfa: !!s.mfa, locked: !!s.locked || idle, enrol: Number(s.enrol_until) > now, sid };
}

const allowEnrol = (sid) => q("UPDATE admin_sessions SET enrol_until = ? WHERE id_hash = ?", [Date.now() + 15 * 60e3, sid]);
const lock = (sid) => q("UPDATE admin_sessions SET locked = 1 WHERE id_hash = ?", [sid]);
const unlock = (sid) => q("UPDATE admin_sessions SET locked = 0, lock_fails = 0, last_seen = ? WHERE id_hash = ?", [Date.now(), sid]);
const end = (sid) => q("DELETE FROM admin_sessions WHERE id_hash = ?", [sid]);
/** Sign this administrator out everywhere. */
const endAll = (adminId) => q("DELETE FROM admin_sessions WHERE admin_id = ?", [adminId]);
/** Count one unlock try; false when five have been used (the session is then ended). */
async function unlockTry(sid) {
  const r = await q("UPDATE admin_sessions SET lock_fails = lock_fails + 1 WHERE id_hash = ? AND lock_fails < 5", [sid]);
  if (!r.affectedRows) await end(sid);
  return r.affectedRows > 0;
}

module.exports = { start, load, clearCookie, allowEnrol, lock, unlock, unlockTry, end, endAll, roleOf, isActive };
