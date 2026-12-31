// Attacks on administrators and members, run against the real app. See test/helper.js.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { boot, totp, enrol } = require("./helper");
const { RULES, PUBLIC } = require("../lib/accessRules");

let app, root, manager, viewer, ids = {};
const PW = "Correct-Horse-77", MPW = "Yam-Porridge-41";
before(async () => {
  app = await boot();
  ids.root = await app.addAdmin("root@x.org", "superadmin", PW);
  ids.manager = await app.addAdmin("manager@x.org", "admin", PW);
  ids.viewer = await app.addAdmin("viewer@x.org", "VIEWADMIN", PW);
  [root, manager, viewer] = await Promise.all(["root", "manager", "viewer"].map((n) => enrol(app, `${n}@x.org`, PW)));
});
after(() => app && app.stop());
const eq = (r, status) => assert.equal(r.status, status, r.text.slice(0, 200));
const signIn = async (phone, password = MPW, b = app.browser()) => { eq(await b.post("/login", { identifier: phone, password }), 200); return b; };

test("every admin route is refused without a finished sign-in, and has a rule", async () => {
  const anon = app.browser(), half = app.browser();
  await app.addAdmin("half@x.org", "superadmin", PW);
  eq(await half.post("/admin/login", { email: "half@x.org", password: PW }), 200);
  assert.ok(!app.log.join("").includes("No access rule"), app.log.join(""));
  for (const [key, rule] of Object.entries(RULES)) {
    const [m, p] = key.split(" "), url = "/admin" + p.replace(/:\w+/g, "1");
    if (rule === PUBLIC) continue;
    const body = m === "GET" ? undefined : {};
    eq(await anon.call(m, url, body), 401);
    const r = await half.call(m, url, body); eq(r, 403); assert.equal(r.json.code, "MFA_REQUIRED");
    if (!rule.includes("VIEWADMIN")) eq(await viewer.b.call(m, url, body), 403);
    if (!rule.includes("admin")) eq(await manager.b.call(m, url, body), 403);
  }
});

test("old tokens and a changed role in the browser give nothing", async () => {
  const b = app.browser();
  eq(await b.get("/admin/members", { Authorization: "Bearer eyJhbGciOiJub25lIn0.eyJyb2xlIjoic3VwZXJhZG1pbiJ9." }), 401);
  b.jar["ocda.admin"] = "A".repeat(43); eq(await b.get("/admin/list"), 401);
});

test("admin pages open only for the right, finished sign-in", async () => {
  const anon = app.browser();
  for (const p of ["/admin-dashboard.html", "/ADMIN-dashboard.html", "/admin-dashboard", "/admin-dashboard.html/", "/%61dmin-dashboard.html", "//admin-dashboard.html", "/x/../admin-dashboard.html", "/viewadmin-dashboard.html"]) {
    const r = await anon.get(p); assert.ok(r.status !== 200 || !r.text.includes("tab-button"), p);
  }
  assert.equal((await viewer.b.get("/admin-dashboard.html")).headers.get("location"), "/viewadmin-dashboard.html");
  eq(await root.b.get("/admin-dashboard.html"), 200);
});

test("nobody can sign up as an administrator or reset one with an email alone", async () => {
  const b = app.browser();
  eq(await b.post("/admin/create", { fullname: "x", email: "evil@x.org", password: "Evil-Evil-999", role: "superadmin" }), 401);
  assert.notEqual((await b.post("/admin/reset-adminpassword", { email: "root@x.org", newPassword: "Evil-Evil-999" })).status, 200);
  eq(await b.post("/admin/reset-password", { email: "root@x.org", newPassword: "Evil-Evil-999" }), 400);
  eq(await b.post("/admin/reset-password", { email: "root@x.org", code: "00000000", newPassword: "Evil-Evil-999" }), 400);
  eq(await app.browser().post("/admin/login", { email: "root@x.org", password: PW }), 200);
});

