// Cloudflare Worker: Telegram bot for the India DBT Cash Transfer Intelligence dashboard (free, no paid APIs).
// Scans Bing News RSS (English + Hindi) and PIB RSS for new Indian DBT cash schemes,
// scores relevance, drops political/rally noise, dedupes across sources, tags state & Airtel circle,
// and delivers rich alert cards with Add / Ignore / Read inline actions + persistent menu keyboard.
// Secrets: BOT_TOKEN, WEBHOOK_SECRET. Vars: APP_URL, ALLOWED_IDS.
import KNOWN from "./known-schemes.json" with { type: "json" };
import KNOWN_META from "./known-meta.json" with { type: "json" };
import KNOWN_RICH from "./known-rich.json" with { type: "json" };

const FEEDS = [
  ...[
    "launches yojana women monthly DBT",
    '"new scheme" farmers cash transfer',
    "DBT scheme launched beneficiaries India",
    "new pension scheme launched state cabinet",
    "scholarship scheme launched students DBT",
    'yojana "financial assistance" CM announces',
  ].map((q) => `https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&qft=interval%3d%227%22&setlang=en-in&cc=IN`),
  ...[
    "नई योजना शुरू महिलाओं खाते में",
    "नई योजना लॉन्च किसानों डीबीटी",
    "नई पेंशन योजना शुरू राज्य",
    "छात्रवृत्ति योजना शुरू खाते में रुपये",
  ].map((q) => `https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&qft=interval%3d%227%22&setlang=hi-in&cc=IN`),
  "https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3",
];

// Words too generic to uniquely identify a scheme on their own.
const GENERIC = new Set((
  "mukhyamantri mukh mantri chief minister yojana yojna scheme schemes nidhi samman pension pensions " +
  "social security welfare formerly state central bharosa assistance kisan krishak mahila women annual monthly " +
  "national economic college marriage integrated post matric pre matric financial delhi old age destitute " +
  "widow disability others housing scholarship scholarships grain cash instead girls students farmers aid " +
  "fund gram rural urban families heads empowerment through shgs programme news india unclear"
).split(" "));

// Words too common in headlines to drive cross-source deduplication.
const DEDUPE_STOP = new Set([
  ...GENERIC,
  "launch", "launches", "launched", "new", "announces", "announced", "unveils", "unveiled",
  "introduces", "introduced", "approves", "approved", "starts", "begins", "govt", "government",
  "cabinet", "crore", "lakh", "rupees", "beneficiaries", "eligible", "under", "with", "from",
  "into", "bank", "account", "accounts", "direct", "benefit", "transfer", "india", "indian",
  "योजना", "नई", "नया", "शुरू", "लॉन्च", "घोषणा", "शुभारंभ", "सरकार", "राज्य", "खाते", "रुपये", "करोड़", "लाख", "महिला", "किसान",
]);

const DEFAULT_SETTINGS = {
  alertsEnabled: true,
  alertHour: 9, // 8, 9, or 10 AM IST
  muteUnclear: false,
};

const CIRCLES = [
  { id: "ap", label: "AP" },
  { id: "as", label: "Assam" },
  { id: "bh", label: "Bihar & Jharkhand" },
  { id: "dl", label: "Delhi" },
  { id: "gj", label: "Gujarat" },
  { id: "hr", label: "Haryana" },
  { id: "hp", label: "HP" },
  { id: "jk", label: "J&K" },
  { id: "ka", label: "Karnataka" },
  { id: "kl", label: "Kerala" },
  { id: "ko", label: "Kolkata" },
  { id: "mp", label: "MP & CG" },
  { id: "mh", label: "Maharashtra & Goa" },
  { id: "mu", label: "Mumbai" },
  { id: "ne", label: "North East" },
  { id: "od", label: "Odisha" },
  { id: "pb", label: "Punjab" },
  { id: "rj", label: "Rajasthan" },
  { id: "tn", label: "Tamil Nadu" },
  { id: "up", label: "UP East / UP West" },
  { id: "wb", label: "West Bengal" },
  { id: "all", label: "All circles" },
];
const CIRCLE_BY_ID = Object.fromEntries(CIRCLES.map((c) => [c.id, c]));

// State / UT regex -> [stateName, circleId, circleLabel]
const STATES = [
  [/andhra|आंध्र/i, "Andhra Pradesh", "ap", "AP"],
  [/telangana|तेलंगाना/i, "Telangana", "ap", "AP"],
  [/assam|असम/i, "Assam", "as", "Assam"],
  [/bihar|बिहार/i, "Bihar", "bh", "Bihar & Jharkhand"],
  [/jharkhand|झारखंड/i, "Jharkhand", "bh", "Bihar & Jharkhand"],
  [/delhi|दिल्ली/i, "Delhi", "dl", "Delhi"],
  [/gujarat|गुजरात|dadra|daman|diu/i, "Gujarat", "gj", "Gujarat"],
  [/haryana|हरियाणा/i, "Haryana", "hr", "Haryana"],
  [/himachal|हिमाचल|sukhu/i, "Himachal Pradesh", "hp", "HP"],
  [/ladakh|लद्दाख/i, "Ladakh", "jk", "J&K"],
  [/kashmir|jammu|कश्मीर|जम्मू|\bJ&K\b/i, "J&K", "jk", "J&K"],
  [/karnataka|कर्नाटक|bengaluru/i, "Karnataka", "ka", "Karnataka"],
  [/kerala|केरल|lakshadweep/i, "Kerala", "kl", "Kerala"],
  [/kolkata|कोलकाता/i, "Kolkata", "ko", "Kolkata"],
  [/bengal|बंगाल|mamata|andaman/i, "West Bengal", "wb", "West Bengal"],
  [/madhya pradesh|मध्य प्रदेश|mohan yadav/i, "Madhya Pradesh", "mp", "MP & CG"],
  [/chhattisgarh|छत्तीसगढ़/i, "Chhattisgarh", "mp", "MP & CG"],
  [/mumbai|मुंबई/i, "Mumbai", "mu", "Mumbai"],
  [/maharashtra|महाराष्ट्र|fadnavis/i, "Maharashtra", "mh", "Maharashtra & Goa"],
  [/\bgoa\b|गोवा/i, "Goa", "mh", "Maharashtra & Goa"],
  [/odisha|ओडिशा/i, "Odisha", "od", "Odisha"],
  [/chandigarh|चंडीगढ़/i, "Chandigarh", "pb", "Punjab"],
  [/punjab|पंजाब|\bmann\b/i, "Punjab", "pb", "Punjab"],
  [/rajasthan|राजस्थान/i, "Rajasthan", "rj", "Rajasthan"],
  [/puducherry|pondicherry|पुडुचेरी/i, "Puducherry", "tn", "Tamil Nadu"],
  [/tamil|तमिल|chennai/i, "Tamil Nadu", "tn", "Tamil Nadu"],
  [/uttarakhand|उत्तराखंड/i, "Uttarakhand", "up", "UP East / UP West"],
  [/uttar pradesh|यूपी|उत्तर प्रदेश|yogi|योगी/i, "Uttar Pradesh", "up", "UP East / UP West"],
  [/sikkim|सिक्किम/i, "Sikkim", "ne", "North East"],
  [/tripura|त्रिपुरा/i, "Tripura", "ne", "North East"],
  [/manipur|मणिपुर/i, "Manipur", "ne", "North East"],
  [/mizoram|मिजोरम/i, "Mizoram", "ne", "North East"],
  [/meghalaya|मेघालय/i, "Meghalaya", "ne", "North East"],
  [/nagaland|नागालैंड/i, "Nagaland", "ne", "North East"],
  [/arunachal|अरुणाचल/i, "Arunachal Pradesh", "ne", "North East"],
];

const STATE_WORDS = new Set(
  STATES.flatMap(([, s, , c]) =>
    `${s} ${c}`.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length >= 3)
  )
);

