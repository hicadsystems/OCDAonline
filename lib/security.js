// Protections in front of every request: headers, cross-site check, page gate.
const path = require("path");
const { ALLOWED_ORIGINS } = require("./config");
const sessions = require("./adminSessions");

// Scripts run only from this site's own files: nothing typed into a form can
// ever run as a script, and inline handlers (onclick="…") don't work either.
const CSP = [
  "default-src 'self'", "script-src 'self'", "script-src-attr 'none'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:", "connect-src 'self' https://api.emailjs.com", "object-src 'none'", "base-uri 'none'",
  "form-action 'self'", "frame-ancestors 'none'",
].join("; ");

function headers(req, res, next) {
  res.set({
    "Content-Security-Policy": CSP,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  if (req.secure) res.set("Strict-Transport-Security", "max-age=15552000");
  if (/^\/(admin|api)\//i.test(req.path)) res.set("Cache-Control", "no-store");
  next();
}

/** Another website must not be able to send changes with a visitor's cookies. */
function sameSiteOnly(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const origin = req.headers.origin;
  let ok;
  if (origin) {
    let host = null;
    try { host = new URL(origin).host; } catch { /* "null" */ }
    ok = ALLOWED_ORIGINS.includes(origin) || (!!host && [req.headers.host, req.headers["x-forwarded-host"]].includes(host));
  } else ok = !["cross-site", "same-site"].includes(req.headers["sec-fetch-site"]);
  if (ok) return next();
  res.status(403).json({ code: "CROSS_SITE", message: "This request came from another website, so it was refused." });
}

const HOME = { superadmin: "/admin-dashboard.html", admin: "/admin-dashboard.html", VIEWADMIN: "/viewadmin-dashboard.html" };

/** The admin pages open only for a finished administrator sign-in. */
async function pageGate(req, res, next) {
  let p;
  try { p = decodeURIComponent(req.path); } catch { return res.status(400).end(); }
  p = path.posix.normalize(p.replace(/\\/g, "/")).toLowerCase().replace(/[. ]+$|::\$data$/g, "").replace(/\/+$/, "").replace(/\.html$/, "");
  if (!["/admin-dashboard", "/viewadmin-dashboard", "/verify-2fa"].includes(p)) return next();
  res.set("Cache-Control", "no-store");
  try {
    const a = await sessions.load(req);
    if (!a || !a.role) return res.redirect(302, "/adminlog.html");
    if (p === "/verify-2fa") return a.mfa ? res.redirect(302, HOME[a.role]) : next();
    if (!a.mfa) return res.redirect(302, "/verify-2fa.html");
    if (HOME[a.role] !== `${p}.html`) return res.redirect(302, HOME[a.role]);
    next();
  } catch (e) {
    console.error("Page check failed:", e.message);
    res.status(503).send("This page can't be opened now. Try again shortly.");
  }
}

module.exports = { headers, sameSiteOnly, pageGate, HOME };
