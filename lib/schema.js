// Creates the security tables (sql/security_tables.sql) and the triggers that
// make the audit trail append-only. Existing tables are never changed.
const fs = require("fs");
const path = require("path");
const pool = require("../db");

let state = null;

async function create() {
  const sql = fs.readFileSync(path.join(__dirname, "..", "sql", "security_tables.sql"), "utf8").replace(/^--.*$/gm, "");
  for (const statement of sql.split(";").map((s) => s.trim()).filter(Boolean)) await pool.query(statement);

  for (const event of ["UPDATE", "DELETE"]) {
    const name = `admin_audit_no_${event.toLowerCase()}`;
    const [has] = await pool.query("SELECT 1 FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE() AND TRIGGER_NAME = ?", [name]);
    if (has.length) continue;
    await pool
      .query(`CREATE TRIGGER ${name} BEFORE ${event} ON admin_audit_log FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'The audit trail cannot be changed'`)
      .catch((e) => console.warn(`⚠️  Audit trail is not write-protected in the database (${e.message}). Edits would still show in "Check for tampering".`));
  }
}

/** Resolves once the tables exist. Tried again on the next call if it failed. */
function ready() {
  if (!state) state = create().catch((e) => { state = null; throw e; });
  return state;
}

module.exports = { ready };