// Hindi & English proper aliases of known schemes already on the dashboard.
const HINDI_KNOWN = /कमल ?योजना|लाडली|लाड़ली|लाडकी|लाडो|महतारी|मैया ?सम्मान|सुभद्रा|गृह ?लक्ष्मी|लक्ष्मीर|अन्नपूर्णा|किसान सम्मान|पीएम[- ]?किसान|पीएम किसान|मावां ?धीयां|बैणी|ओरुनोदोई|सुखी परिवार|प्यारी बहना|आसरा|अन्नदाता|रायथु|रयथु|चेयुथा|इंदिरम्मा|नमो शेतकरी|नमो लक्ष्मी|कन्या सुमंगला|मातृ वंदना|जननी सुरक्षा|मनरेगा|उज्ज्वला|नंदा गौरा|पालनहार|युवा निधि|पुधुमाई|मगलिर|कलैगनार|सर्वजन पेंशन|निजुत मोइना|तल्लिकी|आडाबिड्डा|गृह आधार/;

const KNOWN_ALIASES_RE = /\b(pm[- ]?kisan|pmmvy|matru vandana|janani suraksha|pmay[- ]?g|pahal|ujjwala|mgnrega|vb[- ]?g ram g|subhadra|ladli behna|ladli laxmi|ladki bahin|lado lakshmi|lado protsahan|mahtari vandan|maiya samman|gruha lakshmi|lakshmir bhandar|namo shetkari|namo lakshmi|namo saraswati|kanya sumangala|kanya suraksha|rythu bharosa|ntr bharosa|annadata sukhibhava|indiramma|cheyutha|orunodoi|nijut moina|pudhumai penn|kalaignar magalir|madhippumigu magalir|nanda gaura|palanhar|yuva nidhi|sthree suraksha|thalliki vandanam|aadabidda|griha aadhar|cm[- ]?kisan|krishak unna?ti|krishak bandhu|atal krishak|sarvjan pension|ignoaps|nsap|mawan dheeyan|baini[- ]?bhuli|cm[- ]?kamal|kamal yojana)\b/i;

// Scoring & noise filters
const STRONG_LAUNCH_RE = /\b(launch(?:es|ed)?|roll(?:s|ed)?\s+out|introduc(?:e|es|ed)|unveil(?:s|ed)?|inaugurat(?:e|es|ed)|flag(?:s|ged)?\s+off|cabinet\s+(?:nod|approves?|clears?)|approv(?:e|es|ed)\s+(?:new\s+|₹|rs\.?|scheme|yojana|pension|scholarship|cash|monthly)|announc(?:e|es|ed)\s+new)\b|शुभारंभ|लॉन्च|नई योजना|योजना शुरू|योजना की घोषणा|कैबिनेट मंजूरी|आवेदन शुरू/i;
const SOFT_NEW_RE = /\b(new|announc(?:e|es|ed)|approv(?:e|es|ed)|clears?|sanctions?|notifies?|begins|starts?)\b|नई|नया|शुरू|घोषणा|मंजूरी/i;
const CASH_RE = /\b(dbt|direct benefit transfer|direct cash|cash transfer|cash assistance|cash aid|cash support|cash benefit|cash grant|financial assistance|financial support|monthly assistance|monthly aid|monthly support|monthly benefit|monthly payout|allowance|stipend|honorarium|scholarship|pension|instal?ment|bank account)\b|डीबीटी|खाते में|आर्थिक सहायता|नकद|पेंशन|छात्रवृत्ति|किस्त|मानदेय|प्रोत्साहन राशि/i;
const MONEY_RE = /(?:₹\s*\d|rs\.?\s*\d|inr\s*\d|\d[\d,]*\s*(?:रुपये|रुपए|rupees))/i;
const SCHEME_WORD_RE = /\b(yojana|yojna|scheme|nidhi|samman|bharosa|abhiyan)\b|योजना|निधि|सम्मान|अभियान/i;
const AUDIENCE_RE = /\b(women|mahila|widow|girl|daughter|farmer|kisan|krishak|student|youth|elderly|senior citizen|divyang|disabled|unemployed)\b|महिला|किसान|छात्र|छात्रा|बुजुर्ग|विधवा|दिव्यांग|बेरोजगार/i;

const NOISE_RE = /\b(rally|rallies|slams?|hits?\s+out|attacks?|accuses?|alleges?|allegations?|scam|protest|dharna|boycott|walkout|row over|war of words|slugfest|trade charges|bjp vs|congress vs|aap vs|tmc vs|election campaign|poll promise|poll plank|manifesto|vote bank|freebie|revdi|mutual fund|stock market|share price|sensex|nifty|ipo|crypto|loan waiver|credit card|insurance premium|toll tax|petrol|diesel|ipl|cricket|box office|trailer|cyber fraud|fake message|how to check|status check|savings? scheme|savings account|fixed deposit|\bfd\b|recurring deposit|post office|pnb|sbi|hdfc|icici|bank of baroda|e-?kyc update|last date|investment|investors?|projects? (?:approved|sanctioned)|infrastructure|pli)\b|रैली|जनसभा|हमला|निशाना साधा|पलटवार|घोटाला|आरोप|प्रदर्शन|धरना|चुनावी वादा|घोषणापत्र|सियासी|वोट बैंक|मुफ्तखोरी|रेवड़ी|कैसे चेक करें|अंतिम तिथि|निवेश|प्रोजेक्ट मंजूर|परियोजनाएं|सेविंग|बचत योजना|एफडी|पोस्ट ऑफिस|बैंक ने|पीएनबी|एसबीआई/i;

const OLD_INSTALMENT_RE = /\b\d+(?:st|nd|rd|th)\s+instal?ment\b|\b\d+(?:वीं|वी)\s+किस्त\b/i;

