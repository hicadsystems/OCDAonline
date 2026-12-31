// Central configuration. All secrets come from .env — never hard-code them.
require("dotenv").config();
const crypto = require("crypto");

// Authenticator secrets, sessions and the audit trail are all tied to this value.
// A temporary one would lock every administrator out at the next restart.
const SECRET = process.env.JWT_SECRET || "";
if (SECRET.length < 32) {
  throw new Error(
    "JWT_SECRET is missing from .env or shorter than 32 characters. Make one with:\n" +
      "  node -e \"console.log(require('crypto').randomBytes(48).toString('hex'))\"",
  );
}
const derive = (label) => crypto.createHmac("sha256", SECRET).update(label).digest();

const number = (v, fallback) => (Number(v) > 0 ? Number(v) : fallback);
const trust = String(process.env.TRUST_PROXY ?? "1").trim();

module.exports = {
  PORT: Number(process.env.PORT) || 5500,
  IS_PROD: process.env.NODE_ENV === "production",
  SESSION_SECRET: process.env.SESSION_SECRET || crypto.createHash("sha256").update(`session:${SECRET}`).digest("hex"),
  MFA_KEY: process.env.MFA_KEY ? crypto.createHash("sha256").update(process.env.MFA_KEY).digest() : derive("ocda mfa"),
  AUDIT_KEY: process.env.AUDIT_KEY || derive("ocda audit"),
  CODE_KEY: derive("ocda one-time codes"),
  // Number of proxies in front of the app, or a comma list of their addresses.
  TRUST_PROXY: /^\d+$/.test(trust) ? Number(trust) : trust,
  ADMIN_IDLE_MINUTES: number(process.env.ADMIN_IDLE_MINUTES, 5),
  ALLOW_WEAK_MEMBER_PASSWORDS: process.env.ALLOW_WEAK_MEMBER_PASSWORDS === "true",
  // Other addresses of this same site, for the cross-site request check.
  ALLOWED_ORIGINS: (process.env.ALLOWED_ORIGINS || "https://oyinakokocda.org,https://www.oyinakokocda.org")
    .split(",").map((s) => s.trim()).filter(Boolean),
};