test("sign-in answers don't tell which accounts exist", async () => {
  await app.addMember("08011110001", MPW);
  const say = async (url, body) => { const r = await app.browser().post(url, body); return `${r.status} ${r.text}`; };
  assert.equal(await say("/admin/login", { email: "viewer@x.org", password: "nope" }), await say("/admin/login", { email: "nobody@x.org", password: "nope" }));
  assert.equal(await say("/login", { identifier: "08011110001", password: "nope" }), await say("/login", { identifier: "08099999999", password: "nope" }));
  assert.equal(await say("/admin/forgot-password", { email: "viewer@x.org" }), await say("/admin/forgot-password", { email: "nobody@x.org" }));
  assert.equal(await say("/api/forgot-password", { phoneNumber: "08011110001" }), await say("/api/forgot-password", { phoneNumber: "08099999999" }));
  assert.equal(await say("/api/reset-password", { phoneNumber: "08011110001", code: "1", newPassword: "Good-Long-55" }), await say("/api/reset-password", { phoneNumber: "08099999999", code: "1", newPassword: "Good-Long-55" }));
  const time = async (email) => { const t = performance.now(); for (let i = 0; i < 4; i++) await app.browser().post("/admin/login", { email, password: "nope" }); return performance.now() - t; };
  await app.db.query("UPDATE admins SET password = ? WHERE email = 'half@x.org'", [require("bcryptjs").hashSync(PW, 10)]);
  const [real, none] = [await time("half@x.org"), await time("nobody2@x.org")];
  assert.ok(real / none < 2 && none / real < 2, `known ${real}ms, unknown ${none}ms`);
});

test("numbers, lists and objects can't stand in for text", async () => {
  await app.addMember("08011110002", MPW);
  for (const v of [0, true, ["08011110002"], { $ne: "" }, null]) {
    for (const p of [0, true, [MPW], {}, null, ""]) {
      const a = await app.browser().post("/login", { identifier: v, password: p }); assert.ok([400, 401].includes(a.status), a.text);
      const c = await app.browser().post("/admin/login", { email: v, password: p }); assert.ok([400, 401].includes(c.status), c.text);
    }
  }
  eq(await app.browser().post("/login", { identifier: 0, password: MPW }), 401);
  const sqli = await app.browser().post("/login", { identifier: "' OR 1=1 -- ", password: "' OR '1'='1" }); eq(sqli, 401);
});

test("guessing: five tries per address, thirty in all, however the number is written", async () => {
  await app.addMember("08011110003", MPW);
  const b = app.browser(), forms = ["08011110003", "+2348011110003", "2348011110003", " 0801 111 0003 ", "08011110003"];
  const r = await Promise.all(forms.map((identifier) => b.post("/login", { identifier, password: "nope" })));
  assert.ok(r.every((x) => x.status === 401));
  eq(await b.post("/login", { identifier: "08011110003", password: MPW }), 429);
  await signIn("08011110003"); // the owner, elsewhere, is not affected
  const many = await Promise.all(Array.from({ length: 40 }, () => app.browser().post("/login", { identifier: "08011110003", password: "nope" })));
  assert.ok(many.filter((x) => x.status === 401).length <= 30); assert.ok(many.some((x) => x.status === 429));
  const a = app.browser(); let last;
  for (let i = 0; i < 6; i++) last = await a.post("/admin/login", { email: "manager@x.org", password: "nope" });
  eq(last, 429);
});

test("one address can't try one password on many members", async () => {
  const b = app.browser(); let refused = 0;
  for (let i = 0; i < 35; i++) if ((await b.post("/login", { identifier: String(7000 + i), password: "Welcome-2-You" })).status === 429) refused++;
  assert.equal(refused, 5);
});

test("member reset needs the code sent to them; it works once and ends other sign-ins", async () => {
  await app.addMember("08011110004", MPW, { email: "m4@x.org" });
  const owner = await signIn("08011110004"), thief = app.browser(), next = "Fried-Plantain-9";
  eq(await thief.post("/api/reset-password", { phoneNumber: "08011110004", newPassword: next }), 400);
  eq(await thief.post("/api/forgot-password", { phoneNumber: "+2348011110004" }), 200);
  const code = await app.lastCode("m4@x.org"); assert.match(code, /^\d{8}$/);
  for (let i = 0; i < 5; i++) eq(await thief.post("/api/reset-password", { phoneNumber: "08011110004", code: "12345678", newPassword: next }), 400);
  eq(await thief.post("/api/reset-password", { phoneNumber: "08011110004", code, newPassword: next }), 429);
  const b = app.browser();
  await app.addMember("08011110005", MPW); // a code belongs to one member only
  eq(await b.post("/api/reset-password", { phoneNumber: "08011110005", code, newPassword: next }), 400);
  eq(await b.post("/api/reset-password", { phoneNumber: "08011110004", code, newPassword: next }), 200);
  eq(await b.post("/api/reset-password", { phoneNumber: "08011110004", code, newPassword: "Another-One-12" }), 400);
  eq(await owner.get("/api/me"), 401);
  eq(await app.browser().post("/login", { identifier: "08011110004", password: MPW }), 401);
  await signIn("08011110004", next);
});

