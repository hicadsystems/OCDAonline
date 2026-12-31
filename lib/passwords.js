// Password hashing and rules.
// Older accounts were stored in plain text; they are re-hashed the first time
// the owner signs in, or all at once with: node scripts/security.js hash-passwords
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const { phoneVariants } = require("./input");

const ROUNDS = 10;
const isHash = (value) => typeof value === "string" && /^\$2[aby]\$\d{2}\$/.test(value);
const hashPassword = (plain) => bcrypt.hash(String(plain), ROUNDS);

// Checked when there is no account or no hash, so every sign-in takes the same time.
const DUMMY = bcrypt.hash(crypto.randomBytes(16).toString("hex"), ROUNDS);
const digest = (s) => crypto.createHash("sha256").update(String(s)).digest();

/** @returns {Promise<{ ok: boolean, needsUpgrade: boolean }>} always costs one bcrypt check */
async function verifyPassword(plain, stored) {
  const given = typeof plain === "string" ? plain : "";
  if (isHash(stored)) return { ok: (await bcrypt.compare(given, stored)) && given !== "", needsUpgrade: false };
  await bcrypt.compare(given, await DUMMY);
  const ok = stored != null && stored !== "" && given !== "" && crypto.timingSafeEqual(digest(given), digest(stored));
  return { ok, needsUpgrade: ok };
}

// ---------------------------------------------------------------- rules
const COMMON = new Set(
  `password passw0rd password1 password12 password123 password1234 p@ssword p@ssw0rd p@ssword1 p@ssword123 pass pass123 pass1234 passcode
  admin admin1 admin12 admin123 admin1234 admin12345 administrator superadmin root user guest test test123 test1234 demo changeme default letmein welcome welcome1 welcome123 login secret master access
  qwerty qwerty1 qwerty12 qwerty123 qwerty1234 qwertyuiop asdfgh asdfghjkl zxcvbn zxcvbnm 1q2w3e 1q2w3e4r 1q2w3e4r5t 1qaz2wsx qazwsx abc123 abcd1234 a1b2c3 a1b2c3d4 abc12345
  iloveyou iloveyou1 loveyou love1234 sunshine princess dragon monkey football football1 baseball chelsea chelsea1 arsenal arsenal1 manutd liverpool barcelona superman batman
  jesus jesus1 jesus123 jesusislord jesuschrist jesuslovesme god godisgood godislove godsgrace godsfavour blessing blessing1 blessed favour grace mercy victory glory prayer emmanuel hallelujah
  nigeria nigeria1 nigeria123 naija lagos abuja ondo oyin oyinakoko oyin123 akoko ocda ocda1 ocda12 ocda123 ocda1234 ocda2024 ocda2025 ocda2026 member member1 member123
  112233 121212 123123 123321 1234321 123454321 131313 159753 147258 147258369 789456 789456123 987654 101010 202020 102030 11223344 12341234 12344321 696969 007007`.split(/\s+/),
);
const run = "01234567890123456789";
const back = [...run].reverse().join("");

/** Could a stranger guess this in a few tries? `who` = { phone, surname, names, dob, email }. */
function isGuessable(password, who = {}) {
  const p = String(password).toLowerCase().trim();
  if (!p || COMMON.has(p) || /^(.)\1*$/.test(p)) return true;
  if (/^\d+$/.test(p) && (p.length < 6 || run.includes(p) || back.includes(p))) return true;
  if ("abcdefghijklmnopqrstuvwxyz".includes(p)) return true;
  if (who.phone && phoneVariants(who.phone).some((v) => v === p || v.slice(-10) === p || v.slice(-6) === p || v.slice(-8) === p)) return true;
  const words = [who.surname, ...String(who.names || "").split(/\s+/), String(who.email || "").split("@")[0]]
    .map((w) => String(w || "").toLowerCase().trim()).filter((w) => w.length > 2);
  const bare = p.replace(/[^a-z]+$/, "");
  if (words.some((w) => bare === w && p.length - w.length <= 4)) return true;
  if (who.dob) {
    const d = new Date(who.dob);
    if (!isNaN(d)) {
      const two = (n) => String(n).padStart(2, "0");
      for (const shift of [0, 12]) { // a DATE can arrive a few hours either side of midnight
        const x = new Date(d.getTime() + shift * 3600e3);
        const [Y, M, D] = [String(x.getUTCFullYear()), two(x.getUTCMonth() + 1), two(x.getUTCDate())];
        if ([D + M + Y, M + D + Y, Y + M + D, D + M + Y.slice(2), M + D + Y.slice(2), Y.slice(2) + M + D].includes(p.replace(/[-/. ]/g, ""))) return true;
      }
    }
  }
  return false;
}

/** Why this can't be a new password, or null. */
function problemWith(password, { min = 8, who } = {}) {
  if (typeof password !== "string") return "Enter a password.";
  if (password.length < min) return `Use at least ${min} characters.`;
  if (Buffer.byteLength(password) > 72) return "Use at most 72 characters.";
  if (isGuessable(password, who)) return "That password is too easy to guess. Choose one without your name, phone number or a common word.";
  return null;
}

module.exports = { isHash, hashPassword, verifyPassword, isGuessable, problemWith, ADMIN_MIN: 10, MEMBER_MIN: 8 };
