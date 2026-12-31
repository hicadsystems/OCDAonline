/* Security for both admin consoles. Loaded before their own scripts.
     esc(), actArgs()   put values into HTML safely
     data-act           buttons name a function here instead of using onclick, which the site's script policy blocks
     lock screen        after a few idle minutes, or from "Lock"
     My security        change password, new recovery codes */
(function () {
  "use strict";

  window.esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  window.actArgs = (...args) => esc(JSON.stringify(args));

  // ------------------------------------------------------------------ buttons
  const ACTIONS = new Set(
    `toggleAdminStatus deleteAdmin resetAdmin2fa toggleMenu editStdExpense deleteStdExpense editIncomeClass deleteIncomeClass viewMember editMember deleteMember goToPage
     editLedgerEntry deleteLedgerEntry saveLedgerEdit loadFinalAccountDrilldown printFinalAccount clearFinalAccount toggleGroup toggleIncomeGroup editRow deleteRow
     editFaqEntry deleteFaqEntry saveFaqEdit adminLogout exportSummaryToPDF exportFinalAccountToPDF loadFinalAccount clearPaymentSchedule printPaymentSchedule
     exportPaymentScheduleToPDF loadPaymentSchedule exportOCDAExpReportToPDF exportOCDAReportToPDF clearDateFilters loadCurrentMonth exportMemberLedgerToPDF loadAllMemberLedger
     exportEnquiry printEnquiry exportMembers saveMemberChanges closeMemberDetails saveContactUs addFaqEntry savePhoneNumber mergePhoneNumber closeModal
     vaFinalDrill vaPrintFinal vaTogGrp viewAdminLogout vaPdf vaPrintEnquiry vaClearLedger vaCurrentMonth vaFilterLedger vaLoadFinalAccount vaPrintPaymentSchedule
     vaLoadPaymentSchedule vaCloseModal lockNow openMySecurity`.split(/\s+/),
  );
  const byId = (id) => document.getElementById(id);
  const PAGE = {
    hide: (id) => byId(id)?.classList.add("hidden"),
    removeEl: (id) => byId(id)?.remove(),
    resetForm: (id) => byId(id)?.reset(),
    clearEls: (...ids) => ids.forEach((id) => { const el = byId(id); if (!el) return; if ("value" in el) el.value = ""; else el.replaceChildren(); }),
  };
  document.addEventListener("click", (e) => {
    const el = e.target.closest && e.target.closest("[data-act]");
    if (!el || el.disabled) return;
    const name = el.dataset.act;
    const fn = Object.hasOwn(PAGE, name) ? PAGE[name] : ACTIONS.has(name) ? window[name] : null;
    if (typeof fn !== "function") return;
    const args = JSON.parse(el.dataset.args || "[]").map((a) => (a === "@this" ? el : a === "@event" ? e : a));
    fn.apply(el, args);
  });

  // ------------------------------------------------------------------ requests
  const nativeFetch = window.fetch.bind(window);
  const forget = () => ["adminToken", "adminRole", "adminId", "adminName"].forEach((k) => localStorage.removeItem(k));
  const signIn = (q) => { forget(); location.replace("/adminlog.html" + (q || "")); };
  let locked = false, hadLockedReply = false;

  window.fetch = async (input, init) => {
    const res = await nativeFetch(input, init);
    const url = new URL(typeof input === "string" ? input : input.url, location.origin);
    if (url.origin === location.origin && url.pathname.startsWith("/admin/")) {
      if (res.status === 401) signIn("?expired=1");
      else if (res.status === 423) { hadLockedReply = true; showLock(); }
      else if (res.status === 403) {
        const body = await res.clone().json().catch(() => ({}));
        if (body.code === "MFA_REQUIRED") location.replace("/verify-2fa.html");
      }
    }
    return res;
  };
  async function post(path, body) {
    const res = await nativeFetch("/admin/" + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { signIn("?expired=1"); throw new Error("Sign in again."); }
    if (!res.ok) throw new Error(data.message || "That didn't work. Try again.");
    return data;
  }
  async function signOut() {
    try { await nativeFetch("/admin/logout", { method: "POST" }); } catch (_) { /* leave anyway */ }
    signIn();
  }
  window.adminLogout = window.viewAdminLogout = signOut;

  // ------------------------------------------------------------------ small dialog helpers
  function el(tag, props, ...kids) { const n = Object.assign(document.createElement(tag), props || {}); n.append(...kids); return n; }
  function field(label, props) {
    const input = el("input", Object.assign({ type: "password", required: true, className: "w-full p-2 border rounded" }, props));
    return { input, node: el("label", { className: "sec-field" }, label, input) };
  }

  // ------------------------------------------------------------------ lock screen
  let screen = null, idleMs = 5 * 60e3, last = Date.now(), touched = Date.now();
  const channel = "BroadcastChannel" in window ? new BroadcastChannel("ocda-admin") : null;
  const tell = (m) => channel && channel.postMessage(m);

  function showLock() {
    if (locked) return;
    locked = true;
    const pw = field("Password", { autocomplete: "current-password" }), msg = el("p", { className: "sec-msg" });
    msg.setAttribute("role", "alert");
    const go = el("button", { type: "submit", className: "sec-go", textContent: "Unlock" });
    const out = el("button", { type: "button", className: "sec-link", textContent: "Sign out" });
    out.onclick = signOut;
    const form = el("form", {}, el("h2", { textContent: "Session locked" }), el("p", { textContent: "Enter your password to carry on where you were." }), pw.node, msg, go, out);
    form.onsubmit = async (e) => {
      e.preventDefault(); msg.textContent = ""; go.disabled = true;
      try {
        await post("session/unlock", { password: pw.input.value });
        tell("unlocked"); unlocked();
      } catch (err) { msg.textContent = err.message; pw.input.select(); } finally { go.disabled = false; }
    };
    screen = el("div", { className: "sec-lock" }, el("div", { className: "sec-card" }, form));
    screen.setAttribute("role", "dialog"); screen.setAttribute("aria-modal", "true"); screen.setAttribute("aria-label", "Session locked");
    [...document.body.children].forEach((n) => { if (!n.inert) { n.inert = true; n.dataset.lockInert = "1"; } });
    document.body.append(screen);
    pw.input.focus();
  }
  function unlocked() {
    if (!locked) return;
    // The page was opened while locked, so its lists are empty: load it again
    if (hadLockedReply) return location.reload();
    locked = false; last = touched = Date.now();
    document.querySelectorAll("[data-lock-inert]").forEach((n) => { n.inert = false; delete n.dataset.lockInert; });
    screen.remove(); screen = null;
  }
  function lock() {
    if (locked) return;
    showLock(); tell("locked");
    nativeFetch("/admin/session/lock", { method: "POST" }).catch(() => {});
  }
  window.lockNow = lock;
  if (channel) channel.onmessage = (e) => { if (e.data === "locked") showLock(); else if (e.data === "unlocked") unlocked(); else if (e.data === "active") last = Date.now(); };
  ["pointerdown", "keydown", "wheel", "touchstart", "pointermove"].forEach((t) => document.addEventListener(t, () => {
    if (!locked && Date.now() - last > 1000) { last = Date.now(); tell("active"); }
  }, { passive: true, capture: true }));
  setInterval(() => {
    if (locked) return;
    if (Date.now() - last > idleMs) return lock();
    if (last > touched && Date.now() - touched > 45e3) { touched = Date.now(); fetch("/admin/session/touch", { method: "POST" }).catch(() => {}); }
  }, 5000);

  // ------------------------------------------------------------------ My security
  window.openMySecurity = function () {
    const close = () => box.remove();
    const x = el("button", { type: "button", className: "sec-link", textContent: "Close" }); x.onclick = close;
    const now = field("Current password", { autocomplete: "current-password" });
    const next = field("New password (at least 10 characters)", { autocomplete: "new-password", minLength: 10 });
    const again = field("New password again", { autocomplete: "new-password" });
    const m1 = el("p", { className: "sec-msg" }), m2 = el("p", { className: "sec-msg" });
    const change = el("form", {}, el("h2", { textContent: "Change password" }), now.node, next.node, again.node, m1, el("button", { type: "submit", className: "sec-go", textContent: "Change password" }),
      el("p", { className: "sec-hint", textContent: "You'll be signed out everywhere, then sign in with the new one." }));
    change.onsubmit = async (e) => {
      e.preventDefault();
      if (next.input.value !== again.input.value) { m1.textContent = "The new passwords don't match."; return; }
      try { await post("change-password", { password: now.input.value, newPassword: next.input.value }); signIn("?reset=1"); } catch (err) { m1.textContent = err.message; }
    };
    const own = field("Current password", { autocomplete: "current-password" });
    const rec = el("form", {}, el("h2", { textContent: "Recovery codes" }), el("p", { className: "sec-hint", textContent: "For signing in without your phone. New codes replace the old ones." }), own.node, m2, el("button", { type: "submit", className: "sec-go", textContent: "Get new codes" }));
    rec.onsubmit = async (e) => {
      e.preventDefault();
      try {
        const { recoveryCodes } = await post("mfa/recovery/new", { password: own.input.value });
        rec.replaceChildren(el("h2", { textContent: "Your new recovery codes" }), el("p", { className: "sec-hint", textContent: "Each works once. Write them down now: they aren't shown again." }),
          el("div", { className: "sec-codes" }, ...recoveryCodes.map((c) => el("code", { textContent: c }))));
      } catch (err) { m2.textContent = err.message; }
    };
    const box = el("div", { className: "sec-lock sec-see" }, el("div", { className: "sec-card" }, change, rec, x));
    box.setAttribute("role", "dialog"); box.setAttribute("aria-modal", "true"); box.setAttribute("aria-label", "My security");
    box.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
    document.body.append(box); now.input.focus();
  };

  // ------------------------------------------------------------------ who is signed in
  window.adminReady = fetch("/admin/me").then((r) => (r.ok ? r.json() : null)).then((me) => {
    if (!me) return null;
    idleMs = me.idleMinutes * 60e3;
    localStorage.removeItem("adminToken"); // left by older versions
    localStorage.setItem("adminName", me.fullname || ""); localStorage.setItem("adminRole", me.role); localStorage.setItem("adminId", me.id);
    if (me.locked) { hadLockedReply = true; showLock(); }
    return me;
  }).catch(() => null);
})();
