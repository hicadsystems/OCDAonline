/* View-only administrator console. */
document.getElementById("vaEnquiryForm").addEventListener("reset", (e) => setTimeout(() => e.target.querySelector("input[name=enquiryType]:checked")?.dispatchEvent(new Event("change")), 0));
window.adminReady.then((me) => { if (me) document.getElementById("vaWho").textContent = me.fullname || ""; });

// Modal
let _vaRes = null;
function vaModal(msg, { title = "Notice", type = "info", confirm = false } = {}) {
  return new Promise(resolve => {
    _vaRes = resolve;
    const colours = { info: "bg-blue-600", success: "bg-green-600", error: "bg-red-600", warning: "bg-yellow-500" };
    const hdr = document.getElementById("vaModalHeader");
    const ok = document.getElementById("vaModalOk");
    const can = document.getElementById("vaModalCancel");
    document.getElementById("vaModalTitle").textContent = title;
    document.getElementById("vaModalMsg").textContent = msg;
    hdr.className = `px-5 py-3 flex items-center justify-between text-white ${colours[type] || colours.info}`;
    ok.className = `px-4 py-2 rounded text-sm text-white ${colours[type] || colours.info}`;
    ok.textContent = confirm ? "Confirm" : "OK";
    if (confirm) { can.classList.remove("hidden"); can.onclick = () => vaCloseModal(false); ok.onclick = () => vaCloseModal(true); }
    else { can.classList.add("hidden"); ok.onclick = () => vaCloseModal(true); }
    document.getElementById("vaModal").classList.remove("hidden");
  });
}
function vaCloseModal(r = true) { document.getElementById("vaModal").classList.add("hidden"); if (_vaRes) { _vaRes(r); _vaRes = null; } }
const vaAlert = (m, t = "info", ti) => vaModal(m, { title: ti || (t === "error" ? "Error" : t === "success" ? "Success" : t === "warning" ? "Warning" : "Notice"), type: t });

// Formatters
const fmt = n => `₦${parseFloat(n || 0).toLocaleString("en-NG", { minimumFractionDigits: 2 })}`;
const fmtDate = d => { const dt = new Date(d); return isNaN(dt) ? d : dt.toLocaleDateString("en-GB"); };

// Tab switching
document.querySelectorAll(".tab-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
    document.querySelectorAll(".tab-content").forEach(t => t.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(btn.dataset.tab).classList.add("active");
    if (btn.dataset.tab === "summary-tab") vaLoadSummary();
    if (btn.dataset.tab === "memberledger-tab") vaLoadLedger();
  });
});

// Enquiry dropdowns
async function vaLoadDropdowns() {
  try {
    const d = await (await fetch("/admin/enquiry/options")).json();
    const mS = document.getElementById("va-enquiry-member"), wS = document.getElementById("va-enquiry-ward"), qS = document.getElementById("va-enquiry-quarter");
    d.members.forEach(m => { const o = document.createElement("option"); o.value = m.PhoneNumber; o.textContent = m.fullname; mS.appendChild(o); });
    d.wards.forEach(w => { const o = document.createElement("option"); o.value = w; o.textContent = w; wS.appendChild(o); });
    d.quarters.forEach(q => { const o = document.createElement("option"); o.value = q; o.textContent = q; qS.appendChild(o); });
  } catch (e) { console.error(e); }
}
document.querySelectorAll("[name=enquiryType]").forEach(r => {
  r.addEventListener("change", () => {
    ["member", "ward", "quarter"].forEach(t => document.getElementById(`va-${t}-group`).classList.add("hidden"));
    document.getElementById(`va-${r.value}-group`).classList.remove("hidden");
  });
});

// Enquiry submit
document.getElementById("vaEnquiryForm").addEventListener("submit", async e => {
  e.preventDefault();
  const f = e.target, type = f.enquiryType.value, mode = f.detail.checked ? "detail" : "summary";
  let val = "ALL";
  if (type === "member") val = document.getElementById("va-enquiry-member").value;
  if (type === "ward") val = document.getElementById("va-enquiry-ward").value;
  if (type === "quarter") val = document.getElementById("va-enquiry-quarter").value;
  const p = new URLSearchParams({ type, param: val, mode });
  if (f.start.value) p.append("start", f.start.value);
  if (f.end.value) p.append("end", f.end.value);
  try {
    const res = await fetch(`/admin/enquiry?${p}`);
    const data = await res.json();
    if (!res.ok) { vaAlert(data.message || "Enquiry failed", "error"); return; }
    vaRenderEnquiry(data, type, mode);
    document.getElementById("vaEnquiryResults").classList.remove("hidden");
  } catch (err) { vaAlert("Server error", "error"); }
});

