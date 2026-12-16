// Cloudflare Worker: Telegram bot for the India DBT dashboard.
// Daily it scans Google News for new DBT cash scheme announcements and alerts allowed users.
// Secrets: BOT_TOKEN, WEBHOOK_SECRET. Vars: APP_URL, ALLOWED_IDS (comma-separated Telegram user ids).
import KNOWN from "./known-schemes.json";

const QUERIES = [
  'launches yojana women monthly',
  '"new scheme" farmers cash transfer',
  'DBT scheme launched beneficiaries',
  'pension scheme launched monthly state government',
  'students scholarship scheme launched DBT',
  'yojana "financial assistance" announced CM',
];
const GENERIC = new Set("mukhyamantri mukh mantri chief minister yojana yojna scheme schemes nidhi samman pension pensions social security welfare formerly state central bharosa assistance kisan krishak mahila women annual monthly".split(" "));
const words = (s) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length >= 4 && !GENERIC.has(w));
const KNOWN_KEYS = KNOWN.map((n) => words(n.replace(/\([^)]*\)$/, "")).slice(0, 2)).filter((k) => k.length);
const isKnown = (title) => { const t = " " + title.toLowerCase().replace(/[^a-z0-9 ]/g, " ") + " "; return KNOWN_KEYS.some((k) => k.every((w) => t.includes(w))); };
const SCHEME_HINT = /yojana|scheme|dbt|instal|₹|rs\.?\s?\d|crore|lakh|pension|scholarship|financial assistance/i;
const NEW_HINT = /launch|new|announc|introduc|unveil|roll(s|ed)? out|begins|start/i;

export default {
  async scheduled(event, env, ctx) { ctx.waitUntil(checkNews(env)); },
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const tg = (m, body) => fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${m}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    if (url.pathname === "/setup") {
      if (url.searchParams.get("key") !== env.WEBHOOK_SECRET) return new Response("forbidden", { status: 403 });
      const r = await tg("setWebhook", { url: `${url.origin}/webhook`, secret_token: env.WEBHOOK_SECRET });
      await tg("setChatMenuButton", { menu_button: { type: "web_app", text: "Open app", web_app: { url: env.APP_URL } } });
      return new Response(await r.text());
    }
    if (url.pathname !== "/webhook" || req.method !== "POST") return new Response("ok");
    if (req.headers.get("x-telegram-bot-api-secret-token") !== env.WEBHOOK_SECRET) return new Response("forbidden", { status: 403 });
    const msg = (await req.json()).message;
    if (msg) ctx.waitUntil(handle(msg, env, tg));
    return new Response("ok");
  },
};

async function handle(msg, env, tg) {
  const chat_id = msg.chat.id;
  const send = (text) => tg("sendMessage", { chat_id, text, disable_web_page_preview: true });
  const allowed = (env.ALLOWED_IDS || "").split(",").map((s) => s.trim());
  if (!allowed.includes(String(msg.from.id))) return send(`Sorry, this bot is private. Your Telegram id is ${msg.from.id}.`);
  if (msg.text === "/check") {
    await send("Checking the news for new schemes…");
    const n = await checkNews(env, chat_id);
    return n === 0 ? send("Nothing new since the last check.") : undefined;
  }
  return tg("sendMessage", { chat_id,
    text: "I send you an alert every morning (9 AM) when news mentions a new DBT cash scheme.\n\n/check – check right now\nOpen app – the DBT dashboard",
    reply_markup: { keyboard: [[{ text: "Open app", web_app: { url: env.APP_URL } }]], resize_keyboard: true } });
}

async function checkNews(env, onlyChat) {
  const chats = onlyChat ? [onlyChat] : (env.ALLOWED_IDS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const seen = new Set(JSON.parse((await env.CHATS.get("news:seen")) || "[]"));
  const found = new Map();
  for (const q of QUERIES) {
    const r = await fetch(`https://news.google.com/rss/search?q=${encodeURIComponent(q + " when:2d")}&hl=en-IN&gl=IN&ceid=IN:en`);
    const xml = await r.text();
    for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
      const title = (m[1].match(/<title>([\s\S]*?)<\/title>/) || [])[1]?.replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"') || "";
      const link = (m[1].match(/<link>([\s\S]*?)<\/link>/) || [])[1] || "";
      const key = title.toLowerCase().replace(/ - [^-]+$/, "").replace(/[^a-z0-9]/g, "").slice(0, 80);
      if (!title || seen.has(key) || found.has(key)) continue;
      if (!SCHEME_HINT.test(title) || !NEW_HINT.test(title) || isKnown(title)) { seen.add(key); continue; }
      found.set(key, { title, link });
    }
  }
  for (const k of found.keys()) seen.add(k);
  await env.CHATS.put("news:seen", JSON.stringify([...seen].slice(-3000)));
  if (found.size === 0) return 0;
  const list = [...found.values()].slice(0, 15);
  const text = "🆕 Possible new DBT schemes in the news:\n\n" + list.map((a, i) => `${i + 1}. ${a.title}\n${a.link}`).join("\n\n");
  for (const c of chats) for (let i = 0; i < text.length; i += 4000)
    await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: c, text: text.slice(i, i + 4000), disable_web_page_preview: true }) });
  return found.size;
}