test("a member sees only their own records, also after numbers change hands", async () => {
  const a = await app.addMember("08011110006", MPW); await app.addMember("08011110007", MPW);
  await app.db.query("INSERT INTO memberledger (phoneno, transdate, amount, remark) VALUES ('08011110006','2025-01-01',111,'A'),('08011110007','2025-01-01',777,'B')");
  const b = await signIn("08011110006");
  for (const u of ["/api/me?phone=08011110007", "/api/me/receipts?phone=08011110007&phoneno=08011110007"]) { const r = await b.get(u); eq(r, 200); assert.ok(!r.text.includes("08011110007") && !r.text.includes("777"), r.text); }
  await b.put("/api/me", { town: "Akoko", PhoneNumber: "08011110007", phoneNumber: "08011110007", Password: "x", Id: 1, id: 1 });
  const [[row]] = await app.db.query("SELECT PhoneNumber, Town FROM members WHERE Id = ?", [a]); assert.deepEqual([row.PhoneNumber, row.Town], ["08011110006", "Akoko"]);
  await app.db.query("UPDATE members SET PhoneNumber = '08011110016' WHERE Id = ?", [a]);
  await app.addMember("08011110006", MPW, { Surname: "Newcomer" });
  assert.ok(!(await b.get("/api/me")).text.includes("Newcomer"));
  await app.db.query("DELETE FROM members WHERE Id = ?", [a]); eq(await b.get("/api/me"), 401);
  for (const u of ["/api/me", "/api/me/receipts"]) eq(await app.browser().get(u), 401);
});

test("a sign-in planted beforehand is not the one the member gets", async () => {
  await app.addMember("08011110008", MPW);
  const b = await signIn("08011110008"), old = b.jar["ocda.sid"];
  await signIn("08011110008", MPW, b); assert.notEqual(b.jar["ocda.sid"], old);
  const t = app.browser(); t.jar["ocda.sid"] = old; eq(await t.get("/api/me"), 401);
  const copy = app.browser(); copy.jar["ocda.sid"] = b.jar["ocda.sid"]; eq(await copy.get("/api/me"), 200);
  await b.post("/logout"); eq(await copy.get("/api/me"), 401);
});

test("changing the email or password needs the current password", async () => {
  await app.addMember("08011110009", MPW, { email: "m9@x.org" });
  const b = await signIn("08011110009"), other = await signIn("08011110009");
  eq(await b.put("/api/me", { email: "thief@x.org" }), 403);
  eq(await b.put("/api/me", { email: "thief@x.org", currentPassword: "nope" }), 403);
  eq(await b.put("/api/me", { email: "new9@x.org", currentPassword: MPW }), 200);
  assert.ok(app.outbox().some((m) => m.to === "m9@x.org" && /email/i.test(m.subject || "")));
  eq(await b.post("/api/me/password", { currentPassword: "nope", newPassword: "Pounded-Yam-88" }), 403);
  eq(await b.post("/api/me/password", { currentPassword: MPW, newPassword: "Pounded-Yam-88" }), 200);
  eq(await b.get("/api/me"), 200); eq(await other.get("/api/me"), 401);
});

test("guessable passwords are refused, and old ones no longer open an account", async () => {
  const form = { surname: "Adeyemi", otherNames: "Tola", sex: "M", dob: "1990-02-03", quarters: "Q1", ward: "W1", town: "Oyin", state: "Ondo", phoneNumber: "08022220001" };
  for (const password of ["short1", "password123", "08022220001", "adeyemi1", "Adeyemi1990", "03021990", "12345678", "99999999"]) {
    const r = await app.browser().post("/signup", { ...form, password }); eq(r, 400); assert.equal(r.json.field, "password", password);
  }
  eq(await app.browser().post("/signup", { ...form, password: "Egusi-Soup-31" }), 201);
  eq(await app.browser().post("/signup", { ...form, phoneNumber: "+2348022220001", password: "Egusi-Soup-31" }), 400);
  await app.addMember("08022220002", "x"); await app.db.query("UPDATE members SET Password = '123456' WHERE PhoneNumber = '08022220002'");
  const r = await app.browser().post("/login", { identifier: "08022220002", password: "123456" }); eq(r, 403); assert.equal(r.json.code, "RESET_REQUIRED");
});