function vaRenderEnquiry(data, type, mode) {
  const sBox = document.getElementById("vaSummaryBox"), dBox = document.getElementById("vaDetailBox");
  // Summary
  if (!data.summary?.length) { sBox.innerHTML = '<p class="text-xs text-gray-400 p-2">No data.</p>'; }
  else {
    const hdrs = type === "member" ? ["Phone", "Name", "Total"] : type === "ward" ? ["Ward", "Total"] : ["Quarter", "Total"];
    sBox.innerHTML = `<table class="min-w-full text-xs border-collapse"><thead class="bg-gray-100"><tr>${hdrs.map(h => `<th class="border p-2">${esc(h)}</th>`).join("")}</tr></thead><tbody>
      ${data.summary.map(r => {
      if (type === "member") return `<tr class="border-t"><td class="border p-2">${esc(r.PhoneNumber || r.phoneno || "")}</td><td class="border p-2">${esc(r.fullname || "")}</td><td class="border p-2 text-right">${esc(fmt(r.total))}</td></tr>`;
      if (type === "ward") return `<tr class="border-t"><td class="border p-2">${esc(r.Ward || "")}</td><td class="border p-2 text-right">${esc(fmt(r.total))}</td></tr>`;
      return `<tr class="border-t"><td class="border p-2">${esc(r.Quarters || r.Quarter || "")}</td><td class="border p-2 text-right">${esc(fmt(r.total))}</td></tr>`;
    }).join("")}</tbody></table>`;
  }
  // Detail
  if (!data.detail?.length) { dBox.innerHTML = '<p class="text-xs text-gray-400 p-2">No detail data.</p>'; return; }
  let html = "";
  const txRow = r => `<tr class="border-t"><td class="border p-2">${esc(r.phoneno || "")}</td><td class="border p-2">${esc(r.fullname || "")}</td><td class="border p-2">${esc(fmtDate(r.transdate))}</td><td class="border p-2 text-right">${esc(fmt(r.amount))}</td><td class="border p-2">${esc(r.remark || "")}</td></tr>`;
  const txHead = `<table class="min-w-full text-xs border-collapse"><thead class="bg-gray-100"><tr><th class="border p-2">Phone</th><th class="border p-2">Name</th><th class="border p-2">Date</th><th class="border p-2">Amount</th><th class="border p-2">Remark</th></tr></thead><tbody>`;
  if (type === "member") html = txHead + data.detail.map(txRow).join("") + "</tbody></table>";
  else if (type === "ward") data.detail.forEach(wg => { html += `<div class="mb-3"><strong class="text-xs">${esc(wg.ward)}</strong>${txHead}${wg.members.map(txRow).join("")}</tbody></table></div>`; });
  else data.detail.forEach(qg => { html += `<div class="mb-3"><strong class="text-xs">${esc(qg.quarter)}</strong>`; qg.wards?.forEach(wg => { html += `<div class="ml-3 mt-1"><em class="text-xs text-gray-500">${esc(wg.ward)}</em>${txHead}${wg.members.map(txRow).join("")}</tbody></table></div>`; }); html += `</div>`; });
  dBox.innerHTML = html;
}

function vaPrintEnquiry() {
  const c = document.getElementById("vaEnquiryTableWrapper")?.innerHTML;
  if (!c) return;
  const w = window.open("", "", "width=1000,height=700");
  w.document.write(`<html><head><title>Enquiry</title><style>body{font-family:Arial;padding:16px;font-size:12px}table{width:100%;border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 6px}th{background:#eee}.flex{display:flex;gap:16px}</style></head><body>${c}</body></html>`);
  w.document.close(); w.print();
}

