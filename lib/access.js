// Puts sign-in, role and audit checks in front of every admin route (lib/accessRules.js).
const sessions = require("./adminSessions");
const audit = require("./auditTrail");

const { RULES, PUBLIC } = require("./accessRules");

const no = (status, code, message) => ({ status, code, message });

/** null when allowed, or { status, code, message }. Sets req.admin. */
async function decide(req, roles) {
  const a = await sessions.load(req);
  if (!a) return no(401, "SIGN_IN", "Your session has ended. Sign in again.");
  req.admin = a;
  if (!a.mfa) return no(403, "MFA_REQUIRED", "Finish the second sign-in step to continue.");
  if (a.locked) return no(423, "LOCKED", "The session is locked. Enter your password to unlock it.");
  if (!a.role || !roles.includes(a.role)) return no(403, "FORBIDDEN", "Your account isn't allowed to do this.");
  return null;
}

function check(key, roles) {
  return async (req, res, next) => {
    try {
      const bad = await decide(req, roles);
      const reading = req.method === "GET" || req.method === "HEAD";
      if (bad) {
        if (bad.code === "FORBIDDEN") audit.note(req, { action: `refused ${key}`, status: 403 });
        return res.status(bad.status).json(bad);
      }
      if (!reading) {
        try {
          await audit.record(req, { action: key, detail: audit.redact(req.body) });
        } catch (e) {
          console.error("⛔ Audit trail not writable:", e.message);
          return res.status(503).json(no(503, "AUDIT_DOWN", "This can't be done now: the audit trail isn't available."));
        }
        res.on("finish", () => audit.note(req, { action: `result ${key}`, status: res.statusCode }));
      }
      next();
    } catch (e) {
      console.error(`Access check failed (${key}):`, e.message);
      res.status(500).json(no(500, "ACCESS_ERROR", "Your access couldn't be checked. Try again."));
    }
  };
}

/** Put the check in front of every route of the router. Call after all routes are added. */
function guard(router) {
  for (const layer of router.stack) {
    if (!layer.route) continue;
    for (const method of Object.keys(layer.route.methods)) {
      const key = `${method.toUpperCase()} ${layer.route.path}`;
      const rule = Object.hasOwn(RULES, key) ? RULES[key] : [];
      if (rule === PUBLIC) continue;
      if (!rule.length) console.error(`⛔ No access rule for ${key}: add one to lib/accessRules.js`);
      layer.route[method](check(key, rule));
      layer.route.stack.unshift(layer.route.stack.pop());
    }
  }
  return router;
}

module.exports = { guard };
