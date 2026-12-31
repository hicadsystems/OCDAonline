/* Second sign-in step for administrators. */
document.addEventListener("DOMContentLoaded", () => {
  const O = window.OCDA, box = document.getElementById("step");
  const api = (path, body) => O.api("/admin/mfa/" + path, body === undefined ? {} : { method: "POST", body });
  const el = (tag, props, ...kids) => { const n = Object.assign(document.createElement(tag), props || {}); n.append(...kids); return n; };
  const p = (t) => el("p", { textContent: t });
  const show = (...n) => { O.hideAlert("stepAlert"); box.replaceChildren(...n); box.querySelector("input")?.focus(); };
  async function run(btn, fn) {
    O.hideAlert("stepAlert"); btn.disabled = true;
    try { await fn(); } catch (e) {
      if (e.status === 401) return location.replace("/adminlog.html?expired=1");
      if (e.status === 409) return location.replace("/admin-dashboard.html");
      O.showAlert("stepAlert", e.message, "error");
    } finally { btn.disabled = false; }
  }
  function button(label, fn, cls = "btn btn-outline btn-block") {
    const b = el("button", { type: "button", className: cls, textContent: label }); b.style.marginTop = "12px";
    b.onclick = () => run(b, fn); return b;
  }
  function codeForm(label, props, fn) {
    const input = el("input", Object.assign({ id: "code", autocomplete: "one-time-code", required: true }, props));
    const go = el("button", { type: "submit", className: "btn btn-primary btn-block", textContent: "Confirm" });
    const f = el("form", { noValidate: true }, el("div", { className: "field" }, el("label", { htmlFor: "code", textContent: label }), input), go);
    f.onsubmit = (e) => { e.preventDefault(); run(go, () => fn(input.value.trim())).then(() => input.isConnected && input.select()); };
    return f;
  }
  const DIGITS = { inputMode: "numeric", maxLength: 10 };

  function done(r) {
    try { localStorage.setItem("adminName", r.admin.fullname || ""); localStorage.setItem("adminRole", r.admin.role); localStorage.setItem("adminId", r.admin.id); } catch (_) { /* labels only */ }
    const leave = () => location.replace(r.home);
    if (r.recoveryCodes) {
      const tick = el("input", { type: "checkbox" }), go = button("Continue", async () => leave(), "btn btn-primary btn-block");
      go.disabled = true; tick.onchange = () => { go.disabled = !tick.checked; };
      return show(p("Your recovery codes. Each works once if you lose your phone. Write them down and lock them away: they aren't shown again."),
        el("div", { className: "code-list" }, ...r.recoveryCodes.map((c) => el("code", { textContent: c }))),
        button("Print", async () => window.print()), el("label", { className: "code-kept" }, tick, " I've kept these codes safe"), go);
    }
    if (r.recoveryLeft !== undefined && r.recoveryLeft < 4)
      return show(p(`You have ${r.recoveryLeft} recovery codes left. Get new ones under My security.`), button("Continue", async () => leave(), "btn btn-primary btn-block"));
    leave();
  }

  async function setUpApp() {
    const r = await api("app/start", {});
    show(p("1. Install an authenticator app on your phone, such as Google Authenticator or Microsoft Authenticator."), p("2. Scan this picture with the app."),
      el("img", { src: r.qr, width: 220, height: 220, alt: "Set-up picture for your authenticator app", className: "code-qr" }),
      el("details", {}, el("summary", { textContent: "Can't scan it?" }), p("Type this key into the app: " + r.key.match(/.{1,4}/g).join(" "))),
      codeForm("3. Enter the 6-digit code the app shows", DIGITS, async (v) => done(await api("app/confirm", { code: v }))));
  }
  function firstCode(text) {
    show(p(text), codeForm("8-digit code", DIGITS, async (v) => { await api("email/confirm", { code: v }); await setUpApp(); }), button("Send another code", sendEmail));
  }
  async function sendEmail() { const r = await api("email", {}); firstCode(`We sent an 8-digit code to ${r.sentTo}. It works for ${r.minutes} minutes.`); }
  function ask() {
    show(codeForm("Code from your authenticator app", DIGITS, async (v) => done(await api("verify", { code: v }))), button("I don't have my phone", async () => recovery()));
  }
  function recovery() {
    show(p("Enter one of the recovery codes you kept. If you have none, ask a super administrator to reset your two-step sign-in."),
      codeForm("Recovery code", { maxLength: 24 }, async (v) => done(await api("recovery", { code: v }))), button("Back", async () => ask()));
  }

  document.getElementById("signOut").addEventListener("click", async () => { try { await O.api("/admin/logout", { method: "POST" }); } catch (_) { /* leave anyway */ } location.replace("/adminlog.html"); });
  (async () => {
    try {
      const s = await api("status");
      if (s.app) return ask();
      if (s.confirmed) return await setUpApp();
      if (!s.canEmail) return firstCode("Two-step sign-in protects this account. Ask your technical team for a set-up code, then enter it here.");
      show(p("Administrator accounts need a second step as well as the password. First we'll send a code to the email address on your account."), button("Send me a code", sendEmail, "btn btn-primary btn-block"));
    } catch (e) {
      if (e.status === 401) return location.replace("/adminlog.html");
      if (e.status === 409) return location.replace("/admin-dashboard.html");
      O.showAlert("stepAlert", e.message, "error");
    }
  })();
});