// Member Ledger
async function vaLoadLedger(from = "", to = "") {
  const body = document.getElementById("vaLedgerBody"), cnt = document.getElementById("vaLedgerCount");
  if (body) body.innerHTML = `<tr><td colspan="5" class="p-4 text-center text-gray-400">Loading...</td></tr>`;
  try {
    const url = from && to ? `/admin/member-recordledger?from=${from}&to=${to}` : "/admin/memberledger";
    const data = await (await fetch(url)).json();
    if (cnt) cnt.textContent = `${data.length} record${data.length !== 1 ? "s" : ""} found`;
    if (!data.length) { body.innerHTML = `<tr><td colspan="5" class="p-4 text-center text-gray-400">No records.</td></tr>`; return; }
    body.innerHTML = data.map(r => `<tr class="border-t hover:bg-gray-50"><td class="p-3">${esc(r.phoneno)}</td><td class="p-3">${esc(fmtDate(r.transdate))}</td><td class="p-3">${esc(fmt(r.amount))}</td><td class="p-3">${esc(r.remark || "—")}</td><td class="p-3">${esc(r.paydate ? fmtDate(r.paydate) : "—")}</td></tr>`).join("");
  } catch (e) { if (body) body.innerHTML = `<tr><td colspan="5" class="p-4 text-center text-red-400">Failed.</td></tr>`; }
}
function vaFilterLedger() { const f = document.getElementById("vaLedgerStart")?.value, t = document.getElementById("vaLedgerEnd")?.value; if (!f || !t) { vaAlert("Select both dates", "warning"); return; } vaLoadLedger(f, t); }
function vaClearLedger() { document.getElementById("vaLedgerStart").value = ""; document.getElementById("vaLedgerEnd").value = ""; vaLoadLedger(); }
function vaCurrentMonth() { const now = new Date(), y = now.getFullYear(), m = String(now.getMonth() + 1).padStart(2, "0"), f = `${y}-${m}-01`, t = new Date(y, now.getMonth() + 1, 0).toISOString().split("T")[0]; document.getElementById("vaLedgerStart").value = f; document.getElementById("vaLedgerEnd").value = t; vaLoadLedger(f, t); }

// Monthly Summary
async function vaLoadSummary() {
  try {
    const data = await (await fetch("/admin/monthlysummary")).json();
    document.getElementById("vaSummaryData").innerHTML = data.map(r => `<tr class="border-t hover:bg-gray-50"><td class="p-3">${esc(r.period)}</td><td class="p-3 text-right">${esc(fmt(r.openbalance))}</td><td class="p-3 text-right">${esc(fmt(r.Debitbalance))}</td><td class="p-3 text-right">${esc(fmt(r.Creditbalance))}</td><td class="p-3 text-right font-semibold">${esc(fmt(r.Netbalance))}</td></tr>`).join("");
  } catch (e) { console.error(e); }
}