test("sign-up can't plant scripts or claim a removed member's payments", async () => {
  const form = { surname: "Bello", otherNames: "Ade", sex: "M", dob: "1990-02-03", quarters: "Q1", ward: "W1", town: "Oyin", state: "Ondo", password: "Egusi-Soup-31" };
  eq(await app.browser().post("/signup", { ...form, phoneNumber: "08022220003", surname: "<img src=x onerror=alert(1)>" }), 400);
  await app.db.query("INSERT INTO memberledger (phoneno, transdate, amount) VALUES ('08022220004','2024-01-01',5000)");
  eq(await app.browser().post("/signup", { ...form, phoneNumber: "2348022220004" }), 400);
});

test("another website can't act with a visitor's cookies", async () => {
  await app.addMember("08011110010", MPW); const b = await signIn("08011110010");
  for (const h of [{ Origin: "https://evil.example" }, { Origin: "null" }, { "Sec-Fetch-Site": "cross-site" }]) {
    eq(await b.put("/api/me", { town: "Evil" }, h), 403); eq(await root.b.post("/admin/faq", { question: "q", answer: "a" }, h), 403);
  }
  eq(await b.put("/api/me", { town: "Fine" }, { Origin: app.base }), 200);
  assert.equal((await b.get("/api/me", { Origin: "https://evil.example" })).headers.get("access-control-allow-origin"), null);
});

test("pages carry the script policy and no page breaks it", async () => {
  const fs = require("fs"), path = require("path"), dir = path.join(__dirname, "..", "public");
  const r = await app.browser().get("/index.html"), csp = r.headers.get("content-security-policy");
  assert.match(csp, /script-src 'self';/); assert.match(csp, /frame-ancestors 'none'/); assert.equal(r.headers.get("x-powered-by"), null);
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".html"))) {
    const s = fs.readFileSync(path.join(dir, f), "utf8");
    assert.ok(!/<script(?![^>]*\bsrc="\/)/i.test(s), `${f}: script not from this site`); assert.ok(!/<[^>]+\son[a-z]+=/i.test(s), `${f}: inline handler`);
  }
  for (const p of ["/.env", "/server.js", "/lib/config.js", "/..%2f.env", "/package.json", "/logs/audit-head.json"]) assert.notEqual((await app.browser().get(p)).status, 200, p);
});

test("two-step sign-in: can't be skipped, replayed, guessed or set up by a thief", async () => {
  await app.addAdmin("two@x.org", "admin", PW);
  const thief = app.browser(); eq(await thief.post("/admin/login", { email: "two@x.org", password: PW }), 200);
  eq(await thief.post("/admin/mfa/app/start"), 403); eq(await thief.post("/admin/mfa/app/confirm", { code: "123456" }), 403);
  eq(await thief.get("/admin/members"), 403); eq(await thief.post("/admin/session/unlock", { password: PW }), 403);
  eq(await thief.post("/admin/change-password", { password: PW, newPassword: "Evil-Evil-999" }), 403);
  const me = await enrol(app, "two@x.org", PW), before = me.b.jar["ocda.admin"];
  const again = app.browser(); await again.post("/admin/login", { email: "two@x.org", password: PW });
  eq(await again.post("/admin/mfa/email"), 400); eq(await again.post("/admin/mfa/app/start"), 403); // no second app once there is one
  eq(await again.post("/admin/mfa/verify", { code: totp(me.key, -1) }), 422); // used already
  const code = totp(me.key), other = app.browser(); await other.post("/admin/login", { email: "two@x.org", password: PW });
  const both = await Promise.all([again.post("/admin/mfa/verify", { code }), other.post("/admin/mfa/verify", { code })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 422]);
  const c = app.browser(); await c.post("/admin/login", { email: "two@x.org", password: PW });
  eq(await c.post("/admin/mfa/recovery", { code: me.codes[0].toLowerCase() }), 200); eq(await c.get("/admin/members"), 200);
  const d = app.browser(); await d.post("/admin/login", { email: "two@x.org", password: PW });
  eq(await d.post("/admin/mfa/recovery", { code: me.codes[0] }), 422);
  const g = await Promise.all(Array.from({ length: 12 }, () => d.post("/admin/mfa/verify", { code: "000000" })));
  assert.ok(g.filter((r) => r.status === 422).length <= 5); eq(await d.post("/admin/mfa/recovery", { code: me.codes[1] }), 429);
  const x = app.browser(); x.jar["ocda.admin"] = before; eq(await x.get("/admin/members"), 200);
  await x.post("/admin/logout"); eq(await me.b.get("/admin/members"), 401);
});

