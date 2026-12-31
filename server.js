const path = require("path");
const express = require("express");
const session = require("express-session");

const config = require("./lib/config");
const pool = require("./db");
const { request } = require("./db-wrapper");
const { hashPassword, verifyPassword, isGuessable, problemWith, MEMBER_MIN } = require("./lib/passwords");
const { text, PHONE_RE, normalisePhone, phoneVariants, isEmail, isDate, isPlain } = require("./lib/input");
const { rateLimit, failures } = require("./lib/rateLimit");
const memberSessions = require("./lib/memberSessions");
const codes = require("./lib/codes");
const mailer = require("./lib/mailer");
const schema = require("./lib/schema");
const security = require("./lib/security");
const adminAuth = require("./routes/adminAuth");
const adminRoutes = require("./routes/admin");

const app = express();
const PUBLIC_DIR = path.join(__dirname, "public");
const HOUR = 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Platform middleware
// ---------------------------------------------------------------------------
app.set("trust proxy", config.TRUST_PROXY); // needed for secure cookies and real client IPs
app.disable("x-powered-by");
app.use(security.headers);
app.use(security.sameSiteOnly);

app.use(
  session({
    name: "ocda.sid",
    secret: config.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: "auto", // secure over HTTPS, still works on http://localhost
      maxAge: 1000 * 60 * 60 * 8, // 8 hours of inactivity
    },
  }),
);

// JSON only: a form on another website can't send it
app.use(express.json({ limit: "1mb" }));