// Final Account
async function vaLoadFinalAccount() {
  const from = document.getElementById("vaFinalFrom").value, to = document.getElementById("vaFinalTo").value, div = document.getElementById("vaFinalResult");
  if (!from || !to) { vaAlert("Select both dates", "warning"); return; }
  if (new Date(from).getDate() !== 1) { vaAlert("Start date must be 1st of month", "warning"); return; }
  div.innerHTML = '<p class="text-gray-400 text-sm p-4">Loading...</p>';
  try {
    const res = await fetch(`/admin/final-account?from=${from}&to=${to}`);
    const d = await res.json();
    if (!res.ok) { div.innerHTML = `<p class="text-red-500 p-4">${esc(d.message)}</p>`; return; }
    div.innerHTML = `
      <div id="vaFinalPrint" class="border rounded p-6 bg-white max-w-lg">
        <h3 class="text-center font-bold text-lg mb-6 uppercase">Final Account</h3>
        <table class="w-full text-sm border-collapse">
          <tbody>
            <tr style="border-top:1px solid #ccc;border-bottom:1px solid #ccc">
              <td class="py-3 font-semibold">OPENING BALANCE AS AT ${esc(fmtDate(d.fromDate))} <span class="text-gray-400 text-xs">(a)</span></td>
              <td class="py-3 text-right font-mono">${esc(fmt(d.openingBalance))}</td>
            </tr>
            <tr style="border-bottom:1px solid #ccc" class="cursor-pointer hover:bg-blue-50" data-act="vaFinalDrill" data-args="${actArgs("income", String(from), String(to))}">
              <td class="py-3 font-semibold">TOTAL INCOME <span class="text-gray-400 text-xs">(b)</span> <span class="text-blue-400 text-xs ml-2">▼</span></td>
              <td class="py-3 text-right font-mono">${esc(fmt(d.totalIncome))}</td>
            </tr>
            <tr id="vaIncomeDrillRow" class="hidden"><td colspan="2" class="pb-3 pt-1"><div id="vaIncomeDrillCont" class="bg-blue-50 rounded p-3 text-xs"></div></td></tr>
            <tr style="border-bottom:1px solid #ccc" class="cursor-pointer hover:bg-orange-50" data-act="vaFinalDrill" data-args="${actArgs("expenses", String(from), String(to))}">
              <td class="py-3 font-semibold">TOTAL EXPENSES <span class="text-gray-400 text-xs">(c)</span> <span class="text-orange-400 text-xs ml-2">▼</span></td>
              <td class="py-3 text-right font-mono">${esc(fmt(d.totalExpenses))}</td>
            </tr>
            <tr id="vaExpDrillRow" class="hidden"><td colspan="2" class="pb-3 pt-1"><div id="vaExpDrillCont" class="bg-orange-50 rounded p-3 text-xs"></div></td></tr>
            <tr style="border-top:2px solid black">
              <td class="py-3 font-bold">CURRENT BALANCE AS AT ${esc(fmtDate(d.toDate))} <span class="text-gray-400 text-xs">(a+b-c)</span></td>
              <td class="py-3 text-right font-mono font-bold">${esc(fmt(d.currentBalance))}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="flex gap-3 mt-4">
        <button data-act="vaPrintFinal" class="px-4 py-2 bg-blue-600 text-white rounded text-sm">Print</button>
        <button data-act="clearEls" data-args='["vaFinalResult","vaFinalFrom","vaFinalTo"]' class="px-4 py-2 bg-gray-300 text-gray-700 rounded text-sm">Clear</button>
      </div>`;
  } catch (e) { div.innerHTML = '<p class="text-red-500 p-4">Server error</p>'; }
}

async function vaFinalDrill(type, from, to) {
  const rId = type === "income" ? "vaIncomeDrillRow" : "vaExpDrillRow", cId = type === "income" ? "vaIncomeDrillCont" : "vaExpDrillCont";
  const row = document.getElementById(rId), cont = document.getElementById(cId);
  if (!row) return;
  if (!row.classList.contains("hidden")) { row.classList.add("hidden"); return; }
  row.classList.remove("hidden"); cont.innerHTML = '<p class="text-gray-400 italic">Loading...</p>';
  try {
    const ep = type === "income" ? `/admin/ocda-income-analysis?start=${from}&end=${to}&mode=summary` : `/admin/ocda-expenses-analysis?start=${from}&end=${to}&mode=summary`;
    const data = await (await fetch(ep)).json();
    if (!data.length) { cont.innerHTML = '<p class="text-gray-500">No records.</p>'; return; }
    const col = type === "income" ? "bg-blue-100" : "bg-orange-100";
    cont.innerHTML = `<table class="w-full border-collapse"><thead><tr class="${esc(col)}"><th class="border px-2 py-1 text-left">Description</th><th class="border px-2 py-1 text-right">Amount</th></tr></thead><tbody>${data.map(r => `<tr class="border-t"><td class="border px-2 py-1">${esc(r.description || r.code || "")}</td><td class="border px-2 py-1 text-right font-mono">${esc(fmt(r.amount))}</td></tr>`).join("")}</tbody></table>`;
  } catch (e) { cont.innerHTML = '<p class="text-red-400">Failed.</p>'; }
}

function vaPrintFinal() { const c = document.getElementById("vaFinalPrint")?.innerHTML; if (!c) return; const w = window.open("", "", "width=700,height=600"); w.document.write(`<html><head><title>Final Account</title><style>body{font-family:Arial;padding:20px}table{width:100%;border-collapse:collapse}td{padding:8px 4px}.text-right{text-align:right}.font-mono{font-family:monospace}.hidden{display:none}</style></head><body>${c}</body></html>`); w.document.close(); w.print(); }

// Expenses Analysis
document.getElementById("vaExpForm").addEventListener("submit", async e => {
  e.preventDefault();
  const f = e.target, mode = f.mode.value, start = f.start.value, end = f.end.value, code = f.code.value || "ALL";
  const tbl = document.getElementById("vaExpTable"); tbl.innerHTML = '<p class="text-gray-400 text-sm">Loading...</p>';
  try {
    const data = await (await fetch(`/admin/ocda-expenses-analysis?${new URLSearchParams({ start, end, mode, code })}`)).json();
    vaRenderExp(data, mode, tbl, start, end);
  } catch (e) { tbl.innerHTML = '<p class="text-red-500 text-sm">Server error</p>'; }
});