test("role change, deactivation, deletion and password change end access at once", async () => {
  const id = await app.addAdmin("temp@x.org", "admin", PW), t = await enrol(app, "temp@x.org", PW);
  eq(await t.b.get("/admin/members"), 200);
  eq(await root.b.put(`/admin/update/${id}`, { fullname: "temp", email: "temp@x.org", role: "VIEWADMIN" }), 200); eq(await t.b.get("/admin/members"), 403);
  eq(await root.b.patch(`/admin/deactivate/${id}`), 200); eq(await t.b.get("/admin/incomeclass"), 401);
  eq(await app.browser().post("/admin/login", { email: "temp@x.org", password: PW }), 403);
  eq(await root.b.patch(`/admin/activate/${id}`), 200); eq(await t.b.get("/admin/incomeclass"), 401);
  eq(await root.b.post(`/admin/reset-2fa/${id}`), 200);
  await app.db.query("UPDATE security_codes SET sent_at = 0"); // skip the one-minute wait between codes
  const again = await enrol(app, "temp@x.org", PW);
  eq(await again.b.post("/admin/change-password", { password: "nope", newPassword: "Brand-New-Pass-5" }), 422);
  eq(await again.b.post("/admin/change-password", { password: PW, newPassword: "short" }), 400);
  eq(await again.b.post("/admin/change-password", { password: PW, newPassword: "Brand-New-Pass-5" }), 200); eq(await again.b.get("/admin/incomeclass"), 401);
  eq(await root.b.del(`/admin/delete/${id}`), 200);
  for (const [m, u] of [["DELETE", `/admin/delete/${ids.root}`], ["PATCH", `/admin/deactivate/${ids.root}`], ["POST", `/admin/reset-2fa/${ids.root}`]]) eq(await root.b.call(m, u, {}), 400);
});

test("forgotten administrator password: code by email, and the second step still applies", async () => {
  await app.addAdmin("forgot@x.org", "admin", PW); const f = await enrol(app, "forgot@x.org", PW), b = app.browser();
  const seen = app.outbox().length; eq(await b.post("/admin/forgot-password", { email: "forgot@x.org" }), 200);
  let m; for (let i = 0; i < 40 && !m; i++) { m = app.outbox().slice(seen).find((x) => x.to === "forgot@x.org" && x.code); await new Promise((r) => setTimeout(r, 50)); }
  eq(await b.post("/admin/reset-password", { email: "forgot@x.org", code: m.code, newPassword: "Fresh-Start-2030" }), 200);
  eq(await f.b.get("/admin/members"), 401);
  eq(await b.post("/admin/login", { email: "forgot@x.org", password: "Fresh-Start-2030" }), 200); eq(await b.get("/admin/members"), 403);
  eq(await b.post("/admin/mfa/app/start"), 403);
});

test("a locked or idle session answers nothing until the password is given", async () => {
  await app.addAdmin("lock@x.org", "admin", PW); const { b } = await enrol(app, "lock@x.org", PW);
  eq(await b.post("/admin/session/lock"), 200); eq(await b.get("/admin/members"), 423); eq(await b.post("/admin/faq", { question: "q", answer: "a" }), 423);
  eq(await b.post("/admin/session/unlock", { password: "nope" }), 422); eq(await b.get("/admin/members"), 423);
  eq(await b.post("/admin/session/unlock", { password: PW }), 200); eq(await b.get("/admin/members"), 200);
  const id = (await app.db.query("SELECT Id FROM admins WHERE email = 'lock@x.org'"))[0][0].Id;
  await app.db.query("UPDATE admin_sessions SET last_seen = last_seen - 3600000 WHERE admin_id = ?", [id]); eq(await b.get("/admin/members"), 423);
  let r; for (let i = 0; i < 7; i++) r = await b.post("/admin/session/unlock", { password: "nope" });
  assert.ok([401, 429].includes(r.status)); assert.notEqual((await b.get("/admin/members")).status, 200);
});

