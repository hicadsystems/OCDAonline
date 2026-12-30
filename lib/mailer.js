// Sends one-time codes: by e-mail (your own mailbox over SMTP, or Termii) and,
// for members, by SMS (Termii). See .env.example.
const fs = require("fs");
const nodemailer = require("nodemailer");

const env = process.env;
const TERMII = (env.TERMII_BASE_URL || "https://v4.api.termii.com").replace(/\/+$/, "");
const FROM = env.SMTP_FROM || env.SMTP_USER;
const testFile = env.NODE_ENV === "test" ? env.TEST_OUTBOX : null;

const hasSmtp = () => !!(env.SMTP_HOST && FROM);
const hasTermiiMail = () => !!(env.TERMII_API_KEY && env.TERMII_EMAIL_CONFIG_ID);
const canEmail = () => !!testFile || hasSmtp() || hasTermiiMail();
const canSms = () => !!testFile || !!(env.TERMII_API_KEY && env.TERMII_SENDER_ID);

let transport = null;
function smtp() {
  const port = Number(env.SMTP_PORT) || 465;
  transport = transport || nodemailer.createTransport({
    host: env.SMTP_HOST, port, secure: port === 465, requireTLS: port !== 465,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    connectionTimeout: 15000, socketTimeout: 20000,
  });
  return transport;
}
async function termii(path, body) {
  const res = await fetch(TERMII + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(20000),
    body: JSON.stringify({ api_key: env.TERMII_API_KEY, ...body }),
  });
  if (!res.ok) throw new Error(`Termii refused the request (${res.status})`); // the body can echo the key
}
const outbox = (m) => fs.appendFileSync(testFile, JSON.stringify(m) + "\n");

async function emailCode(to, code, purpose, minutes) {
  if (testFile) return outbox({ to, code, purpose });
  if (hasSmtp()) {
    await smtp().sendMail({
      from: FROM, to, subject: `Your OCDA code: ${code}`,
      text: `Your code to ${purpose} is ${code}\n\nIt works once, for ${minutes} minutes. OCDA will never ask you for it.\nIf you didn't ask for this, ignore this message: nothing has changed.`,
    });
  } else if (hasTermiiMail()) {
    await termii("/api/email/otp/send", { email_address: to, code, email_configuration_id: env.TERMII_EMAIL_CONFIG_ID });
  } else throw new Error("no e-mail service is set up in .env");
}

async function smsCode(phone, code, minutes) {
  if (testFile) return outbox({ to: phone, code, sms: true });
  await termii("/api/sms/send", {
    to: phone.replace(/^\+/, "").replace(/^0/, "234"), from: env.TERMII_SENDER_ID, type: "plain", channel: env.TERMII_SMS_CHANNEL || "dnd",
    sms: `Your OCDA password reset code is ${code}. It works for ${minutes} minutes. Do not share it with anyone.`,
  });
}

/** Best effort: tell the owner something changed. Never fails the request. */
function notify(to, subject, text) {
  if (!to || (!testFile && !hasSmtp())) return;
  const send = testFile ? Promise.resolve(outbox({ to, subject })) : smtp().sendMail({ from: FROM, to, subject, text });
  Promise.resolve(send).catch((e) => console.error("Notice not sent:", e.message));
}

module.exports = { canEmail, canSms, emailCode, smsCode, notify };