function vaRenderExp(data, mode, tbl, start, end) {
  if (!Array.isArray(data) || !data.length) { tbl.innerHTML = '<div class="text-gray-500 text-sm">No data.</div>'; return; }
  tbl.dataset.start = start; tbl.dataset.end = end;
  if (mode === "summary") {
    tbl.innerHTML = `
      <table class="min-w-full border border-gray-300">
        <thead class="bg-gray-100"><tr>
          <th class="p-2 border">Code</th>
          <th class="p-2 border">Description</th>
          <th class="p-2 border">Amount</th>
        </tr></thead>
        <tbody>${data.map(r => `
          <tr>
            <td class="p-2 border text-center">${esc(r.code || "")}</td>
            <td class="p-2 border text-center">${esc(r.description || "")}</td>
            <td class="p-2 border text-center font-mono">${esc(fmt(r.amount))}</td>
          </tr>`).join("")}
        </tbody>
      </table>`;
  } else {
    const grouped = {};
    data.forEach(r => { const k = r.description || r.code || "Other"; if (!grouped[k]) grouped[k] = []; grouped[k].push(r); });
    tbl.innerHTML = Object.entries(grouped).map(([h, rows], i) => `
      <div class="mb-4 border rounded overflow-hidden shadow">
        <button class="w-full text-left px-4 py-2 bg-gray-100 font-bold hover:bg-gray-200 text-sm" data-act="vaTogGrp" data-args="${actArgs(`va-eg-${i}`)}">${esc(h)}</button>
        <div id="va-eg-${esc(i)}" class="hidden px-4 py-2">
          <table class="w-full border-collapse text-xs"><thead><tr>
            <th class="border px-2 py-1 bg-gray-200">Date</th>
            <th class="border px-2 py-1 bg-gray-200">Voucher No</th>
            <th class="border px-2 py-1 bg-gray-200">Remark</th>
            <th class="border px-2 py-1 bg-gray-200 text-right">Amount</th>
          </tr></thead>
          <tbody>${rows.map(r => `<tr class="border-t">
            <td class="border px-2 py-1">${esc(fmtDate(r.date || r.docdate))}</td>
            <td class="border px-2 py-1">${esc(r.voucher || "")}</td>
            <td class="border px-2 py-1">${esc(r.remark || "")}</td>
            <td class="border px-2 py-1 text-right font-mono">${esc(fmt(r.amount))}</td>
          </tr>`).join("")}</tbody></table>
        </div>
      </div>`).join("");
  }
}

async function vaExpDrill(i, desc) {
  const row = document.getElementById(`va-ed-${i}`), cont = document.getElementById(`va-edc-${i}`);
  if (!row) return; if (!row.classList.contains("hidden")) { row.classList.add("hidden"); return; }
  row.classList.remove("hidden");
  const tbl = document.getElementById("vaExpTable"), s = tbl.dataset.start || "", e = tbl.dataset.end || "";
  try {
    const data = await (await fetch(`/admin/ocda-expenses-analysis?start=${s}&end=${e}&mode=detail`)).json();
    const rows = data.filter(r => (r.description || r.remark || "").trim() === desc.trim());
    if (!rows.length) { cont.innerHTML = '<span class="text-gray-400">No detail.</span>'; return; }
    cont.innerHTML = `<table class="w-full border-collapse mt-1"><thead><tr class="bg-gray-200"><th class="border px-2 py-1 text-left">Date</th><th class="border px-2 py-1 text-left">Remark</th><th class="border px-2 py-1 text-right">Amount</th></tr></thead><tbody>${rows.map(r => `<tr class="border-t"><td class="border px-2 py-1">${esc(fmtDate(r.date))}</td><td class="border px-2 py-1">${esc(r.remark || "")}</td><td class="border px-2 py-1 text-right font-mono">${esc(fmt(r.amount))}</td></tr>`).join("")}</tbody></table>`;
  } catch (e) { cont.innerHTML = '<span class="text-red-400">Failed.</span>'; }
}