const NAME_RE = /((?:[A-Z][\w'’-]*\s+){1,5}(?:Yojana|Yojna|Scheme|Abhiyan|Nidhi|Pension|Scholarship))|([ऀ-ॿ]+(?:\s+[ऀ-ॿ]+){0,5}\s+(?:योजना|निधि|पेंशन))/;
const LEADING_VERB_RE = /^(?:(?:[A-Z][a-z]+\s+){0,2}(?:CM|PM|Govt|Government|Cabinet|Centre|Center|State|Minister|Union|India)\s+)?(?:launches?|unveils?|introduces?|approves?|announces?|clears?|starts?|begins?|rolls?\s+out|new)\s+/i;
const LEADING_HI_RE = /^(?:[\u0900-\u097F]+\s+){0,3}?(?:में|की|का|के)\s+(?:शुरू हुई|लॉन्च हुई|नई|नया|नये)?\s*|^(?:शुरू हुई|लॉन्च हुई|नई|नया)\s+/;

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, OPTIONS",
  "access-control-allow-headers": "content-type",
  "content-type": "application/json",
};

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const unxml = (s) =>
  String(s ?? "")
    .replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();

const allowedIds = (env) =>
  (env.ALLOWED_IDS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

const istNowInfo = (ts = Date.now()) => {
  const d = new Date(ts + 330 * 60 * 1000);
  return {
    hour: d.getUTCHours(),
    day: d.getUTCDay(), // 1 = Monday
    date: d.toISOString().slice(0, 10),
  };
};

const words = (s) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !GENERIC.has(w) && !STATE_WORDS.has(w));

function buildKnownMatchers(names) {
  const pairs = [];
  for (const raw of names) {
    const base = typeof raw === "string" ? raw : raw?.name || "";
    const parts = [
      base.split("(")[0],
      ...(base.match(/\(([^)]*)\)/g) || []).filter((a) => !/^\([A-Z]{2,3}-/.test(a)),
    ];
    for (const part of parts) {
      const w = words(part);
      if (w.length >= 2) pairs.push(w.slice(0, 2));
      else if (w.length === 1 && w[0].length >= 6) pairs.push(w);
    }
  }
  return pairs;
}

function matchesTokenPairs(pairs, text) {
  const tokens = new Set(
    String(text ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, " ")
      .split(/\s+/)
      .filter(Boolean)
  );
  return pairs.some((k) => k.every((w) => tokens.has(w)));
}

function normalizeUrl(link) {
  let out = String(link || "").trim();
  if (out.includes("bing.com/news/apiclick")) {
    try {
      const parsed = new URL(out);
      out = parsed.searchParams.get("url") || parsed.searchParams.get("u") || out;
    } catch {}
  }
  try {
    const u = new URL(out);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return u.toString();
  } catch {
    return "";
  }
}

// "UP"/"MP" only as capitals: "Up To Rs 36,000" must not mean Uttar Pradesh
const ABBR_STATE = [[/\bUP\b/, "Uttar Pradesh"], [/\bMP\b/, "Madhya Pradesh"]];
function placeOf(t) {
  for (const [re, state, circleId, circle] of STATES) {
    if (re.test(t)) return { state, circleId, circle };
  }
  for (const [re, name] of ABBR_STATE) {
    const row = re.test(t) && STATES.find((r) => r[1] === name);
    if (row) return { state: row[1], circleId: row[2], circle: row[3] };
  }
  return { state: "India / unclear", circleId: "all", circle: "All circles" };
}

function cleanHeadline(raw) {
  const collapsed = String(raw || "")
    .replace(/\s+/g, " ")
    .replace(/\s+(?:-|–|\|)\s+[^-|–]+$/, "")
    .trim();
  return collapsed.length > 140 ? collapsed.slice(0, 139).trimEnd() + "…" : collapsed;
}

function extractAmount(headline) {
  const s = String(headline || "");
  const matches = [];
  const patterns = [
    /(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d+)?)\s*(crore|cr|lakh|lakhs)?(?:\s*(?:\/|per)?\s*(month|monthly|yr|year|annum|annually|one[- ]time))?/gi,
    /([\d,]+(?:\.\d+)?)\s*(करोड़|लाख)?\s*(?:रुपये|रुपए|rupees)(?:\s*(प्रतिमाह|हर महीने|मासिक|सालाना))?/gi,
  ];
  for (const re of patterns) {
    for (const m of s.matchAll(re)) {
      const num = m[1];
      const scale = (m[2] || "").toLowerCase();
      const cadenceRaw = (m[3] || "").toLowerCase();
      let cadence = "";
      if (/month|माह|महीने|मासिक/.test(cadenceRaw)) cadence = "/month";
      else if (/yr|year|annum|साल/.test(cadenceRaw)) cadence = "/year";
      const isMacro = /^(crore|cr|करोड़)$/i.test(scale);
      const scaleText = scale ? ` ${scale === "करोड़" ? "crore" : scale === "लाख" ? "lakh" : scale.toLowerCase()}` : "";
      matches.push({ text: `₹${num}${scaleText}${cadence}`, isMacro });
    }
  }
  if (!matches.length) return null;
  // Prefer beneficiary payout figure over macro budget outlay.
  return (matches.find((m) => !m.isMacro) || matches[0]).text;
}

function extractSchemeName(title, place) {
  const m = String(title || "").match(NAME_RE);
  if (m) {
    let candidate = (m[1] || m[2] || "").trim();
    candidate = candidate.replace(LEADING_VERB_RE, "").replace(LEADING_HI_RE, "").trim();
    candidate = candidate.replace(/^[^\w\u0900-\u097F]+/, "").trim();
    // Reject Hindi fragments that are not a real name ("लिए शुरू की नई योजना")
    const vague = /^(लिए|के|की|का|ने|से|में|को|और|शुरू|नई|नया|एक)\s/.test(candidate) || /^(?:[\u0900-\u097F]+\s+){0,3}नई\s+योजना$/.test(candidate);
    if (vague) return `New DBT scheme · ${place.state}`;
    if (candidate.length >= 5) return candidate.slice(0, 70);
  }
  const fallback = String(title || "").split(/[:|,–-]/)[0].trim();
  if (fallback.length >= 8 && fallback.length <= 65) return fallback;
  return `New DBT scheme · ${place.state}`;
}

function scoreHeadline(title) {
  const t = String(title || "");
  if (NOISE_RE.test(t)) return { score: -10, ok: false, isNoise: true, reason: "noise" };

  const hasStrongLaunch = STRONG_LAUNCH_RE.test(t);
  const hasSoftNew = SOFT_NEW_RE.test(t);
  const hasLaunch = hasStrongLaunch || hasSoftNew;
  const hasCash = CASH_RE.test(t);
  const hasMoney = MONEY_RE.test(t);
  const hasScheme = SCHEME_WORD_RE.test(t);
  const hasAudience = AUDIENCE_RE.test(t);

  // Drop routine existing-instalment updates unless explicitly launching a new scheme.
  if (OLD_INSTALMENT_RE.test(t) && !hasStrongLaunch) {
    return { score: 0, ok: false, isNoise: true, reason: "routine-instalment" };
  }

  let score = 0;
  if (hasStrongLaunch) score += 3;
  else if (hasSoftNew) score += 1;
  if (hasCash) score += 3;
  if (hasMoney) score += 2;
  if (hasScheme) score += 2;
  if (hasAudience) score += 1;

  const ok = score >= 5 && hasLaunch && (hasCash || (hasScheme && (hasMoney || hasAudience)));
  return { score, ok, isNoise: false, reason: ok ? "matched" : "low-score" };
}

function storyTokens(text) {
  return new Set(
    String(text || "")
      .toLowerCase()
      .replace(/[^a-z0-9\u0900-\u097F ]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !DEDUPE_STOP.has(w) && !STATE_WORDS.has(w))
  );
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

// "₹4,000", "4,000 रुपये", "Rs 4000/year" -> "4000"
const amtDigits = (x) => (String(x || "").match(/\d[\d,]*/) || [""])[0].replace(/,/g, "");
function isSameStory(a, b) {
  const sameOrUnclearState =
    a.state === b.state || a.state === "India / unclear" || b.state === "India / unclear";
  if (!sameOrUnclearState) return false;

  // Same explicit scheme name words
  const nameOverlap = jaccard(a.nameTokens, b.nameTokens);
  if (a.nameTokens.size > 0 && b.nameTokens.size > 0 && nameOverlap >= 0.5) return true;

  // High headline token overlap
  let shared = 0;
  for (const tok of a.tokens) if (b.tokens.has(tok)) shared++;
  if (shared >= 2 || jaccard(a.tokens, b.tokens) >= 0.35) return true;

  // Same concrete state + exact rupee figure + same target audience
  if (
    (a.state !== "India / unclear" || b.state !== "India / unclear") &&
    (amtDigits(a.amount) === amtDigits(b.amount) || !amtDigits(a.amount) || !amtDigits(b.amount)) &&
    a.audience &&
    a.audience === b.audience
  ) {
    return true;
  }
  return false;
}

function isIgnoredItem(title, name, headlineKey, ignoredList) {
  for (const entry of ignoredList) {
    if (typeof entry === "string") {
      const legacyWords = words(entry);
      if (legacyWords.length >= 2 && matchesTokenPairs([legacyWords.slice(0, 2)], `${title} ${name}`)) return true;
      if (legacyWords.length === 1 && legacyWords[0].length >= 6 && matchesTokenPairs([legacyWords], `${title} ${name}`)) return true;
      continue;
    }
    if (entry?.headlineKey && entry.headlineKey === headlineKey) return true;
    const entryWords = words(entry?.name || "");
    if (entryWords.length >= 2 && matchesTokenPairs([entryWords.slice(0, 2)], `${title} ${name}`)) return true;
    if (entryWords.length === 1 && entryWords[0].length >= 6 && matchesTokenPairs([entryWords], `${title} ${name}`)) return true;
  }
  return false;
}

function isKnownScheme(title, name, knownPairs, addedList, ignoredList, headlineKey) {
  if (HINDI_KNOWN.test(title) || HINDI_KNOWN.test(name)) return true;
  if (KNOWN_ALIASES_RE.test(title) || KNOWN_ALIASES_RE.test(name)) return true;
  if (matchesTokenPairs(knownPairs, `${title} ${name}`)) return true;
  const addedPairs = buildKnownMatchers(addedList);
  if (matchesTokenPairs(addedPairs, `${title} ${name}`)) return true;
  if (isIgnoredItem(title, name, headlineKey, ignoredList)) return true;
  return false;
}

function replyKeyboard(rows, placeholder = "Choose an option below…") {
  return {
    keyboard: rows,
    resize_keyboard: true,
    is_persistent: true,
    input_field_placeholder: placeholder,
  };
}

function mainKeyboard(appUrl) {
  const dashBtn = appUrl
    ? { text: "📊 Dashboard", web_app: { url: appUrl } }
    : { text: "📊 Dashboard" };
  return replyKeyboard(
    [
      [{ text: "🔎 Check now" }, { text: "🆕 Latest" }],
      [{ text: "🗺️ By state" }, { text: "📌 Saved" }],
      [dashBtn, { text: "⚙️ Settings" }],
    ],
    "Tap a menu button or send /check, /recent, /help…"
  );
}

function alertActionKeyboard(batch) {
  const rows = batch.slice(0, 10).map((b) => [
    { text: `✅ Add #${b.num}` },
    { text: `❌ Ignore #${b.num}` },
  ]);
  rows.push([{ text: "🏠 Menu" }]);
  return replyKeyboard(rows, "Tap ✅ Add #N, ❌ Ignore #N, or 🏠 Menu");
}

function circlesKeyboard(recentAlerts) {
  const counts = {};
  for (const a of recentAlerts) {
    const cid = a.circleId || "all";
    counts[cid] = (counts[cid] || 0) + 1;
  }
  const rows = [];
  for (let i = 0; i < CIRCLES.length; i += 2) {
    rows.push(
      CIRCLES.slice(i, i + 2).map((c) => ({
        text: counts[c.id] ? `${c.label} (${counts[c.id]})` : c.label,
      }))
    );
  }
  rows.push([{ text: "🏠 Menu" }]);
  return replyKeyboard(rows, "Tap an Airtel circle or 🏠 Menu");
}

function settingsKeyboard(s) {
  return replyKeyboard(
    [
      [{ text: s.alertsEnabled ? "🔔 Alerts: ON" : "🔕 Alerts: OFF" }],
      [
        { text: s.alertHour === 8 ? "8 AM ✅" : "8 AM" },
        { text: s.alertHour === 9 ? "9 AM ✅" : "9 AM" },
        { text: s.alertHour === 10 ? "10 AM ✅" : "10 AM" },
      ],
      [{ text: s.muteUnclear ? "🌫️ Unclear state: Muted" : "🌫️ Unclear state: Shown" }],
      [{ text: "🏠 Menu" }],
    ],
    "Tap a setting to update or 🏠 Menu"
  );
}

function formatAlertCard(g, num) {
  const prefix = num ? `#${num} · ` : "";
  const lines = [
    `🆕 <b>${prefix}${esc(g.name)}</b>`,
    `${esc(g.headline)}`,
    "",
    `📍 ${esc(g.state)}  ·  📶 Airtel: ${esc(g.circle)}`,
  ];
  if (g.amount) lines.push(`💰 ${esc(g.amount)}`);
  if (g.links?.length) {
    lines.push(`📰 ${g.links.map((l) => `<a href="${esc(l.url)}">${esc(l.src)}</a>`).join(" · ")}`);
  }
  return lines.join("\n");
}

async function getSettings(env, chatId) {
  const raw = await env.CHATS.get(`settings:${chatId}`);
  if (!raw) return { ...DEFAULT_SETTINGS };
  try {
    const parsed = JSON.parse(raw);
    return {
      alertsEnabled: parsed.alertsEnabled !== false,
      alertHour: [8, 9, 10].includes(Number(parsed.alertHour)) ? Number(parsed.alertHour) : 9,
      muteUnclear: Boolean(parsed.muteUnclear),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function formatSettingsText(s) {
  return [
    "⚙️ <b>Bot Settings</b>",
    "",
    `• <b>Daily alerts:</b> ${s.alertsEnabled ? "🔔 ON (daily scan)" : "🔕 OFF (paused)"}`,
    `• <b>Alert time:</b> 🕘 ${s.alertHour}:00 AM IST`,
    `• <b>Unclear-state news:</b> ${s.muteUnclear ? "🌫️ Muted (India / unclear skipped)" : "🔊 Shown"}`,
    "",
    "Use the keyboard below to update any option or tap <b>🏠 Menu</b>.",
  ].join("\n");
}

function formatCircleAlertsText(circleId, recentAlerts) {
  const c = CIRCLE_BY_ID[circleId] || { id: circleId, label: circleId };
  const matches = recentAlerts
    .filter((a) => (a.circleId || "all") === circleId)
    .slice(-10)
    .reverse();
  if (!matches.length) {
    return `📶 <b>Airtel Circle: ${esc(c.label)}</b>\n\nNo recent DBT scheme alerts recorded for this circle yet. Pick another circle below or tap <b>🏠 Menu</b>.`;
  }
  const badge = (st) => (st === "added" ? "✅" : st === "ignored" ? "❌" : "🆕");
  const lines = matches.map((a) => {
    const url = a.links?.[0]?.url || a.link;
    const title = url ? `<a href="${esc(url)}">${esc(a.name)}</a>` : `<b>${esc(a.name)}</b>`;
    const meta = [esc(a.state), a.amount ? esc(a.amount) : null, a.date].filter(Boolean).join(" · ");
    return `${badge(a.status)} ${title}\n    ${meta}`;
  });
  return `📶 <b>Airtel Circle: ${esc(c.label)}</b> (${matches.length} recent)\n\n${lines.join("\n\n")}`;
}

function formatLatestList(recentAlerts) {
  const list = recentAlerts.slice(-10).reverse();
  if (!list.length) {
    return "🆕 <b>Latest Scheme Alerts</b>\n\nNo alerts spotted yet. Tap <b>🔎 Check now</b> to scan the news.";
  }
  const badge = (st) => (st === "added" ? "✅" : st === "ignored" ? "❌" : "🆕");
  const lines = list.map((a) => {
    const url = a.links?.[0]?.url || a.link;
    const title = url ? `<a href="${esc(url)}">${esc(a.name)}</a>` : `<b>${esc(a.name)}</b>`;
    const meta = [esc(a.state), `📶 ${esc(a.circle)}`, a.amount ? esc(a.amount) : null, a.date]
      .filter(Boolean)
      .join(" · ");
    return `${badge(a.status)} ${title}\n    ${meta}`;
  });
  return `🆕 <b>Latest Scheme Alerts</b> (last ${list.length})\n\n${lines.join("\n\n")}`;
}

function formatSavedList(added) {
  const list = added.slice(-10).reverse();
  if (!list.length) {
    return "📌 <b>Saved Schemes</b>\n\nYou haven't added any schemes yet. Run <b>🔎 Check now</b> and tap <b>✅ Add #N</b> on an alert.";
  }
  const lines = list.map((s) => {
    const meta = [esc(s.state), `📶 ${esc(s.circle)}`, s.amount ? esc(s.amount) : null, s.date]
      .filter(Boolean)
      .join(" · ");
    return `• <a href="${esc(s.link)}">${esc(s.name)}</a>\n  ${meta}`;
  });
  return `📌 <b>Saved Schemes</b> (${added.length} total, latest ${list.length})\n\n${lines.join("\n\n")}`;
}

function welcomeText() {
  return [
    "👋 <b>Welcome to India DBT Intelligence</b>",
    "",
    "I monitor Indian news (Bing News English + Hindi + PIB) for newly launched <b>DBT cash schemes</b> — women, farmers, pensions, and students — and tag each alert with its state and <b>Airtel circle</b>.",
    "",
    "• <b>✅ Add #N</b> sends a scheme to your live DBT dashboard",
    "• <b>❌ Ignore #N</b> mutes it so it won't alert again",
    "• <b>🗺️ By state</b> filters recent alerts by Airtel circle",
    "• <b>⚙️ Settings</b> controls daily timing (8 / 9 / 10 AM) &amp; filters",
    "",
    "Use the menu buttons below anytime 👇",
  ].join("\n");
}

function helpText() {
  return [
    "ℹ️ <b>DBT Bot Commands &amp; Menu</b>",
    "",
    "<b>Menu buttons:</b>",
    "• <b>🔎 Check now</b> (/check) — scan news feeds right now",
    "• <b>🆕 Latest</b> (/latest) — last 10 alerts spotted by the bot",
    "• <b>🗺️ By state</b> (/states) — browse alerts by Airtel circle",
    "• <b>📌 Saved</b> (/recent) — schemes you added to dashboard",
    "• <b>📊 Dashboard</b> — open India DBT Intelligence web app",
    "• <b>⚙️ Settings</b> (/settings) — daily schedule &amp; state filters",
  ].join("\n");
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      try {
        const now = istNowInfo(event?.scheduledTime || Date.now());
        const chats = allowedIds(env);
        const dueChats = [];
        const settingsByChat = {};
        for (const c of chats) {
          const s = await getSettings(env, c);
          settingsByChat[c] = s;
          if (s.alertsEnabled && s.alertHour === now.hour) dueChats.push(c);
        }
        if (!dueChats.length) return;

        await checkNews(env, { targetChats: dueChats, settingsByChat, isScheduled: true });

        if (now.day === 1) {
          for (const c of dueChats) {
            const last = await env.CHATS.get(`weekly:last:${c}`);
            if (last !== now.date) {
              await weeklySummary(env, c);
              await env.CHATS.put(`weekly:last:${c}`, now.date, { expirationTtl: 60 * 60 * 24 * 14 });
            }
          }
        }
      } catch (e) {
        for (const c of allowedIds(env)) {
          await tg(env, "sendMessage", {
            chat_id: c,
            text: `⚠️ Today's scheme check failed: ${e.message || e}`,
          });
        }
      }
    })());
  },

  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS" && url.pathname === "/schemes.json") {
      return new Response(null, { status: 204, headers: CORS });
    }
    if (url.pathname === "/schemes.json") {
      return new Response((await env.CHATS.get("schemes:added")) || "[]", { headers: CORS });
    }
    if (url.pathname === "/setup" || url.pathname === "/health") {
      if (url.searchParams.get("key") !== env.WEBHOOK_SECRET) {
        return new Response("forbidden", { status: 403 });
      }
      if (url.pathname === "/health") {
        const me = await (await tg(env, "getMe", {})).json();
        const wh = await (await tg(env, "getWebhookInfo", {})).json();
        const feeds = await Promise.all(
          FEEDS.map(async (u) => {
            try {
              const r = await fetch(u, { headers: { "user-agent": "Mozilla/5.0" } });
              const t = await r.text();
              return [r.status, (t.match(/<item>/g) || []).length];
            } catch (e) {
              return [String(e.message)];
            }
          })
        );
        return new Response(
          JSON.stringify({
            feeds,
            token_ok: me.ok,
            bot: me.result?.username,
            pending: wh.result?.pending_update_count,
            last_error: wh.result?.last_error_message,
            webhook: wh.result?.url,
          }),
          { headers: CORS }
        );
      }
      const r = await tg(env, "setWebhook", {
        url: `${url.origin}/webhook`,
        secret_token: env.WEBHOOK_SECRET,
        allowed_updates: ["message", "callback_query"],
      });
      if (env.APP_URL) {
        await tg(env, "setChatMenuButton", {
          menu_button: { type: "web_app", text: "Open app", web_app: { url: env.APP_URL } },
        });
      }
      await tg(env, "setMyCommands", {
        commands: [
          { command: "start", description: "Open menu & quick guide" },
          { command: "check", description: "Check news for new schemes now" },
          { command: "latest", description: "Latest scheme alerts spotted" },
          { command: "states", description: "Browse alerts by Airtel circle" },
          { command: "recent", description: "Schemes saved to dashboard" },
          { command: "settings", description: "Daily alert schedule & filters" },
          { command: "help", description: "Commands & how this bot works" },
        ],
      });
      return new Response(await r.text());
    }
    if (url.pathname !== "/webhook" || req.method !== "POST") return new Response("ok");
    if (req.headers.get("x-telegram-bot-api-secret-token") !== env.WEBHOOK_SECRET) {
      return new Response("forbidden", { status: 403 });
    }
    const update = await req.json();
    if (update.callback_query) {
      // Harmless answer for any legacy inline buttons in older messages.
      ctx.waitUntil(
        tg(env, "answerCallbackQuery", {
          callback_query_id: update.callback_query.id,
          text: "Use the menu below",
        })
      );
    } else if (update.message) {
      ctx.waitUntil(onMessage(update.message, env));
    }
    return new Response("ok");
  },
};

