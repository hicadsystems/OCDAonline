/* The account menu of both admin consoles: one button with the person's initials, name and
   role; it opens My security, Lock screen, light/dark and Sign out. */
(function () {
  "use strict";
  const btn = document.getElementById("accountBtn");
  if (!btn) return;
  const ROLE = { superadmin: "Super administrator", admin: "Administrator", VIEWADMIN: "View only" };
  const ICON = {
    key: '<path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M20.5 14.2A8.5 8.5 0 1 1 9.8 3.5a6.6 6.6 0 0 0 10.7 10.7z"/>',
    out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/>',
  };
  let menu = null;

  window.adminReady.then((me) => {
    if (!me) return;
    const name = me.fullname || me.email;
    btn.querySelector(".account-av").textContent = name.trim().split(/\s+/).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
    btn.querySelector(".account-who b").textContent = name;
    btn.querySelector(".account-who span").textContent = ROLE[me.role] || me.role;
    btn.setAttribute("aria-label", `Account: ${name}`);
  });

  function item(icon, label, run) {
    const b = document.createElement("button"), t = document.createElement("span");
    b.type = "button"; b.setAttribute("role", "menuitem"); b.tabIndex = -1;
    b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[icon]}</svg>`;
    t.textContent = label; b.append(t);
    b.addEventListener("click", () => { close(); if (run) run(); });
    return b;
  }
  function line() { const d = document.createElement("div"); d.className = "account-line"; d.setAttribute("role", "separator"); return d; }

  function open() {
    const dark = window.OCDATheme.current() === "dark";
    const theme = item(dark ? "sun" : "moon", dark ? "Light mode" : "Dark mode");
    theme.dataset.themeToggle = ""; // theme.js does the switching
    menu = document.createElement("div");
    menu.className = "account-menu"; menu.setAttribute("role", "menu"); menu.setAttribute("aria-label", "Account");
    menu.append(item("key", "My security", window.openMySecurity), item("lock", "Lock screen", window.lockNow), line(), theme, line(), item("out", "Sign out", window.adminLogout));
    document.body.append(menu);
    // Above the button at the foot of the sidebar, below it in a top bar
    const r = btn.getBoundingClientRect(), up = r.top > innerHeight / 2;
    menu.style.top = `${up ? r.top - menu.offsetHeight - 6 : r.bottom + 6}px`;
    menu.style.left = `${Math.max(8, Math.min(up ? r.left : r.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 8))}px`;
    btn.setAttribute("aria-expanded", "true");
    menu.querySelector("button").focus();
  }
  function close() {
    if (!menu) return;
    menu.remove(); menu = null;
    btn.setAttribute("aria-expanded", "false");
    btn.focus();
  }

  btn.addEventListener("click", () => (menu ? close() : open()));
  document.addEventListener("pointerdown", (e) => { if (menu && !menu.contains(e.target) && !btn.contains(e.target)) close(); }, true);
  window.addEventListener("resize", close);
  document.addEventListener("keydown", (e) => {
    if (!menu) return;
    const all = [...menu.querySelectorAll("button")], i = all.indexOf(document.activeElement);
    const go = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key];
    if (go !== undefined) { e.preventDefault(); all[(go + all.length) % all.length].focus(); }
    else if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); close(); }
  });
})();