// Income Analysis
document.getElementById("vaIncForm").addEventListener("submit", async e => {
  e.preventDefault();
  const f = e.target, mode = f.mode.value, start = f.start.value, end = f.end.value, code = f.code.value || "ALL";
  const tbl = document.getElementById("vaIncTable"); tbl.innerHTML = '<p class="text-gray-400 text-sm">Loading...</p>';
  try {
    const data = await (await fetch(`/admin/ocda-income-analysis?${new URLSearchParams({ start, end, mode, code })}`)).json();
    vaRenderInc(data, mode, tbl, start, end);
  } catch (e) { tbl.innerHTML = '<p class="text-red-500 text-sm">Server error</p>'; }
});

function vaRenderInc(data, mode, tbl, start, end) {
  if (!Array.isArray(data) || !data.length) { tbl.innerHTML = '<div class="text-gray-500 text-sm">No data.</div>'; return; }
  tbl.dataset.start = start; tbl.dataset.end = end;
  if (mode === "summary") {
    tbl.innerHTML = `
      <div class="overflow-x-auto">
        <table class="min-w-full border border-gray-300">
          <thead class="bg-gray-100"><tr>
            <th class="p-2 border">Code</th>
            <th class="p-2 border">Description</th>
            <th class="p-2 border">Amount</th>
          </tr></thead>
          <tbody>${data.map(r => `
            <tr>
              <td class="p-2 border text-center break-words">${esc(r.code || "No Code")}</td>
              <td class="p-2 border text-center break-words">${esc(r.description?.trim() || r.code || "N/A")}</td>
              <td class="p-2 border text-center font-mono">${esc(fmt(r.amount))}</td>
            </tr>`).join("")}
          </tbody>
        </table>
      </div>`;
  } else {
    tbl.innerHTML = data.map((g, i) => `
      <div class="mb-4 border rounded overflow-hidden shadow">
        <button class="w-full text-left px-4 py-2 bg-gray-100 font-bold hover:bg-gray-200 text-sm" data-act="vaTogGrp" data-args="${actArgs(`va-ig-${i}`)}">${esc(g.code)} (${esc(g.transactions?.length || 0)} transactions)</button>
        <div id="va-ig-${esc(i)}" class="hidden px-4 py-2">
          <table class="w-full border-collapse text-xs"><thead><tr>
            <th class="border px-2 py-1 bg-gray-200">Date</th>
            <th class="border px-2 py-1 bg-gray-200">Phone (Name)</th>
            <th class="border px-2 py-1 bg-gray-200 text-right">Amount</th>
            <th class="border px-2 py-1 bg-gray-200">Comment</th>
          </tr></thead>
          <tbody>${(g.transactions || []).map(t => `<tr class="border-t">
            <td class="border px-2 py-1">${esc(fmtDate(t.date))}</td>
            <td class="border px-2 py-1" style="word-break:break-all">${esc(t.phoneno_name || "")}</td>
            <td class="border px-2 py-1 text-right font-mono">${esc(fmt(t.amount))}</td>
            <td class="border px-2 py-1">${esc(t.comment || "")}</td>
          </tr>`).join("")}</tbody></table>
        </div>
      </div>`).join("");
  }
}

async function vaIncDrill(i, desc) {
  const row = document.getElementById(`va-id-${i}`), cont = document.getElementById(`va-idc-${i}`);
  if (!row) return; if (!row.classList.contains("hidden")) { row.classList.add("hidden"); return; }
  row.classList.remove("hidden");
  const tbl = document.getElementById("vaIncTable"), s = tbl.dataset.start || "", e = tbl.dataset.end || "";
  try {
    const data = await (await fetch(`/admin/ocda-income-analysis?start=${s}&end=${e}&mode=detail&code=${encodeURIComponent(desc)}`)).json();
    if (!data.length || !data[0]?.transactions?.length) { cont.innerHTML = '<span class="text-gray-400">No detail.</span>'; return; }
    cont.innerHTML = `<table class="w-full border-collapse mt-1"><thead><tr class="bg-gray-200"><th class="border px-2 py-1 text-left">Date</th><th class="border px-2 py-1 text-left">Phone (Name)</th><th class="border px-2 py-1 text-right">Amount</th></tr></thead><tbody>${data[0].transactions.map(t => `<tr class="border-t"><td class="border px-2 py-1">${esc(fmtDate(t.date))}</td><td class="border px-2 py-1">${esc(t.phoneno_name || "")}</td><td class="border px-2 py-1 text-right font-mono">${esc(fmt(t.amount))}</td></tr>`).join("")}</tbody></table>`;
  } catch (e) { cont.innerHTML = '<span class="text-red-400">Failed.</span>'; }
}