// The security tables are made on first start; until then nothing that needs them runs.
app.use(["/admin", "/api", "/login", "/signup"], (req, res, next) => {
  schema.ready().then(() => next(), (e) => {
    console.error("⛔ Security tables are missing. Run sql/security_tables.sql as a user who may create tables:", e.message);
    res.status(503).json({ message: "The service isn't available right now. Try again shortly." });
  });
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const emptyToNull = (v) => text(v) || null;
const requireMember = memberSessions.required;

function ageFrom(dob) {
  if (!dob) return null;
  const d = new Date(dob);
  if (isNaN(d)) return null;
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age--;
  return age;
}

const signupLimiter = rateLimit({ max: 10, windowMs: HOUR });
const loginLimiter = rateLimit({ max: 30, failuresOnly: true });
const codeLimiter = rateLimit({ max: 20, windowMs: HOUR });
const loginTries = failures(); // 5 wrong passwords per account and address; 30 an hour in all
const resetTries = failures({ perAddress: 5, total: 60 });

const describe = (m) => ({ phone: m.PhoneNumber, surname: m.Surname, names: m.othernames, dob: m.DOB, email: m.email });

/** The member with this phone number, however it was written down. An exact match wins. */
async function memberByPhone(phone) {
  const exact = normalisePhone(phone);
  const v = phoneVariants(exact);
  const [rows] = await pool.execute(
    `SELECT Id, PhoneNumber, Password, Surname, othernames, DOB, email FROM members WHERE PhoneNumber IN (${v.map(() => "?").join(",")})`, v);
  return rows.find((r) => r.PhoneNumber === exact) || (rows.length === 1 ? rows[0] : null);
}

async function setMemberPassword(member, password) {
  await pool.execute("UPDATE members SET Password = ? WHERE Id = ?", [await hashPassword(password), member.Id]);
  await memberSessions.passwordChanged(member.Id);
  loginTries.clear(String(member.Id));
  mailer.notify(member.email, "Your OCDA password was changed",
    "The password on your OCDA member account was just changed and other devices were signed out.\n\nIf this wasn't you, contact the OCDA secretariat at once.");
}

// ---------------------------------------------------------------------------
// Admin API and pages
// ---------------------------------------------------------------------------
app.use(security.pageGate);
app.use("/admin", adminAuth.router);
app.use("/admin", adminRoutes);

// ---------------------------------------------------------------------------
// Member: sign up / sign in / sign out / reset
// ---------------------------------------------------------------------------
app.post("/signup", signupLimiter, async (req, res) => {
  try {
    const b = req.body || {};
    const bad = (field, message) => res.status(400).json({ field, message });
    const phone = normalisePhone(b.phoneNumber);
    for (const field of ["surname", "otherNames", "sex", "dob", "quarters", "ward", "town", "state"]) {
      if (!text(b[field])) return bad(field, "This field is required.");
    }
    for (const field of ["surname", "otherNames", "sex", "quarters", "ward", "town", "state", "title", "honTitle", "qualifications", "profession"]) {
      if (!isPlain(text(b[field]))) return bad(field, "Use up to 100 characters, without < or >.");
    }
    if (!isDate(text(b.dob))) return bad("dob", "Enter your date of birth.");
    if (text(b.exitDate) && !isDate(text(b.exitDate))) return bad("exitDate", "Enter a valid date, or leave this blank.");
    if (text(b.email) && !isEmail(text(b.email))) return bad("email", "Enter a valid email address, or leave this blank.");
    if (!PHONE_RE.test(phone)) return bad("phoneNumber", "Enter a Nigerian mobile number, e.g. 08012345678.");
    if (text(b.phoneNo2) && !PHONE_RE.test(normalisePhone(b.phoneNo2))) return bad("phoneNo2", "Enter a Nigerian mobile number, or leave this blank.");
    const weak = problemWith(b.password, { min: MEMBER_MIN, who: { phone, surname: text(b.surname), names: text(b.otherNames), dob: text(b.dob), email: text(b.email) } });
    if (weak) return bad("password", weak);

    const v = phoneVariants(phone);
    const [exists] = await pool.execute("SELECT Id FROM members WHERE PhoneNumber IN (?, ?, ?) LIMIT 1", v);
    if (exists.length) return bad("phoneNumber", "This phone number is already registered. Sign in instead.");
    // Payments kept from a removed member must not open to whoever signs up with the number
    const [records] = await pool.execute("SELECT 1 FROM memberledger WHERE phoneno IN (?, ?, ?) LIMIT 1", v);
    if (records.length) return bad("phoneNumber", "The association already holds records for this number. Contact the secretariat to open your account.");

    await request(`
      INSERT INTO members
        (othernames, Surname, email, Sex, DOB, Quarters, Ward, Town, State, PhoneNumber, Password, CreatedAt,
         phoneno2, Title, HonTitle, Qualifications, Profession, exitdate)
      VALUES
        (@othernames, @Surname, @email, @Sex, @DOB, @Quarters, @Ward, @Town, @State, @PhoneNumber, @Password, @CreatedAt,
         @phoneno2, @Title, @HonTitle, @Qualifications, @Profession, @exitdate)
    `).inputs({
      othernames: text(b.otherNames),
      Surname: text(b.surname),
      email: emptyToNull(b.email),
      Sex: text(b.sex),
      DOB: text(b.dob),
      Quarters: text(b.quarters),
      Ward: text(b.ward),
      Town: text(b.town),
      State: text(b.state),
      PhoneNumber: phone,
      phoneno2: normalisePhone(b.phoneNo2) || null,
      Password: await hashPassword(b.password),
      Title: emptyToNull(b.title),
      HonTitle: emptyToNull(b.honTitle),
      Qualifications: emptyToNull(b.qualifications),
      Profession: emptyToNull(b.profession),
      exitdate: emptyToNull(b.exitDate),
      CreatedAt: new Date(),
    }).run();

    const created = await memberByPhone(phone);
    if (created) await memberSessions.start(req, created);
    res.status(201).json({ message: "Account created.", id: created?.Id });
  } catch (error) {
    console.error("Signup error:", error.message);
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(400).json({ field: "phoneNo2", message: "One of these phone numbers or the email is already used by another member." });
    }
    res.status(500).json({ message: "Registration failed. Try again later." });
  }
});

app.post("/login", loginLimiter, async (req, res) => {
  try {
    const identifier = text(req.body?.identifier);
    const password = req.body?.password;
    if (!identifier || typeof password !== "string" || !password) {
      return res.status(400).json({ message: "Enter your phone number (or member ID) and password." });
    }

    // Short numbers are member IDs; anything that looks like a phone number is a phone number.
    let user;
    if (/^\d{1,9}$/.test(identifier)) {
      [[user]] = await pool.execute("SELECT Id, PhoneNumber, Password, Surname, othernames, DOB, email FROM members WHERE Id = ?", [parseInt(identifier, 10)]);
    } else user = await memberByPhone(identifier);

    // Counted per account, so writing the number another way doesn't give more tries
    const who = user ? String(user.Id) : `?${identifier.toLowerCase().slice(0, 40)}`;
    if (!loginTries.take(who, req, res)) return;

    // One answer, and the same work, whether or not the account exists
    const { ok, needsUpgrade } = await verifyPassword(password, user && user.Password);
    if (!ok) return res.status(401).json({ message: "That phone number (or member ID) and password don't match." });
    loginTries.ok(who, req);

    // Members have no second step, so a password a stranger could guess opens nothing.
    if (!config.ALLOW_WEAK_MEMBER_PASSWORDS && isGuessable(password, describe(user))) {
      return res.status(403).json({ code: "RESET_REQUIRED", message: "This password is too easy to guess, so it no longer works. Choose “Forgot your password?” to set a new one." });
    }
    if (needsUpgrade) await pool.execute("UPDATE members SET Password = ? WHERE Id = ?", [await hashPassword(password), user.Id]);

    await memberSessions.start(req, user);
    res.json({ message: "Signed in.", id: user.Id });
  } catch (err) {
    console.error("Login error:", err.message);
    res.status(500).json({ message: "Sign in failed because of a server error. Try again shortly." });
  }
});

app.post("/logout", (req, res) => {
  if (!req.session) return res.json({ message: "Signed out." });
  req.session.destroy((err) => {
    if (err) {
      console.error("Logout failed:", err);
      return res.status(500).json({ message: "Sign out failed." });
    }
    res.clearCookie("ocda.sid");
    res.json({ message: "Signed out." });
  });
});

// Forgotten password, step 1: a one-time code goes to the phone and e-mail already on record.
app.post("/api/forgot-password", codeLimiter, async (req, res) => {
  const phone = normalisePhone(req.body?.phoneNumber);
  if (!PHONE_RE.test(phone)) return res.status(400).json({ field: "phoneNumber", message: "Enter a Nigerian mobile number, e.g. 08012345678." });
  // The same answer, before anything is sent, whether or not the member exists
  res.json({ message: `If that number belongs to a member, a code is on its way to the contact details we hold. It works for ${codes.MINUTES} minutes. Nothing received? Contact the secretariat to reset your password.` });
  try {
    const m = await memberByPhone(phone);
    if (!m) return;
    const byEmail = m.email && mailer.canEmail(), bySms = mailer.canSms() && PHONE_RE.test(normalisePhone(m.PhoneNumber));
    if (!byEmail && !bySms) return console.warn(`Reset code for member ${m.Id} not sent: no e-mail on record, or no message service set up.`);
    const code = await codes.issue("member-reset", m.Id);
    if (!code) return;
    const sent = await Promise.allSettled([
      byEmail && mailer.emailCode(m.email, code, "set a new member password", codes.MINUTES),
      bySms && mailer.smsCode(normalisePhone(m.PhoneNumber), code, codes.MINUTES),
    ].filter(Boolean));
    sent.filter((r) => r.status === "rejected").forEach((r) => console.error("⛔ Reset code not sent:", r.reason.message));
    if (sent.every((r) => r.status === "rejected")) await codes.drop("member-reset", m.Id);
  } catch (e) { console.error("⛔ Reset code not sent:", e.message); }
});

// Step 2: the code and the new password.
app.post("/api/reset-password", codeLimiter, async (req, res) => {
  const phone = normalisePhone(req.body?.phoneNumber), code = text(req.body?.code), next = req.body?.newPassword;
  if (!phone || !code) return res.status(400).json({ message: "Enter your phone number and the code we sent." });
  try {
    const m = await memberByPhone(phone);
    const plain = problemWith(next, { min: MEMBER_MIN, who: { phone } });
    if (plain) return res.status(400).json({ field: "newPassword", message: plain });
    if (!resetTries.take(m ? String(m.Id) : `?${phone.slice(0, 40)}`, req, res)) return;
    if (!m || !(await codes.use("member-reset", m.Id, code))) {
      return res.status(400).json({ field: "code", message: "That code is wrong, has expired or was already used. Ask for a new one." });
    }
    await setMemberPassword(m, next);
    resetTries.clear(String(m.Id));
    res.json({ message: "Password updated." });
  } catch (error) {
    console.error("Reset password error:", error.message);
    res.status(500).json({ message: "Password reset failed because of a server error." });
  }
});

/** The signed-in member typed their current password? Answers when not. */
async function confirmMember(req, res, field) {
  const who = String(req.member.id);
  if (!loginTries.take(who, req, res)) return null;
  const [[row]] = await pool.execute("SELECT Id, PhoneNumber, Password, Surname, othernames, DOB, email FROM members WHERE Id = ?", [req.member.id]);
  if (!row || !(await verifyPassword(req.body?.currentPassword, row.Password)).ok) {
    res.status(403).json({ field, code: "PASSWORD_REQUIRED", message: "Enter your current password correctly to make this change." });
    return null;
  }
  loginTries.ok(who, req);
  return row;
}

app.post("/api/me/password", requireMember, async (req, res) => {
  try {
    const row = await confirmMember(req, res, "currentPassword");
    if (!row) return;
    const problem = problemWith(req.body.newPassword, { min: MEMBER_MIN, who: describe(row) });
    if (problem) return res.status(400).json({ field: "newPassword", message: problem });
    await setMemberPassword(row, req.body.newPassword);
    await memberSessions.start(req, row); // this device stays signed in, every other one is out
    res.json({ message: "Password changed. Your other devices were signed out." });
  } catch (e) {
    console.error("Change password error:", e.message);
    res.status(500).json({ message: "Your password couldn't be changed." });
  }
});

// ---------------------------------------------------------------------------
// Member portal API — always scoped to the signed-in member
// ---------------------------------------------------------------------------
app.get("/api/me", requireMember, async (req, res) => {
  try {
    const result = await request(`
      SELECT m.Id, m.othernames, m.Surname, m.PhoneNumber, m.phoneno2, m.email, m.Sex, m.DOB,
             m.Town, m.State, s.statename AS StateName, m.Ward, m.Quarters, m.Title, m.HonTitle,
             m.Qualifications, m.Profession, m.exitdate, m.CreatedAt
      FROM members m
      LEFT JOIN state s ON s.statecode = m.State
      WHERE m.PhoneNumber = @phone
      LIMIT 1
    `)
      .inputs({ phone: req.member.phone })
      .run();

    const u = result.recordset[0];
    if (!u) {
      req.session.destroy(() => {});
      return res.status(401).json({ message: "Your account could not be found. Sign in again." });
    }

    res.json({
      id: u.Id,
      othernames: u.othernames,
      surname: u.Surname,
      phoneNumber: u.PhoneNumber,
      phoneNo2: u.phoneno2,
      email: u.email,
      sex: u.Sex,
      dob: u.DOB,
      age: ageFrom(u.DOB),
      town: u.Town,
      state: u.State,
      stateName: u.StateName || u.State,
      ward: u.Ward,
      quarters: u.Quarters,
      title: u.Title,
      honTitle: u.HonTitle,
      qualifications: u.Qualifications,
      profession: u.Profession,
      exitDate: u.exitdate,
      memberSince: u.CreatedAt,
    });
  } catch (err) {
    console.error("Profile error:", err);
    res.status(500).json({ message: "Your profile couldn't be loaded." });
  }
});

app.put("/api/me", requireMember, async (req, res) => {
  // Map request fields -> columns. The primary phone number is changed by an administrator only.
  const editable = {
    surname: { col: "Surname", required: true },
    othernames: { col: "othernames", required: true },
    sex: { col: "Sex", required: true },
    quarters: { col: "Quarters", required: true },
    ward: { col: "Ward", required: true },
    state: { col: "State", required: true },
    town: { col: "Town", required: true },
    phoneNo2: { col: "phoneno2" },
    email: { col: "email" },
    title: { col: "Title" },
    honTitle: { col: "HonTitle" },
    qualifications: { col: "Qualifications" },
    profession: { col: "Profession" },
    exitDate: { col: "exitdate" },
  };

  const sets = [];
  const inputs = { phone: req.member.phone };
  for (const [key, def] of Object.entries(editable)) {
    if (!(key in (req.body || {}))) continue;
    const value = emptyToNull(req.body[key]);
    if (value && !isPlain(value)) return res.status(400).json({ field: key, message: "Use up to 100 characters, without < or >." });
    if (key === "exitDate" && value && !isDate(value)) return res.status(400).json({ field: key, message: "Enter a valid date, or leave this blank." });
    if (def.required && !value) return res.status(400).json({ field: key, message: "This field can't be empty." });
    if (key === "phoneNo2" && value && !PHONE_RE.test(normalisePhone(value))) {
      return res.status(400).json({ field: key, message: "Enter a Nigerian mobile number, or leave this blank." });
    }
    if (key === "email" && value && !isEmail(value)) {
      return res.status(400).json({ field: key, message: "Enter a valid email address, or leave this blank." });
    }
    sets.push(`${def.col} = @${key}`);
    inputs[key] = key === "phoneNo2" && value ? normalisePhone(value) : value;
  }

  if (sets.length === 0) return res.status(400).json({ message: "There were no changes to save." });

  try {
    // Reset codes go to this address, so a session left open must not be enough to change it
    if ("email" in inputs) {
      const [[now]] = await pool.execute("SELECT email FROM members WHERE Id = ?", [req.member.id]);
      if ((now?.email || "") !== (inputs.email || "")) {
        if (!(await confirmMember(req, res, "email"))) return;
        mailer.notify(now?.email, "The email on your OCDA account was changed",
          "The email address on your OCDA member account was just changed.\n\nIf this wasn't you, contact the OCDA secretariat at once.");
      }
    }
    await request(`UPDATE members SET ${sets.join(", ")} WHERE PhoneNumber = @phone`).inputs(inputs).run();
    res.json({ message: "Profile saved." });
  } catch (err) {
    console.error("Profile update error:", err);
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(400).json({ message: "That second phone number or email is already used by another member." });
    }
    res.status(500).json({ message: "Your changes couldn't be saved." });
  }
});

