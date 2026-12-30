// In-memory limits for sign-in, sign-up and reset. A restart clears them.
//   rateLimit()  middleware, per network address
//   failures()   wrong tries on one account: per address, and from everywhere together
const MINUTE = 60 * 1000;
const TOO_MANY = "Too many attempts. Wait a few minutes and try again.";
const buckets = new Map();

/** One IPv6 customer holds a whole /64, so count it as one address. */
function addressOf(ip) {
  const s = String(ip || "?").replace(/^::ffff:/i, "");
  if (!s.includes(":")) return s;
  const [head, tail = ""] = s.split("::");
  const h = head ? head.split(":") : [], t = tail ? tail.split(":") : [];
  const full = s.includes("::") ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t] : h;
  return full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "").toLowerCase()).join(":") + "::/64";
}
// Behind a proxy that hides the real address everyone looks like 127.0.0.1:
// one shared limit would lock the whole association out. Account limits still apply.
const isLocal = (ip) => !ip || ip === "::1" || /^(::ffff:)?127\./.test(ip);

function bucket(key, windowMs) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset <= now) buckets.set(key, (b = { count: 0, reset: now + windowMs }));
  return b;
}
function refuse(res, reset, message) {
  res.set("Retry-After", String(Math.max(1, Math.ceil((reset - Date.now()) / 1000))));
  res.status(429).json({ code: "TOO_MANY", message: message || TOO_MANY });
}

let next = 0;
function rateLimit({ windowMs = 15 * MINUTE, max = 10, message, failuresOnly = false } = {}) {
  const id = `r${++next}`;
  return (req, res, go) => {
    if (isLocal(req.ip)) return go();
    const b = bucket(`${id}|${addressOf(req.ip)}`, windowMs);
    if (b.count >= max) return refuse(res, b.reset, message);
    b.count += 1; // counted before the answer, so tries sent together all count
    if (failuresOnly) res.on("finish", () => { if (res.statusCode < 400 || res.statusCode >= 500) b.count = Math.max(0, b.count - 1); });
    go();
  };
}

function failures({ windowMs = 15 * MINUTE, perAddress = 5, total = 30, totalWindowMs = 60 * MINUTE } = {}) {
  const id = `f${++next}`;
  const keys = (who, req) => [
    [`${id}|${who}|${addressOf(req.ip)}`, windowMs, perAddress],
    [`${id}|${who}`, totalWindowMs, total],
  ];
  return {
    /** Use up one try. False (already answered) when there are none left. */
    take(who, req, res) {
      const all = keys(who, req).map(([k, w, max]) => ({ b: bucket(k, w), max }));
      const full = all.find(({ b, max }) => b.count >= max);
      if (full) { refuse(res, full.b.reset); return false; }
      all.forEach(({ b }) => (b.count += 1));
      return true;
    },
    /** It was right after all: forget this address's wrong tries. */
    ok(who, req) {
      const [mine, all] = keys(who, req).map(([k]) => k);
      const a = buckets.get(mine), t = buckets.get(all);
      if (a && t) t.count = Math.max(0, t.count - a.count);
      buckets.delete(mine);
    },
    /** The password was changed: start again for everyone. */
    clear(who) { for (const k of buckets.keys()) if (k === `${id}|${who}` || k.startsWith(`${id}|${who}|`)) buckets.delete(k); },
  };
}

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of buckets) if (v.reset <= now) buckets.delete(k);
}, 10 * MINUTE).unref();

module.exports = { rateLimit, failures, addressOf };