function vaTogGrp(id) { const el = document.getElementById(id); if (el) el.classList.toggle("hidden"); }

document.addEventListener("DOMContentLoaded", vaLoadDropdowns);

// ===== PAYMENT SCHEDULE (VIEWADMIN) =====
const VA_MONTH_NAMES = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

async function vaLoadPsDropdown() {
  try {
    const data = await (await fetch("/admin/incomeclass")).json();
    const sel = document.getElementById("vaPsRemark");
    if (!sel) return;
    // Clear all options except the first "All Classifications"
    while (sel.options.length > 1) sel.remove(1);
    data.forEach(item => {
      const opt = document.createElement("option");
      opt.value = item.incomedesc;
      opt.textContent = item.incomedesc;
      sel.appendChild(opt);
    });
  } catch (e) { console.error("VA PS dropdown error:", e); }
}

async function vaLoadPaymentSchedule() {
  const fromMonth = document.getElementById("vaPsFromMonth").value;
  const fromYear = document.getElementById("vaPsFromYear").value;
  const toMonth = document.getElementById("vaPsToMonth").value;
  const toYear = document.getElementById("vaPsToYear").value;
  const remarkSel = document.getElementById("vaPsRemark");
  const remark = remarkSel.value;
  const remarkLabel = remark === "ALL"
    ? "All Income"
    : remarkSel.options[remarkSel.selectedIndex].text;
  const result = document.getElementById("vaPsResult");

  if (!fromYear || !toYear) { vaAlert("Please enter both From Year and To Year", "warning"); return; }

  result.innerHTML = '<p class="text-gray-400 text-sm p-4">Generating report...</p>';

  try {
    const params = new URLSearchParams({ fromMonth, fromYear, toMonth, toYear, remark });
    const res = await fetch(`/admin/payment-schedule?${params}`);
    const data = await res.json();
    if (!res.ok) { result.innerHTML = `<p class="text-red-500 p-4">${esc(data.message)}</p>`; return; }
    if (!data.members.length) { result.innerHTML = '<p class="text-gray-500 p-4">No records found.</p>'; return; }
    result.innerHTML = vaBuildPsTable(data, remarkLabel);
  } catch (e) {
    result.innerHTML = '<p class="text-red-500 p-4">Server error.</p>';
  }
}

function vaBuildPsTable(data, remarkLabel) {
  const { columns, members, grandTotal } = data;
  const fmtAmt = n => n ? `₦${parseFloat(n).toLocaleString("en-NG", { minimumFractionDigits: 2 })}` : "";
  const spansTwoYears = columns.some(c => c.year !== columns[0].year);
  const colHdrs = columns.map(c => spansTwoYears
    ? `${esc(VA_MONTH_NAMES[c.month - 1])}<br><span style="font-size:10px;font-weight:normal">${esc(c.year)}</span>`
    : VA_MONTH_NAMES[c.month - 1]);

  // FIX 1: Income label instead of MONTHS
  const incomeLabel = (remarkLabel && remarkLabel !== "ALL") ? remarkLabel : "All Income";
  const colW = Math.max(65, Math.floor(700 / columns.length));

  return `
    <style>
      .va-ps table {
        border-collapse: collapse;
        width: 100%;
        font-family: Arial, sans-serif;
        font-size: 12px;
      }

      .va-ps td, .va-ps th {
        border: 1px solid #555;
        padding: 4px 7px;
      }

      .va-ps th {
        font-weight: bold;
        text-align: center;
        background: #fff;
      }

      .va-ps .amt { text-align: right; }
      .va-ps .sn { text-align: center; font-weight: bold; }
      .va-ps .nm { font-weight: bold; white-space: nowrap; }
      .va-ps .tot { text-align: right; font-weight: bold; }

      /* GRAND TOTAL styling */
      .va-ps .grand-label {
        font-weight: bold;
      }

      .va-ps .grand-value {
        text-align: right;
        font-weight: bold;
      }

      /* Prevent row breaking in print */
      thead { display: table-header-group; }
      tfoot { display: table-row-group; }
      tr { page-break-inside: avoid; }
    </style>

    <div class="va-ps" id="vaPsPrintArea">
      <table>
        
        <thead>
          <tr>
            <th rowspan="2">SN</th>
            <th rowspan="2">NAMES</th>
            <th colspan="${esc(columns.length)}">${esc(incomeLabel)}</th>
            <th rowspan="2">TOTAL</th>
          </tr>
          <tr>
            ${colHdrs.map(h => `<th style="min-width:65px">${h}</th>`).join("")}
          </tr>
        </thead>

        <tbody>
          ${members.map((m, i) => `
            <tr>
              <td class="sn">${esc(i + 1)}</td>
              <td class="nm">${esc(m.fullname)}</td>
              ${m.monthly.map(a => `<td class="amt">${esc(fmtAmt(a))}</td>`).join("")}
              <td class="tot">${esc(fmtAmt(m.total))}</td>
            </tr>
          `).join("")}
        </tbody>

        <tfoot>
          <tr>
            <!-- Span everything except TOTAL column -->
            <td class="grand-label" colspan="${esc(2 + columns.length)}">
              GRAND TOTAL
            </td>

            <!-- Perfectly aligned under TOTAL -->
            <td class="grand-value">
              ${esc(fmtAmt(grandTotal))}
            </td>
          </tr>
        </tfoot>

      </table>
    </div>
  `;
}

