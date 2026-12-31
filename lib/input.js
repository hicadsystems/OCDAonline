// Input rules shared by every route.

/** Trimmed text, or "" for anything that isn't text or a number. MySQL treats
 *  the number 0 as equal to any word, so raw JSON values must not reach a query. */
const text = (v) => (typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : "");

const PHONE_RE = /^(\+234|234|0)[789][01]\d{8}$/;
const normalisePhone = (p) => text(p).replace(/\s+/g, "");
/** The other ways the same mobile number is written: 080…, 23480…, +23480… */
function phoneVariants(p) {
  const n = normalisePhone(p);
  if (!PHONE_RE.test(n)) return [n];
  const local = n.replace(/^(\+?234|0)/, "");
  return [`0${local}`, `234${local}`, `+234${local}`];
}

const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;
const isEmail = (v) => v.length <= 100 && EMAIL_RE.test(v);
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(new Date(v));
/** Personal details: no markup, no control characters, sensible length. */
const isPlain = (v, max = 100) => v.length <= max && !/[<>\u0000-\u001f]/.test(v);

module.exports = { text, PHONE_RE, normalisePhone, phoneVariants, isEmail, isDate, isPlain };
