// Member sign-ins. The session holds the member's Id; the phone number and
// whether the sign-in still counts are read on every request, so a changed
// password, a changed number or a removed member takes effect at once.
const pool = require("../db");

function start(req, member) {
  return new Promise((resolve, reject) => {
    // A new session id, so one planted before sign-in is no use
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.member = { id: member.Id, at: Date.now() };
      req.session.save((e) => (e ? reject(e) : resolve()));
    });
  });
}

/** Sign the member out everywhere. */
async function passwordChanged(memberId) {
  await pool.execute(
    "INSERT INTO member_security (member_id, changed_at) VALUES (?, ?) ON DUPLICATE KEY UPDATE changed_at = VALUES(changed_at)",
    [memberId, Date.now()]);
}

async function required(req, res, next) {
  const s = req.session && req.session.member;
  const out = () => res.status(401).json({ message: "Your session has ended. Sign in again." });
  if (!s || !s.id) return out();
  try {
    const [[m]] = await pool.execute(
      "SELECT m.Id, m.PhoneNumber, s.changed_at FROM members m LEFT JOIN member_security s ON s.member_id = m.Id WHERE m.Id = ?", [s.id]);
    if (!m || Number(m.changed_at || 0) > Number(s.at || 0)) return req.session.destroy(out);
    req.member = { id: m.Id, phone: m.PhoneNumber };
    next();
  } catch (e) {
    console.error("Member session check failed:", e.message);
    res.status(500).json({ message: "Something went wrong on the server. Try again shortly." });
  }
}

module.exports = { start, passwordChanged, required };