function vaPrintPaymentSchedule() {
  const el = document.getElementById("vaPsPrintArea");
  if (!el) { vaAlert("Generate the report first", "warning"); return; }
  const w = window.open("","","width=1100,height=800");
  w.document.write(`<html><head><title>Payment Schedule</title>
    <style>
      @page {
      size: A4 landscape;
      margin: 10mm 8mm;
    }
    tfoot {
      display: table-row-group;
    }
    * { box-sizing: border-box; }      
    body{font-family:Arial,sans-serif;font-size:12px;padding:20px}
    table{border-collapse:collapse;width:100%}td,th{border:1px solid #555;padding:5px 8px}
    th{font-weight:bold;text-align:center}.amt{text-align:right}.tot{text-align:right;font-weight:bold}
    .sn{text-align:center;font-weight:bold}.nm{font-weight:bold;white-space:nowrap}
    .gr{text-align:right;font-weight:bold;border:none}@media print{body{padding:0}}</style>
    </head><body>${el.outerHTML}</body></html>`);
  w.document.close(); w.focus(); w.print();
}

// Wire up tab click to load dropdown
document.querySelectorAll(".tab-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    if (btn.dataset.tab === "payment-schedule-tab") vaLoadPsDropdown();
  });
});
  
// Branded PDF downloads for every view-only report
function vaPdf(btn, kind) {
  const v = (id) => document.getElementById(id)?.value || "";
  const tasks = {
    enquiry: () => {
      const f = document.getElementById("vaEnquiryForm");
      const type = f.enquiryType.value;
      return OCDAReports.enquiry({ type, param: v(`va-enquiry-${type}`) || "ALL", mode: f.detail.checked ? "detail" : "summary", start: f.start.value, end: f.end.value });
    },
    ledger: () => OCDAReports.memberLedger({ start: v("vaLedgerStart"), end: v("vaLedgerEnd") }),
    summary: () => OCDAReports.monthlySummary(),
    final: () => OCDAReports.finalAccount({ from: v("vaFinalFrom"), to: v("vaFinalTo") }),
    expenses: () => { const f = document.getElementById("vaExpForm"); return OCDAReports.expensesAnalysis({ mode: f.mode.value, start: f.start.value, end: f.end.value, code: f.code.value || "ALL" }); },
    income: () => { const f = document.getElementById("vaIncForm"); return OCDAReports.incomeAnalysis({ mode: f.mode.value, start: f.start.value, end: f.end.value, code: f.code.value || "ALL" }); },
    schedule: () => {
      const sel = document.getElementById("vaPsRemark");
      return OCDAReports.paymentSchedule({ fromMonth: v("vaPsFromMonth"), fromYear: v("vaPsFromYear"), toMonth: v("vaPsToMonth"), toYear: v("vaPsToYear"), remark: sel.value, remarkLabel: sel.options[sel.selectedIndex]?.text });
    },
  };
  OCDAPDF.run(btn, tasks[kind], (m) => vaAlert(m, "warning"));
}
  