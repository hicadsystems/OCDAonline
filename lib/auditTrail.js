// Who did what, and when: every change made in the admin console, every
// administrator sign-in, every refused change. Tamper-evident:
//   - rows are only inserted; database triggers refuse UPDATE and DELETE
//   - each row's hash covers the row and the hash before it, keyed with AUDIT_KEY
//   - the latest row is also noted in a file outside the database, so rows cut
//     off the end show too
// A change is written BEFORE it is made, and refused if it can't be written.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const pool = require("../db");
const { AUDIT_KEY } = require("./config");

const HEAD_FILE = process.env.AUDIT_HEAD_FILE || path.join(__dirname, "..", "logs", "audit-head.json");
const GENESIS = "0".repeat(64);
const SECRET_FIELD = /pass|pwd|token|secret|otp|^code$|hash/i;
const FIELDS = ["id", "at", "actor", "actor_role", "ip", "action", "target", "status", "detail"];

const cut = (v, n) => (v == null ? null : [...String(v).replace(/[\u0000-\u001f]/g, " ")].slice(0, n).join(""));
const hashOf = (row, prev) =>
  crypto.createHmac("sha256", AUDIT_KEY).update(JSON.stringify([prev, ...FIELDS.map((f) => (row[f] == null ? null : String(row[f])))])).digest("hex");

/** The request body without secrets, short enough to keep. */
function redact(v, depth = 0) {
  if (v == null || typeof v === "number" || typeof v === "boolean") return v;
  if (typeof v === "string") return cut(v, 200);
  if (depth > 2) return "…";
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => redact(x, depth + 1));
  return Object.fromEntries(Object.entries(v).slice(0, 40).map(([k, x]) => [cut(k, 50), SECRET_FIELD.test(k) ? "[hidden]" : redact(x, depth + 1)]));
}

let queue = Promise.resolve();
function record(req, { action, target, status = null, detail = null, actor, role }) {
  const who = req && req.admin;
  const row = {
    at: new Date().toISOString(),
    actor: cut(actor || (who && who.email) || "system", 120),
    actor_role: cut(role || (who && who.role) || null, 50),
    ip: cut(req && req.ip, 45),
    action: cut(action, 150),
    target: cut(target || (req && String(req.originalUrl || "")) || null, 300),
    status,
    detail: detail == null ? null : cut(typeof detail === "string" ? detail : JSON.stringify(detail), 4000),
  };
  const run = queue.then(() => insert(row));
  queue = run.catch(() => {});
  return run;
}
/** The same, for events that must not fail the request. */
const note = (req, entry) => record(req, entry).catch((e) => console.error("Audit trail:", e.message));

async function insert(row) {
  const c = await pool.getConnection();
  try {
    const [[l]] = await c.query("SELECT GET_LOCK('ocda_audit', 10) AS ok");
    if (!Number(l.ok)) throw new Error("audit trail is busy");
    try {
      const [[last]] = await c.query("SELECT id, hash FROM admin_audit_log ORDER BY id DESC LIMIT 1");
      row.id = last ? Number(last.id) + 1 : 1;
      const prev = last ? last.hash : GENESIS, hash = hashOf(row, prev);
      await c.query(`INSERT INTO admin_audit_log (${FIELDS.join(", ")}, prev_hash, hash) VALUES (${FIELDS.map(() => "?").join(", ")}, ?, ?)`,
        [...FIELDS.map((f) => row[f]), prev, hash]);
      try {
        fs.mkdirSync(path.dirname(HEAD_FILE), { recursive: true });
        fs.writeFileSync(HEAD_FILE, JSON.stringify({ id: row.id, hash }));
      } catch (e) { console.error("Audit head not saved:", e.message); }
    } finally {
      await c.query("SELECT RELEASE_LOCK('ocda_audit')").catch(() => {});
    }
  } finally { c.release(); }
}

/** Walk the chain. { ok, checked, problem?, locked? } */
async function verify() {
  let prev = GENESIS, id = 0, headHash = null, head = null;
  try { head = JSON.parse(fs.readFileSync(HEAD_FILE, "utf8")); } catch { /* none yet */ }
  for (;;) {
    const [rows] = await pool.query(`SELECT ${FIELDS.join(", ")}, prev_hash, hash FROM admin_audit_log WHERE id > ? ORDER BY id LIMIT 2000`, [id]);
    if (!rows.length) break;
    for (const r of rows) {
      if (Number(r.id) !== id + 1) return { ok: false, checked: id, problem: `Entries ${id + 1} to ${Number(r.id) - 1} are missing.` };
      if (r.prev_hash !== prev || hashOf(r, prev) !== r.hash) return { ok: false, checked: id, problem: `Entry ${r.id} has been changed.` };
      prev = r.hash; id = Number(r.id);
      if (head && head.id === id) headHash = r.hash;
    }
  }
  if (head && head.id > id) return { ok: false, checked: id, problem: `Entries after ${id} have been removed (the last was ${head.id}).` };
  if (head && headHash !== head.hash) return { ok: false, checked: id, problem: `Entry ${head.id} is not the one that was recorded.` };
  if (!head && id) return { ok: false, checked: id, problem: "The head file is missing, so entries removed from the end can't be ruled out." };
  const [t] = await pool.query("SELECT TRIGGER_NAME FROM information_schema.TRIGGERS WHERE EVENT_OBJECT_SCHEMA = DATABASE() AND EVENT_OBJECT_TABLE = 'admin_audit_log'");
  return { ok: true, checked: id, locked: t.length >= 2 };
}

async function list({ search, from, to, page = 1, limit = 50 }) {
  const w = [], p = [];
  if (from) { w.push("at >= ?"); p.push(String(from)); }
  if (to) { w.push("at < ?"); p.push(String(to)); }
  if (search) {
    const s = `%${String(search).replace(/[\\%_]/g, "\\$&")}%`;
    w.push("(actor LIKE ? OR action LIKE ? OR target LIKE ? OR detail LIKE ?)"); p.push(s, s, s, s);
  }
  const where = w.length ? `WHERE ${w.join(" AND ")}` : "";
  const n = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200), pg = Math.max(parseInt(page, 10) || 1, 1);
  const [rows] = await pool.query(`SELECT ${FIELDS.join(", ")} FROM admin_audit_log ${where} ORDER BY id DESC LIMIT ? OFFSET ?`, [...p, n, (pg - 1) * n]);
  const [[c]] = await pool.query(`SELECT COUNT(*) AS n FROM admin_audit_log ${where}`, p);
  return { rows, total: Number(c.n), page: pg, limit: n };
}

module.exports = { record, note, verify, list, redact };