async function tg(env, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await r.clone().json().catch(() => ({}));
  console.log(`tg ${method} ${j.ok ? "ok" : "FAILED " + (j.description || r.status)}`);
  return r;
}

function matchCircleByText(rawText) {
  const cleaned = String(rawText || "")
    .trim()
    .replace(/\s*\(\d+\)\s*$/, "")
    .trim()
    .toLowerCase();
  if (!cleaned) return null;
  return CIRCLES.find((c) => c.label.toLowerCase() === cleaned) || null;
}

function matchAction(rawText) {
  const t = String(rawText || "").trim();
  const cmd = t.split(/[\s@]/)[0].toLowerCase();
  const low = t.toLowerCase();

  if (cmd === "/start") return { type: "start" };
  if (cmd === "/help") return { type: "help" };
  if (cmd === "/menu" || /^(?:🏠\s*)?menu$/i.test(t)) return { type: "menu" };

  let m = t.match(/^(?:✅\s*)?add\s*#?(\d+)\b/i);
  if (m) return { type: "alert_add", num: Number(m[1]) };
  m = t.match(/^(?:❌\s*)?ignore\s*#?(\d+)\b/i);
  if (m) return { type: "alert_ign", num: Number(m[1]) };

  if (/^(?:🔔|🔕)?\s*alerts\s*:\s*(?:on|off)$/i.test(t)) return { type: "set_toggle_alerts" };
  m = t.match(/^(8|9|10)\s*am(?:\s*✅)?$/i);
  if (m) return { type: "set_hour", hour: Number(m[1]) };
  if (/^(?:🌫️|🔊|🔇)?\s*unclear\s*state(?:\s*:\s*(?:shown|muted))?$/i.test(t)) return { type: "set_toggle_unclear" };

  if (cmd === "/check" || /check\s*now/.test(low)) return { type: "check" };
  if (cmd === "/latest" || /\blatest\b/.test(low)) return { type: "latest" };
  if (cmd === "/states" || cmd === "/circles" || /by\s*state/.test(low)) return { type: "states" };
  if (cmd === "/recent" || cmd === "/saved" || /\bsaved\b/.test(low)) return { type: "saved" };
  if (cmd === "/settings" || /\bsettings\b/.test(low)) return { type: "settings" };
  if (/dashboard/.test(low)) return { type: "dashboard" };

  const circle = matchCircleByText(t);
  if (circle) return { type: "circle", circle };

  return { type: "unknown" };
}

async function onMessage(msg, env) {
  const chat_id = msg.chat.id;
  const send = (text, extra = {}) =>
    tg(env, "sendMessage", {
      chat_id,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      ...extra,
    });

  if (!allowedIds(env).includes(String(msg.from?.id))) {
    return send(`Sorry, this bot is private. Your Telegram id is ${msg.from?.id}.`);
  }

  if (msg.web_app_data?.data) {
    return send(`📥 Received from Mini App:\n<code>${esc(msg.web_app_data.data)}</code>`, {
      reply_markup: mainKeyboard(env.APP_URL),
    });
  }

  const act = matchAction(msg.text);

  if (act.type === "start") {
    return send(welcomeText(), { reply_markup: mainKeyboard(env.APP_URL) });
  }
  if (act.type === "menu") {
    return send("🏠 <b>Main menu</b> — choose an option below.", {
      reply_markup: mainKeyboard(env.APP_URL),
    });
  }
  if (act.type === "help") {
    return send(helpText(), { reply_markup: mainKeyboard(env.APP_URL) });
  }

  if (act.type === "check") {
    await send("🔎 Checking Bing News (EN + HI) &amp; PIB — AI is reading the headlines, about 20 seconds…");
    const settings = await getSettings(env, chat_id);
    const { sent, muted, batch } = await checkNews(env, {
      onlyChat: chat_id,
      settingsByChat: { [chat_id]: settings },
      quick: true,
    });
    if (sent === 0) {
      const note = muted ? ` (${muted} unclear-state item${muted > 1 ? "s" : ""} muted per ⚙️ Settings.)` : "";
      return send(`✅ Nothing new since the last check.${note}`, {
        reply_markup: mainKeyboard(env.APP_URL),
      });
    }
    const mutedNote = muted ? ` · ${muted} unclear-state muted` : "";
    return send(
      `✅ Done: <b>${sent}</b> new scheme${sent > 1 ? "s" : ""} above${mutedNote}. Tap an action below:`,
      { reply_markup: alertActionKeyboard(batch) }
    );
  }

  if (act.type === "alert_add" || act.type === "alert_ign") {
    const batch = JSON.parse((await env.CHATS.get(`batch:${chat_id}`)) || "[]");
    const entry = batch.find((b) => b.num === act.num);
    if (!entry) {
      return send(`⚠️ Alert #${act.num} is not in the active list.`, {
        reply_markup: batch.length ? alertActionKeyboard(batch) : mainKeyboard(env.APP_URL),
      });
    }
    const item = JSON.parse((await env.CHATS.get(`pending:${entry.id}`)) || "null");
    const remaining = batch.filter((b) => b.num !== act.num);
    await env.CHATS.put(`batch:${chat_id}`, JSON.stringify(remaining));
    const nextMarkup = remaining.length ? alertActionKeyboard(remaining) : mainKeyboard(env.APP_URL);

    if (!item) {
      return send(`⚠️ Alert #${act.num} has expired.`, { reply_markup: nextMarkup });
    }

    const recent = JSON.parse((await env.CHATS.get("alerts:recent")) || "[]");
    const idx = recent.findIndex((a) => a.id === entry.id);
    let replyText;

    if (act.type === "alert_add") {
      const added = JSON.parse((await env.CHATS.get("schemes:added")) || "[]");
      if (!added.some((s) => s.id === entry.id)) {
        added.push({
          id: entry.id,
          name: item.name,
          state: item.state,
          circle: item.circle,
          link: item.links?.[0]?.url || "",
          headline: item.headline,
          amount: item.amount || null,
          date: istNowInfo().date,
        });
      }
      await env.CHATS.put("schemes:added", JSON.stringify(added));
      if (idx !== -1) recent[idx].status = "added";
      replyText = `✅ Added <b>${esc(item.name)}</b> (#${act.num}) to dashboard.`;
    } else {
      const ignored = JSON.parse((await env.CHATS.get("schemes:ignored")) || "[]");
      ignored.push({ name: item.name, headlineKey: item.headlineKey || "" });
      await env.CHATS.put("schemes:ignored", JSON.stringify(ignored.slice(-500)));
      if (idx !== -1) recent[idx].status = "ignored";
      replyText = `❌ Ignored <b>${esc(item.name)}</b> (#${act.num}) — won't alert about this again.`;
    }

    if (idx !== -1) await env.CHATS.put("alerts:recent", JSON.stringify(recent.slice(-100)));
    await env.CHATS.delete(`pending:${entry.id}`);
    return send(replyText, { reply_markup: nextMarkup });
  }

  if (act.type === "latest") {
    const recent = JSON.parse((await env.CHATS.get("alerts:recent")) || "[]");
    return send(formatLatestList(recent), { reply_markup: mainKeyboard(env.APP_URL) });
  }

  if (act.type === "states") {
    const recent = JSON.parse((await env.CHATS.get("alerts:recent")) || "[]");
    return send(
      `🗺️ <b>Browse Alerts by Airtel Circle</b>\n\nPick a circle from the keyboard below${recent.length ? ` (${recent.length} recent tracked)` : ""}:`,
      { reply_markup: circlesKeyboard(recent) }
    );
  }

  if (act.type === "circle") {
    const recent = JSON.parse((await env.CHATS.get("alerts:recent")) || "[]");
    return send(formatCircleAlertsText(act.circle.id, recent), {
      reply_markup: circlesKeyboard(recent),
    });
  }

  if (act.type === "saved") {
    const added = JSON.parse((await env.CHATS.get("schemes:added")) || "[]");
    return send(formatSavedList(added), { reply_markup: mainKeyboard(env.APP_URL) });
  }

  if (act.type === "settings") {
    const s = await getSettings(env, chat_id);
    return send(formatSettingsText(s), { reply_markup: settingsKeyboard(s) });
  }

  if (act.type === "set_toggle_alerts" || act.type === "set_hour" || act.type === "set_toggle_unclear") {
    const current = await getSettings(env, chat_id);
    let confirmation;
    if (act.type === "set_toggle_alerts") {
      current.alertsEnabled = !current.alertsEnabled;
      confirmation = current.alertsEnabled ? "🔔 Daily alerts turned ON." : "🔕 Daily alerts turned OFF.";
    } else if (act.type === "set_hour") {
      current.alertHour = act.hour;
      confirmation = `🕘 Daily alert time set to ${act.hour}:00 AM IST.`;
    } else {
      current.muteUnclear = !current.muteUnclear;
      confirmation = current.muteUnclear
        ? "🌫️ Unclear-state news muted."
        : "🌫️ Unclear-state news shown.";
    }
    await env.CHATS.put(`settings:${chat_id}`, JSON.stringify(current));
    return send(confirmation, { reply_markup: settingsKeyboard(current) });
  }

  if (act.type === "dashboard") {
    return send(
      env.APP_URL
        ? `📊 Open the live DBT dashboard here: <a href="${esc(env.APP_URL)}">India DBT Intelligence</a>`
        : "📊 Dashboard URL is not configured yet.",
      { reply_markup: mainKeyboard(env.APP_URL) }
    );
  }

  return send(helpText(), { reply_markup: mainKeyboard(env.APP_URL) });
}

// ---------------------------------------------------------------------------
// Free AI screening via Cloudflare Workers AI (account is on the FREE plan:
// it cannot be billed; over the 10k neurons/day allowance, calls just fail).
// Extra safety: our own daily cap well under the free allowance.
// ---------------------------------------------------------------------------
const AI_MODELS = ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/openai/gpt-oss-120b"];
const AI_DAILY_NEURON_CAP = 5000; // free plan allows 10,000/day; we stop at half. A check uses ~450.
const AI_CHUNK = 80;

function aiSystemPrompt() {
  const plain = KNOWN.map((n) => String(n).replace(/\s*\([A-Z]{1,3}-[A-Z0-9-]+\)$/, ""));
  const known = [...KNOWN_RICH, ...plain.filter((p) => !KNOWN_RICH.some((r) => r.startsWith(p.slice(0, 20))))];
  return `You screen Indian news headlines for an analyst tracking government DIRECT BENEFIT TRANSFER (DBT) cash schemes (money paid into people's bank accounts: women, farmers, pensions, students, scholarships).
For EVERY headline give a verdict:
- "NEW": a government scheme or cash benefit that is NOT on the KNOWN list and is being launched, approved, announced, planned, or opening applications.
- "KNOWN": about a scheme on the KNOWN list (any spelling, Hindi or English, nickname, instalment, registration guide, politics about it).
- "NO": anything else (bank products, accident compensation, loans, infrastructure, investment, politics, ceremonies, foreign news).
If a headline does not name the scheme but describes one for the same state and audience as a KNOWN scheme (e.g. "UP CM's new scheme for women" when [UP, Women] is known), answer KNOWN.
A plan, proposal or budget provision for a NEW cash benefit counts as NEW.
KNOWN list (name [state, audience]): ${known.join("; ")}
Output ONLY JSON: {"v":[{"i":0,"verdict":"NO"}, ...]} with one entry per headline. For NEW also add "name" (English), "state" (Indian state or "Central"), "amount" (e.g. "₹4,000/year" or "").`;
}

// A vague headline ("CM's new scheme for women": no real name, amount or specific benefit) in a
// state+audience that already has a known scheme is almost always about that known scheme.
const STATE_CODES = { AP: "Andhra Pradesh", AS: "Assam", BR: "Bihar", CG: "Chhattisgarh", DL: "Delhi", GA: "Goa", GJ: "Gujarat", HR: "Haryana", HP: "Himachal Pradesh", JH: "Jharkhand", JK: "J&K", KA: "Karnataka", KL: "Kerala", MP: "Madhya Pradesh", MH: "Maharashtra", OD: "Odisha", OR: "Odisha", PB: "Punjab", RJ: "Rajasthan", SK: "Sikkim", TN: "Tamil Nadu", TS: "Telangana", TG: "Telangana", UP: "Uttar Pradesh", UK: "Uttarakhand", UT: "Uttarakhand", WB: "West Bengal", MN: "Manipur", ML: "Meghalaya", MZ: "Mizoram", NL: "Nagaland", TR: "Tripura", AR: "Arunachal Pradesh", PY: "Puducherry" };
const KNOWN_STATE_AUD = new Set(KNOWN_META.filter(([c]) => c !== "ALL").map(([c, cat]) => `${STATE_CODES[c] || c}|${cat}`));
const AUD_RULES = [["Women", /women|woman|mahila|behna|bahin|महिला|बहन|बेटी/i], ["Farmer", /farmer|kisan|किसान|अन्नदाता/i], ["Student", /student|scholar|छात्र|विद्यार्थी/i], ["Pension", /pension|elderly|senior|पेंशन|वृद्ध|बुजुर्ग/i]];
const SPECIFIC_BENEFIT_RE = /incentive|scholarship|stipend|allowance|bonus|pension|छात्रवृत्ति|प्रोत्साहन|भत्ता/i;
function isVagueKnownStory(headline, state) {
  if (SPECIFIC_BENEFIT_RE.test(headline)) return false;
  const nm = extractSchemeName(headline, { state });
  if (NAME_RE.test(headline) && !nm.startsWith("New DBT scheme")) return false;
  return AUD_RULES.some(([cat, re]) => re.test(headline) && KNOWN_STATE_AUD.has(`${state}|${cat}`));
}

const aiKey = () => `ai:neurons:${istNowInfo().date}`;
async function aiBudgetLeft(env) {
  return AI_DAILY_NEURON_CAP - parseFloat((await env.CHATS.get(aiKey())) || "0");
}
async function aiSpend(env, neurons) {
  const used = parseFloat((await env.CHATS.get(aiKey())) || "0") + neurons;
  await env.CHATS.put(aiKey(), String(Math.round(used)), { expirationTtl: 60 * 60 * 48 });
}

function aiText(res) {
  if (!res) return "";
  if (typeof res.response === "string") return res.response;
  if (res.response && typeof res.response === "object") return JSON.stringify(res.response);
  if (Array.isArray(res.output)) {
    return res.output.flatMap((o) => o.content || []).filter((c) => c.type === "output_text").map((c) => c.text).join("");
  }
  return "";
}

async function aiRun(env, model, system, user, timeoutMs) {
  const input = model.includes("gpt-oss")
    ? { instructions: system, input: user, reasoning: { effort: "low" } }
    : { messages: [{ role: "system", content: system }, { role: "user", content: user }], max_tokens: 3000, temperature: 0 };
  const res = await Promise.race([
    env.AI.run(model, input),
    new Promise((_, rej) => setTimeout(() => rej(new Error("AI timeout")), timeoutMs)),
  ]);
  const neurons = Number(res?.usage?.neurons) || 250; // estimate if the model doesn't report it
  const txt = aiText(res);
  const json = JSON.parse(txt.slice(txt.indexOf("{"), txt.lastIndexOf("}") + 1));
  return { v: Array.isArray(json.v) ? json.v : [], neurons };
}

// Returns { verdicts: Map(headline -> {name,state,amount}) } or null (AI unavailable / capped).
async function aiClassify(env, headlines, { quick = false } = {}) {
  if (!env.AI || !headlines.length) return headlines.length ? null : { verdicts: new Map() };
  // Jobs: llama reads all headlines at once; gpt-oss (slower) gets small batches in parallel
  // so it finishes inside the ~25s a manual check has.
  const jobs = [];
  for (const model of AI_MODELS) {
    const size = model.includes("gpt-oss") ? 20 : AI_CHUNK;
    for (let i = 0; i < headlines.length; i += size) jobs.push({ model, chunk: headlines.slice(i, i + size) });
  }
  const left = await aiBudgetLeft(env);
  if (left < 600 * 2) {
    console.log(`ai: daily cap reached (${Math.round(AI_DAILY_NEURON_CAP - left)} used), using keyword rules`);
    return null;
  }
  const system = aiSystemPrompt();
  const verdicts = new Map();
  let okCalls = 0;
  let spent = 0;
  const runs = await Promise.allSettled(jobs.map((j) =>
    aiRun(env, j.model, system, j.chunk.map((h, i) => `${i}. ${h}`).join("\n"), quick ? 22000 : 90000)));
  runs.forEach((r, k) => {
    const { model, chunk } = jobs[k];
    if (r.status !== "fulfilled") { console.log(`ai: ${model} failed: ${r.reason?.message || r.reason}`); return; }
    okCalls++;
    spent += r.value.neurons;
    for (const x of r.value.v) {
      if (x && x.verdict === "NEW" && Number.isInteger(x.i) && chunk[x.i] && !verdicts.has(chunk[x.i])) {
        verdicts.set(chunk[x.i], { name: x.name || "", state: x.state || "", amount: x.amount || "" });
      }
    }
  });
  spent += (jobs.length - okCalls) * 100; // failed calls may still be billed: count an estimate
  await aiSpend(env, spent);
  if (!okCalls) return null; // every AI call failed -> keyword fallback
  console.log(`ai: ${verdicts.size} NEW of ${headlines.length} headlines (${okCalls}/${jobs.length} calls ok)`);
  return { verdicts };
}

async function checkNews(env, opts = {}) {
  const onlyChat = typeof opts === "string" || typeof opts === "number" ? opts : opts.onlyChat;
  const chats = opts.targetChats || (onlyChat ? [onlyChat] : allowedIds(env));
  const settingsByChat = opts.settingsByChat || {};
  for (const c of chats) {
    if (!settingsByChat[c]) settingsByChat[c] = await getSettings(env, c);
  }

  const seen = new Set(JSON.parse((await env.CHATS.get("news:seen")) || "[]"));
  const added = JSON.parse((await env.CHATS.get("schemes:added")) || "[]");
  const ignored = JSON.parse((await env.CHATS.get("schemes:ignored")) || "[]");
  const recent = JSON.parse((await env.CHATS.get("alerts:recent")) || "[]");
  const knownPairs = buildKnownMatchers(KNOWN);

  const results = await Promise.allSettled(
    FEEDS.map((u) => fetch(u, { headers: { "user-agent": "Mozilla/5.0" } }).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.text();
    }))
  );
  if (results.every((r) => r.status === "rejected")) {
    throw new Error("could not reach any news source");
  }

  const candidates = [];
  const fresh = [];
  for (const r of results) {
    if (r.status !== "fulfilled") continue;
    for (const m of r.value.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
      const rawTitle = unxml((m[1].match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "");
      const rawLink = unxml((m[1].match(/<link>([\s\S]*?)<\/link>/) || [])[1] || "");
      const link = normalizeUrl(rawLink);
      if (!rawTitle || !link) continue;

      const rawSrc = unxml(
        (m[1].match(/<(?:source|News:Source)[^>]*>([\s\S]*?)<\/(?:source|News:Source)>/i) || [])[1] || ""
      );
      const src = rawSrc || (link.includes("pib.gov.in") ? "PIB" : new URL(link).hostname.replace(/^www\./, ""));

      const headline = cleanHeadline(rawTitle);
      const headlineKey = headline.toLowerCase().replace(/[^a-z0-9\u0900-\u097F]/g, "").slice(0, 80);
      if (!headlineKey || seen.has(headlineKey)) continue;
      seen.add(headlineKey);

      fresh.push({ headline, headlineKey, src, link });
    }
  }

  // AI screening (free Workers AI, capped). null => AI unavailable, fall back to keyword rules.
  const ai = await aiClassify(env, fresh.map((f) => f.headline), { quick: !!opts.quick });
  for (const f of fresh) {
    {
      const { headline, headlineKey, src, link } = f;
      let rel, place, name, amount;
      if (ai) {
        const v = ai.verdicts.get(headline);
        if (!v) continue;
        rel = { ok: true, score: 10 };
        place = /^(central|india|national|all india)$/i.test((v.state || "").trim())
          ? { state: "Central (all India)", circleId: "all", circle: "All circles" }
          : placeOf(`${v.state || ""} ${headline}`);
        name = (v.name || "").trim().slice(0, 70) || extractSchemeName(headline, place);
        amount = (v.amount || "").trim() || extractAmount(headline);
        if (NOISE_RE.test(headline)) continue;
        if (isVagueKnownStory(headline, place.state)) { console.log(`ai: skipped vague known-story: ${headline.slice(0, 60)}`); continue; }
      } else {
        rel = scoreHeadline(headline);
        if (!rel.ok) continue;
        place = placeOf(headline);
        name = extractSchemeName(headline, place);
        amount = extractAmount(headline);
      }
      if (isKnownScheme(headline, name, knownPairs, added, ignored, headlineKey)) continue;

      const audienceMatch = headline.match(AUDIENCE_RE);
      candidates.push({
        name,
        headline,
        headlineKey,
        amount,
        score: rel.score,
        audience: (AUD_RULES.find(([, re]) => re.test(headline)) || [audienceMatch ? audienceMatch[0].toLowerCase() : ""])[0],
        tokens: storyTokens(headline),
        nameTokens: storyTokens(name),
        links: [{ src: src.slice(0, 30), url: link }],
        ...place,
      });
    }
  }

  await env.CHATS.put("news:seen", JSON.stringify([...seen].slice(-5000)));

  candidates.sort((a, b) => b.score - a.score + (b.amount ? 1 : 0) - (a.amount ? 1 : 0));
  const groups = [];
  for (const cand of candidates) {
    const match = groups.find((g) => isSameStory(g, cand));
    if (match) {
      if (!match.amount && cand.amount) match.amount = cand.amount;
      if (match.state === "India / unclear" && cand.state !== "India / unclear") {
        const { state, circleId, circle } = cand;
        Object.assign(match, { state, circleId, circle });
      }
      if (match.state === "India / unclear" && cand.state !== "India / unclear") {
        match.state = cand.state;
        match.circleId = cand.circleId;
        match.circle = cand.circle;
      }
      for (const l of cand.links) {
        if (match.links.length < 3 && !match.links.some((x) => x.src.toLowerCase() === l.src.toLowerCase())) {
          match.links.push(l);
        }
      }
    } else {
      const alreadyRecent = recent.some((r) =>
        isSameStory(
          {
            state: r.state,
            amount: r.amount,
            audience: "",
            tokens: storyTokens(r.headline),
            nameTokens: storyTokens(r.name),
          },
          cand
        )
      );
      if (!alreadyRecent) groups.push(cand);
    }
  }

  const list = groups.slice(0, 10);
  const today = istNowInfo().date;
  const chatBatches = Object.fromEntries(chats.map((c) => [c, []]));
  let sentCount = 0;
  let mutedCount = 0;

  for (const g of list) {
    const deliveredChats = chats.filter((c) => {
      const s = settingsByChat[c] || DEFAULT_SETTINGS;
      return !(s.muteUnclear && g.state === "India / unclear");
    });
    if (!deliveredChats.length) {
      mutedCount++;
      continue;
    }

    const id = crypto.randomUUID().slice(0, 8);
    const record = {
      id,
      name: g.name,
      headline: g.headline,
      headlineKey: g.headlineKey,
      amount: g.amount,
      state: g.state,
      circleId: g.circleId,
      circle: g.circle,
      links: g.links,
      date: today,
      status: "pending",
      score: g.score,
    };
    await env.CHATS.put(`pending:${id}`, JSON.stringify(record), { expirationTtl: 60 * 60 * 24 * 30 });
    recent.push({
      id,
      name: g.name,
      headline: g.headline,
      amount: g.amount,
      state: g.state,
      circleId: g.circleId,
      circle: g.circle,
      links: g.links,
      date: today,
      status: "pending",
    });

    for (const c of deliveredChats) {
      const num = chatBatches[c].length + 1;
      chatBatches[c].push({ num, id });
      await tg(env, "sendMessage", {
        chat_id: c,
        text: formatAlertCard(record, num),
        parse_mode: "HTML",
        disable_web_page_preview: true,
      });
    }
    sentCount++;
  }

  if (sentCount > 0) {
    await env.CHATS.put("alerts:recent", JSON.stringify(recent.slice(-100)));
  }

  for (const c of chats) {
    if (chatBatches[c].length > 0) {
      await env.CHATS.put(`batch:${c}`, JSON.stringify(chatBatches[c]));
      if (opts.isScheduled) {
        await tg(env, "sendMessage", {
          chat_id: c,
          text: `📬 <b>Daily scan:</b> ${chatBatches[c].length} new scheme${chatBatches[c].length > 1 ? "s" : ""} above. Tap an action below:`,
          parse_mode: "HTML",
          reply_markup: alertActionKeyboard(chatBatches[c]),
        });
      }
    } else if (!opts.isScheduled) {
      await env.CHATS.put(`batch:${c}`, "[]");
    }
  }

  if (typeof opts === "string" || typeof opts === "number") return sentCount;
  return {
    sent: sentCount,
    muted: mutedCount,
    totalFound: list.length,
    batch: onlyChat ? chatBatches[onlyChat] || [] : [],
  };
}

async function weeklySummary(env, onlyChat) {
  const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
  const added = JSON.parse((await env.CHATS.get("schemes:added")) || "[]").filter((s) => s.date >= weekAgo);
  const text = added.length
    ? `📊 <b>Weekly summary</b>\n${added.length} new scheme${added.length > 1 ? "s" : ""} added this week:\n\n` +
      added
        .map((s) => `• <a href="${esc(s.link)}">${esc(s.name)}</a> · ${esc(s.circle)}${s.amount ? ` · ${esc(s.amount)}` : ""}`)
        .join("\n")
    : "📊 <b>Weekly summary</b>\nNo new schemes were added this week.";
  const targets = onlyChat ? [onlyChat] : allowedIds(env);
  for (const c of targets) {
    await tg(env, "sendMessage", {
      chat_id: c,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    });
  }
}

export {
  CIRCLES,
  DEFAULT_SETTINGS,
  FEEDS,
  alertActionKeyboard,
  circlesKeyboard,
  cleanHeadline,
  extractAmount,
  extractSchemeName,
  formatAlertCard,
  formatCircleAlertsText,
  formatLatestList,
  formatSavedList,
  formatSettingsText,
  isKnownScheme,
  mainKeyboard,
  matchAction,
  matchCircleByText,
  normalizeUrl,
  placeOf,
  scoreHeadline,
  settingsKeyboard,
};
