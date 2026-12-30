/* Super administrators: the audit trail. */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  let page = 1;
  const day = (v, plus) => { const d = new Date(v + "T00:00:00"); d.setDate(d.getDate() + plus); return d.toISOString(); };
  const note = (text, bad) => { $("auditNote").textContent = text; $("auditNote").className = "text-sm mb-2 " + (bad ? "text-red-600" : "text-green-600"); };

  async function load() {
    const q = new URLSearchParams({ page });
    if ($("auditSearch").value.trim()) q.set("search", $("auditSearch").value.trim());
    if ($("auditFrom").value) q.set("from", day($("auditFrom").value, 0));
    if ($("auditTo").value) q.set("to", day($("auditTo").value, 1));
    const res = await fetch("/admin/audit?" + q);
    if (!res.ok) return note("The audit trail couldn't be read.", true);
    const d = await res.json();
    $("auditRows").replaceChildren(...d.rows.map((r) => {
      const tr = document.createElement("tr");
      tr.className = "border-t";
      const add = (v) => { const td = document.createElement("td"); td.className = "p-2"; td.append(v ?? ""); tr.append(td); };
      [new Date(r.at).toLocaleString("en-GB"), r.actor, r.actor_role, r.action, r.status == null ? "started" : String(r.status), r.ip].forEach(add);
      const x = document.createElement("details"), s = document.createElement("summary"), p = document.createElement("div");
      s.textContent = "Show"; p.className = "break-words"; p.style.maxWidth = "360px"; p.textContent = [r.target, r.detail].filter(Boolean).join(" — ");
      x.append(s, p); add(x);
      return tr;
    }));
    const pages = Math.max(1, Math.ceil(d.total / d.limit));
    $("auditPage").textContent = d.total ? `Page ${page} of ${pages} (${d.total} entries)` : "No entries match.";
    $("auditPrev").disabled = page <= 1; $("auditNext").disabled = page >= pages;
  }
  $("auditForm").addEventListener("submit", (e) => { e.preventDefault(); page = 1; load(); });
  $("auditPrev").addEventListener("click", () => { page--; load(); });
  $("auditNext").addEventListener("click", () => { page++; load(); });
  $("auditCheck").addEventListener("click", async () => {
    note("Checking…");
    const v = await (await fetch("/admin/audit/verify")).json();
    if (!v.ok) note(`Problem found: ${v.problem || v.message}`, true);
    else note(`Intact: ${v.checked} entries checked.${v.locked ? "" : " The database doesn't block changes to it: tell your technical team."}`, !v.locked);
  });
  document.querySelector('[data-tab="audit-section"]').addEventListener("click", () => { page = 1; load(); });
})();
