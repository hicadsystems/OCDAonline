// Starts the real app against an EMPTY test database whose name ends in _test
// (every table in it is dropped first). Settings: TEST_MYSQL_HOST, _PORT, _USER, _PASSWORD, _DATABASE.
const fs = require("fs"), os = require("os"), path = require("path"), crypto = require("crypto");
const { spawn, spawnSync } = require("child_process");
const mysql = require("mysql2/promise");
const bcrypt = require("bcryptjs");

const ROOT = path.join(__dirname, "..");
const e = process.env;

async function boot({ port = 5599, env: extra = {} } = {}) {
  const database = e.TEST_MYSQL_DATABASE || "ocda_test";
  if (!database.endsWith("_test")) throw new Error("The test database's name must end in _test: its tables are dropped.");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ocda-test-"));
  const env = {
    PATH: e.PATH, NODE_ENV: "test", PORT: String(port), JWT_SECRET: "test-only-secret-test-only-secret-test-only",
    MYSQL_HOST: e.TEST_MYSQL_HOST || "127.0.0.1", MYSQL_PORT: e.TEST_MYSQL_PORT || "3306", MYSQL_USER: e.TEST_MYSQL_USER || "ocda",
    MYSQL_PASSWORD: e.TEST_MYSQL_PASSWORD || "test", MYSQL_DATABASE: database,
    TEST_OUTBOX: path.join(dir, "outbox"), AUDIT_HEAD_FILE: path.join(dir, "head.json"), ...extra,
  };
  const db = await mysql.createConnection({ host: env.MYSQL_HOST, port: env.MYSQL_PORT, user: env.MYSQL_USER, password: env.MYSQL_PASSWORD, database, multipleStatements: true });
  const [tables] = await db.query("SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()");
  for (const { t } of tables) await db.query(`DROP TABLE \`${t}\``);
  await db.query(fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8"));
  fs.writeFileSync(env.TEST_OUTBOX, "");

  const log = [];
  const child = spawn(process.execPath, ["server.js"], { cwd: ROOT, env });
  child.stdout.on("data", (d) => log.push(String(d))); child.stderr.on("data", (d) => log.push(String(d)));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    try { if ((await fetch(base + "/admin/faq")).status === 200) break; } catch { /* not up yet */ }
    if (i > 80 || child.exitCode !== null) throw new Error("The app didn't start:\n" + log.join(""));
    await new Promise((r) => setTimeout(r, 150));
  }

  const hash = (p) => bcrypt.hashSync(p, 4);
  const addAdmin = async (email, role, password, more = {}) =>
    (await db.query("INSERT INTO admins SET ?", { fullname: email.split("@")[0], email, role, password: hash(password), active: 1, created_at: new Date(), ...more }))[0].insertId;
  const addMember = async (phone, password, more = {}) =>
    (await db.query("INSERT INTO members SET ?", { PhoneNumber: phone, Password: hash(password), Surname: "Test", othernames: "Member", Sex: "M", Quarters: "Q1", Ward: "W1", State: "Ondo", Town: "Oyin", DOB: "1980-05-17", ...more }))[0].insertId;
  const outbox = () => fs.readFileSync(env.TEST_OUTBOX, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const lastCode = async (to) => {
    for (let i = 0; i < 40; i++) { const m = outbox().filter((x) => x.to === to && x.code).pop(); if (m) return m.code; await new Promise((r) => setTimeout(r, 50)); }
    return null;
  };

  /** A browser: keeps cookies, sends one fixed address. */
  function browser(ip = `10.${crypto.randomInt(250)}.${crypto.randomInt(250)}.${crypto.randomInt(1, 250)}`) {
    const jar = {};
    const call = async (method, url, body, headers = {}) => {
      const res = await fetch(base + url, {
        method, redirect: "manual",
        headers: { "X-Forwarded-For": ip, Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; "), ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
      });
      for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(";")[0].split("="); if (v) jar[k] = v; else delete jar[k]; }
      const text = await res.text();
      let json = null; try { json = JSON.parse(text); } catch { /* a page */ }
      return { status: res.status, json, text, headers: res.headers };
    };
    return { jar, call, get: (u, h) => call("GET", u, undefined, h), post: (u, b = {}, h) => call("POST", u, b, h), put: (u, b, h) => call("PUT", u, b, h), del: (u, b) => call("DELETE", u, b), patch: (u) => call("PATCH", u, {}) };
  }

  const cli = (...args) => { const r = spawnSync(process.execPath, ["scripts/security.js", ...args], { cwd: ROOT, env, encoding: "utf8" }); return { out: r.stdout + r.stderr, code: r.status }; };
  const stop = async () => { child.kill(); await db.end(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { base, db, env, log, browser, addAdmin, addMember, outbox, lastCode, cli, stop };
}

// ---- an authenticator app
function unbase32(s) {
  let bits = ""; for (const c of s) bits += "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0");
  return Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
}
function totp(key, shift = 0) {
  const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30e3) + shift));
  const h = crypto.createHmac("sha1", unbase32(key)).update(c).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0");
}
/** Sign in for the first time and set up the app. Uses the previous 30-second code, so the current one is still free. */
async function enrol(app, email, password, b = app.browser()) {
  const l = await b.post("/admin/login", { email, password });
  if (l.status !== 200) throw new Error("sign-in: " + l.text);
  await b.post("/admin/mfa/email");
  await b.post("/admin/mfa/email/confirm", { code: await app.lastCode(email) });
  const { json } = await b.post("/admin/mfa/app/start");
  const r = await b.post("/admin/mfa/app/confirm", { code: totp(json.key, -1) });
  if (r.status !== 200) throw new Error("set-up: " + r.text);
  return { b, key: json.key, codes: r.json.recoveryCodes };
}
module.exports = { boot, totp, enrol };