app.get("/api/me/receipts", requireMember, async (req, res) => {
  try {
    const result = await request(`
      SELECT id, amount, remark,
             DATE_FORMAT(transdate, '%Y-%m-%d') AS transdate,
             DATE_FORMAT(paydate, '%Y-%m-%d') AS paydate
      FROM memberledger
      WHERE phoneno = @phone
      ORDER BY transdate DESC, id DESC
    `)
      .inputs({ phone: req.member.phone })
      .run();
    res.json(result.recordset);
  } catch (err) {
    console.error("Receipts error:", err);
    res.status(500).json({ message: "Your receipts couldn't be loaded." });
  }
});

// Community totals by ward or quarter. Returns totals only — never other members' payments.
app.get("/api/enquiry/:type/:value", requireMember, async (req, res) => {
  const { type, value } = req.params;
  const { from, to } = req.query;
  const column = { ward: "Ward", quarters: "Quarters" }[type];
  if (!column) return res.status(400).json({ message: "Choose ward or quarter." });

  let sql = `
    SELECT m.Ward AS ward, SUM(ml.amount) AS amount, COUNT(DISTINCT ml.phoneno) AS members
    FROM memberledger ml
    JOIN members m ON ml.phoneno = m.PhoneNumber
    WHERE m.${column} = @value`;
  const inputs = { value };
  if (from) { sql += " AND ml.transdate >= @from"; inputs.from = from; }
  if (to) { sql += " AND ml.transdate <= @to"; inputs.to = to; }
  sql += " GROUP BY m.Ward ORDER BY m.Ward";

  try {
    const result = await request(sql).inputs(inputs).run();
    res.json(result.recordset.map((r) => ({ ward: r.ward, amount: Number(r.amount || 0), members: Number(r.members || 0) })));
  } catch (err) {
    console.error("Enquiry error:", err);
    res.status(500).json({ message: "The enquiry couldn't be run." });
  }
});