test("text stored by a member can't become SQL in reports", async () => {
  await app.db.query("INSERT INTO members SET ?", { PhoneNumber: "x') OR 1=1 -- ", Surname: "Inj", othernames: "x", Quarters: "QX", Ward: "WX", Password: "x" });
  await app.db.query("INSERT INTO memberledger (phoneno, transdate, amount) VALUES (\"x') OR 1=1 -- \", '2025-02-02', 3)");
  for (const u of ["type=ward&param=WX", "type=ward&param=WX&mode=detail", "type=quarter&param=QX", "type=quarter&param=QX&mode=detail"]) {
    const r = await root.b.get("/admin/enquiry?" + u); eq(r, 200); assert.equal(Number(r.json.summary[0].total), 3, r.text);
  }
  const bad = await root.b.get("/admin/enquiry?type=ward&param=" + encodeURIComponent("' OR 1=1 -- ")); assert.ok(!bad.json?.summary?.[0]?.total, bad.text);
  for (const t of ["constructor", "__proto__", "admins"]) eq(await root.b.get("/admin/static/" + t), 400);
});

test("the audit trail records changes and shows tampering", async () => {
  eq(await manager.b.post("/admin/createmember", { PhoneNumber: "08033330001", Surname: "Audit", othernames: "Me", Password: "Secret-Yam-12", Quarters: "Q1", Ward: "W1", State: "Ondo", Town: "Oyin", Sex: "M", DOB: "1980-01-01" }), 201);
  await new Promise((r) => setTimeout(r, 200));
  const list = (await root.b.get("/admin/audit?search=createmember")).json;
  assert.ok(list.rows.some((r) => r.actor === "manager@x.org" && /Audit/.test(r.detail || ""))); assert.ok(!JSON.stringify(list).includes("Secret-Yam-12"));
  assert.equal((await root.b.get("/admin/audit/verify")).json.ok, true);
  await assert.rejects(app.db.query("UPDATE admin_audit_log SET actor = 'x'")); await assert.rejects(app.db.query("DELETE FROM admin_audit_log"));
  const [[m]] = await app.db.query("SELECT MAX(id) AS n FROM admin_audit_log");
  await app.db.query("DROP TRIGGER admin_audit_no_delete"); await app.db.query("DELETE FROM admin_audit_log WHERE id = ?", [m.n]);
  assert.match((await root.b.get("/admin/audit/verify")).json.problem, /removed/);
  await app.db.query("DROP TRIGGER admin_audit_no_update"); await app.db.query("UPDATE admin_audit_log SET actor = 'x' WHERE id = 3");
  assert.match((await root.b.get("/admin/audit/verify")).json.problem, /Entry 3 has been changed/); assert.equal(app.cli("verify-audit").code, 1);
  await app.db.query("RENAME TABLE admin_audit_log TO away");
  const r = await manager.b.post("/admin/faq", { question: "unrecorded", answer: "a" }); await app.db.query("RENAME TABLE away TO admin_audit_log");
  eq(r, 503); assert.equal((await app.db.query("SELECT 1 FROM notices WHERE title = 'unrecorded'"))[0].length, 0);
});

test("server commands", async () => {
  assert.match(app.cli("create-admin", "cli@x.org", "Cli Person").out, /Created .* Password: \S+/);
  const code = /: (\d{8})/.exec(app.cli("setup-code", "cli@x.org").out)[1];
  await app.db.query("UPDATE admins SET password = ? WHERE email = 'cli@x.org'", ["Plain-Text-Pw-1"]);
  assert.match(app.cli("hash-passwords").out, /admins: 1 plain/);
  const b = app.browser(); eq(await b.post("/admin/login", { email: "cli@x.org", password: "Plain-Text-Pw-1" }), 200);
  eq(await b.post("/admin/mfa/email/confirm", { code }), 200); eq(await b.post("/admin/mfa/app/start"), 200);
  assert.ok(!app.log.join("").match(/Secret-Yam|Correct-Horse|\$2[aby]\$/), "no password in the server log");
});