// ---------------------------------------------------------------------------
// Pages & static files
// ---------------------------------------------------------------------------
app.get("/dashboard", (req, res) => res.sendFile(path.join(PUBLIC_DIR, "dashboard.html")));

app.use(
  express.static(PUBLIC_DIR, {
    extensions: ["html"],
    setHeaders(res, filePath) {
      if (filePath.includes(`${path.sep}photos${path.sep}`)) {
        res.setHeader("Cache-Control", "public, max-age=604800"); // 7 days
      } else if (/\.(html|css|js)$/.test(filePath)) {
        // Always revalidate pages, styles and scripts so updates show up straight away
        res.setHeader("Cache-Control", "no-cache");
      }
    },
  }),
);

app.use("/api", (req, res) => res.status(404).json({ message: "Not found." }));
app.use((req, res) => res.status(404).sendFile(path.join(PUBLIC_DIR, "404.html")));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (res.headersSent) return;
  if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ message: "That request couldn't be understood." });
  console.error("Unhandled error:", err);
  res.status(500).json({ message: "Something went wrong on the server." });
});

process.on("unhandledRejection", (reason) => {
  console.error("Unhandled rejection:", reason && reason.stack ? reason.stack : reason);
});
process.on("uncaughtException", (err) => {
  console.error("Uncaught exception:", err.stack || err);
});

if (!mailer.canEmail()) {
  console.warn("⚠️  No e-mail service in .env: forgotten passwords can't be reset online, and administrators need a set-up code from: node scripts/security.js setup-code <email>");
}
schema.ready().then(() => console.log("Security tables ready."), (e) => console.error("⛔ Security tables couldn't be created:", e.message));

app.listen(config.PORT, () => {
  console.log(`OCDA server running on http://localhost:${config.PORT}`);
});
