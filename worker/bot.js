// Cloudflare Worker: Telegram bot for the India DBT dashboard (free version, no AI).
// Daily 9 AM IST: scans Google News (English + Hindi) and PIB for new DBT cash schemes,
// sends one message per new scheme with short links and Add / Ignore buttons.
// Secrets: BOT_TOKEN, WEBHOOK_SECRET. Vars: APP_URL, ALLOWED_IDS.
import KNOWN from "./known-schemes.json";

const FEEDS = [
  ...["launches yojana women monthly", '"new scheme" farmers cash', "DBT scheme launched beneficiaries",
      "new pension scheme launched state", "scholarship scheme launched students DBT", 'yojana "financial assistance" CM announces']
    .map((q) => `https://news.google.com/rss/search?q=${encodeURIComponent(q + " when:2d")}&hl=en-IN&gl=IN&ceid=IN:en`),
  ...["नई योजना शुरू महिलाओं", "योजना लॉन्च किसानों खाते में", "नई पेंशन योजना शुरू", "योजना आवेदन शुरू हर महीने"]
    .map((q) => `https://news.google.com/rss/search?q=${encodeURIComponent(q + " when:2d")}&hl=hi&gl=IN&ceid=IN:hi`),
  "https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3",
  // Bing News: backup when Google News blocks Cloudflare
  ...["launches yojana women monthly", "new scheme farmers cash transfer", "DBT scheme launched", "new pension scheme launched",
      "scholarship scheme launched DBT", "नई योजना शुरू", "योजना लॉन्च खाते में"]
    .map((q) => `https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&qft=interval%3d%227%22&setlang=en-in&cc=IN`),
];

const GENERIC = new Set("mukhyamantri mukh mantri chief minister yojana yojna scheme schemes nidhi samman pension pensions social security welfare formerly state central bharosa assistance kisan krishak mahila women annual monthly".split(" "));
const words = (s) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length >= 4 && !GENERIC.has(w));
// For each known name: one key from the main name and one from each bracketed alias (first distinctive word each).
const keysOf = (names) => names.flatMap((n) => [n.split("(")[0], ...(n.match(/\(([^)]*)\)/g) || []).filter((a) => !/^\([A-Z]{2,3}-/.test(a))]
  .map((part) => words(part).slice(0, 1)).filter((k) => k.length));
const matches = (keys, text) => { const t = " " + text.toLowerCase().replace(/[^a-z0-9 ]/g, " ") + " "; return keys.some((k) => k.every((w) => t.includes(w))); };

// Hindi spellings of schemes already on the dashboard
const HINDI_KNOWN = /कमल|लाडली|लाड़ली|लाडकी|लाडो|महतारी|मैया|सुभद्रा|गृह ?लक्ष्मी|लक्ष्मीर|अन्नपूर्णा|किसान सम्मान|मावां|बैणी|ओरुनोदोई|सुखी परिवार|प्यारी बहना|आसरा|अन्नदाता|रायथु|रयथु/;
const SCHEME_HINT = /yojana|scheme|dbt|instal|₹|rs\.?\s?\d|crore|lakh|pension|scholarship|financial assistance|योजना|पेंशन|किस्त|रुपये|₹/i;
const NEW_HINT = /launch|\bnew\b|announc|introduc|unveil|roll(s|ed)? out|begins|start|नई|शुरू|लॉन्च|घोषणा|शुभारंभ/i;
const NAME_RE = /((?:[A-Z][\w'’-]*\s+){1,5}(?:Yojana|Yojna|Scheme|Abhiyan|Nidhi))|([ऀ-ॿ]+(?:\s+[ऀ-ॿ]+){0,4}\s+योजना)/;

// State -> Airtel circle
const STATES = [
  [/andhra|आंध्र/i, "Andhra Pradesh", "AP"], [/telangana|तेलंगाना/i, "Telangana", "AP"], [/assam|असम/i, "Assam", "Assam"],
  [/bihar|बिहार/i, "Bihar", "Bihar & Jharkhand"], [/jharkhand|झारखंड/i, "Jharkhand", "Bihar & Jharkhand"],
  [/delhi|दिल्ली/i, "Delhi", "Delhi"], [/gujarat|गुजरात/i, "Gujarat", "Gujarat"], [/haryana|हरियाणा/i, "Haryana", "Haryana"],
  [/himachal|हिमाचल|sukhu/i, "Himachal Pradesh", "HP"], [/kashmir|कश्मीर/i, "J&K", "J&K"], [/karnataka|कर्नाटक/i, "Karnataka", "Karnataka"],
  [/kerala|केरल/i, "Kerala", "Kerala"], [/kolkata|कोलकाता/i, "Kolkata", "Kolkata"], [/bengal|बंगाल|mamata/i, "West Bengal", "West Bengal"],
  [/madhya pradesh|\bMP\b|मध्य प्रदेश|ladli|mohan yadav/i, "Madhya Pradesh", "MP & CG"], [/chhattisgarh|छत्तीसगढ़/i, "Chhattisgarh", "MP & CG"],
  [/mumbai|मुंबई/i, "Mumbai", "Mumbai"], [/maharashtra|महाराष्ट्र/i, "Maharashtra", "Maharashtra & Goa"], [/\bgoa\b|गोवा/i, "Goa", "Maharashtra & Goa"],
  [/odisha|ओडिशा/i, "Odisha", "Odisha"], [/punjab|पंजाब|\bmann\b/i, "Punjab", "Punjab"], [/rajasthan|राजस्थान/i, "Rajasthan", "Rajasthan"],
  [/tamil|तमिल/i, "Tamil Nadu", "Tamil Nadu"], [/uttarakhand|उत्तराखंड/i, "Uttarakhand", "UP West"],
  [/uttar pradesh|\bUP\b|यूपी|उत्तर प्रदेश|yogi|योगी/i, "Uttar Pradesh", "UP East / UP West"],
  [/sikkim|manipur|mizoram|meghalaya|tripura|nagaland|arunachal/i, "North East", "North East"],
];
const placeOf = (t) => { for (const [re, state, circle] of STATES) if (re.test(t)) return { state, circle }; return { state: "India / unclear", circle: "All circles" }; };

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const unxml = (s) => s.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
const allowedIds = (env) => (env.ALLOWED_IDS || "").split(",").map((s) => s.trim()).filter(Boolean);
const CORS = { "access-control-allow-origin": "*", "content-type": "application/json" };

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      try {
        await checkNews(env);
        if (new Date().getUTCDay() === 1) await weeklySummary(env);
      } catch (e) {
        for (const c of allowedIds(env)) await tg(env, "sendMessage", { chat_id: c, text: `⚠️ Today's scheme check failed: ${e.message || e}` });
      }
    })());
  },

  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname === "/schemes.json") {
      return new Response((await env.CHATS.get("schemes:added")) || "[]", { headers: CORS });
    }
    if (url.pathname === "/setup" || url.pathname === "/health") {
      if (url.searchParams.get("key") !== env.WEBHOOK_SECRET) return new Response("forbidden", { status: 403 });
      if (url.pathname === "/health") {
        const me = await (await tg(env, "getMe", {})).json();
        const wh = await (await tg(env, "getWebhookInfo", {})).json();
        const feeds = await Promise.all(FEEDS.map(async (u) => { try { const r = await fetch(u, { headers: { "user-agent": "Mozilla/5.0" } }); const t = await r.text(); return [r.status, (t.match(/<item>/g) || []).length]; } catch (e) { return [String(e.message)]; } }));
        return new Response(JSON.stringify({ feeds, token_ok: me.ok, bot: me.result?.username, pending: wh.result?.pending_update_count, last_error: wh.result?.last_error_message, webhook: wh.result?.url }), { headers: CORS });
      }
      const r = await tg(env, "setWebhook", { url: `${url.origin}/webhook`, secret_token: env.WEBHOOK_SECRET, allowed_updates: ["message", "callback_query"] });
      await tg(env, "setChatMenuButton", { menu_button: { type: "web_app", text: "Open app", web_app: { url: env.APP_URL } } });
      await tg(env, "setMyCommands", { commands: [
        { command: "check", description: "Check for new schemes now" },
        { command: "recent", description: "Schemes you added recently" },
        { command: "help", description: "What this bot does" }] });
      return new Response(await r.text());
    }
    if (url.pathname !== "/webhook" || req.method !== "POST") return new Response("ok");
    if (req.headers.get("x-telegram-bot-api-secret-token") !== env.WEBHOOK_SECRET) return new Response("forbidden", { status: 403 });
    const update = await req.json();
    if (update.callback_query) ctx.waitUntil(onButton(update.callback_query, env));
    else if (update.message) ctx.waitUntil(onMessage(update.message, env));
    return new Response("ok");
  },
};

async function tg(env, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const j = await r.clone().json().catch(() => ({}));
  console.log(`tg ${method} ${j.ok ? "ok" : "FAILED " + (j.description || r.status)}`);
  return r;
}

async function onMessage(msg, env) {
  const chat_id = msg.chat.id;
  const send = (text, extra = {}) => tg(env, "sendMessage", { chat_id, text, parse_mode: "HTML", disable_web_page_preview: true, ...extra });
  if (!allowedIds(env).includes(String(msg.from.id))) return send(`Sorry, this bot is private. Your Telegram id is ${msg.from.id}.`);
  const cmd = (msg.text || "").split(/[\s@]/)[0];

  if (cmd === "/check") {
    await send("🔎 Checking the news for new schemes…");
    const n = await checkNews(env, chat_id);
    return send(n === 0 ? "✅ Nothing new since the last check." : `✅ Done: ${n} new scheme${n > 1 ? "s" : ""} above.`);
  }
  if (cmd === "/recent") {
    const added = JSON.parse((await env.CHATS.get("schemes:added")) || "[]").slice(-10).reverse();
    if (!added.length) return send("You haven't added any schemes yet. Tap ✅ Add on an alert to add one.");
    return send("<b>Recently added schemes</b>\n\n" + added.map((s) => `• <a href="${esc(s.link)}">${esc(s.name)}</a> · ${esc(s.state)} · ${s.date}`).join("\n"));
  }
  return send(
    "<b>DBT scheme alerts</b>\n\nEvery morning at 9 AM I send one message for each new cash scheme in the news (English + Hindi + PIB), with its state and Airtel circle.\n\n✅ Add puts it on the dashboard · ❌ Ignore hides it\n\n/check – check right now\n/recent – schemes you added\nOpen app – the dashboard",
    { reply_markup: { keyboard: [[{ text: "Open app", web_app: { url: env.APP_URL } }]], resize_keyboard: true } });
}

async function onButton(cb, env) {
  const [action, id] = (cb.data || "").split(":");
  const item = JSON.parse((await env.CHATS.get(`pending:${id}`)) || "null");
  if (!allowedIds(env).includes(String(cb.from.id)) || !item) {
    return tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text: "This alert has expired." });
  }
  let note;
  if (action === "add") {
    const added = JSON.parse((await env.CHATS.get("schemes:added")) || "[]");
    if (!added.some((s) => s.id === id)) added.push({ id, name: item.name, state: item.state, circle: item.circle, link: item.links[0].url, headline: item.headline, date: new Date().toISOString().slice(0, 10) });
    await env.CHATS.put("schemes:added", JSON.stringify(added));
    note = "✅ Added to dashboard";
  } else {
    const ignored = JSON.parse((await env.CHATS.get("schemes:ignored")) || "[]");
    ignored.push(item.name);
    await env.CHATS.put("schemes:ignored", JSON.stringify(ignored.slice(-500)));
    note = "❌ Ignored – won't alert about this again";
  }
  await env.CHATS.delete(`pending:${id}`);
  await tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text: note });
  return tg(env, "editMessageReplyMarkup", { chat_id: cb.message.chat.id, message_id: cb.message.message_id,
    reply_markup: { inline_keyboard: [[{ text: note, callback_data: "noop:0" }]] } });
}

async function checkNews(env, onlyChat) {
  const chats = onlyChat ? [onlyChat] : allowedIds(env);
  const seen = new Set(JSON.parse((await env.CHATS.get("news:seen")) || "[]"));
  const added = JSON.parse((await env.CHATS.get("schemes:added")) || "[]").map((s) => s.name);
  const ignored = JSON.parse((await env.CHATS.get("schemes:ignored")) || "[]");
  const skipKeys = keysOf([...KNOWN, ...added, ...ignored]);
  const groups = new Map();

  const results = await Promise.allSettled(FEEDS.map((u) => fetch(u, { headers: { "user-agent": "Mozilla/5.0" } }).then((r) => r.text())));
  if (results.every((r) => r.status === "rejected")) throw new Error("could not reach any news source");

  for (const r of results) {
    if (r.status !== "fulfilled") continue;
    for (const m of r.value.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
      const raw = unxml((m[1].match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "");
      let link = unxml((m[1].match(/<link>([\s\S]*?)<\/link>/) || [])[1] || "");
      if (link.includes("bing.com/news/apiclick")) { try { link = new URL(link).searchParams.get("url") || link; } catch {} }
      if (!raw || !link) continue;
      const src = unxml((m[1].match(/<(?:source|News:Source)[^>]*>([\s\S]*?)<\/(?:source|News:Source)>/) || [])[1] || "") || (link.includes("pib.gov.in") ? "PIB" : new URL(link).hostname.replace(/^www\./, ""));
      const title = raw.replace(/ - [^-]+$/, "");
      const key = title.toLowerCase().replace(/[^a-z0-9ऀ-ॿ]/g, "").slice(0, 80);
      if (seen.has(key)) continue;
      seen.add(key);
      if (!SCHEME_HINT.test(title) || !NEW_HINT.test(title) || matches(skipKeys, title) || HINDI_KNOWN.test(title)) continue;
      const nm = title.match(NAME_RE);
      const name = (nm ? (nm[1] || nm[2]) : title.split(/[:|,–-]/)[0]).trim().slice(0, 70);
      const place = placeOf(title);
      // Group one story's many headlines: by scheme name when found, else by state.
      const gkey = nm ? (words(name)[0] || name.toLowerCase()) : "state:" + place.state;
      if (matches(skipKeys, name)) continue;
      if (!groups.has(gkey)) groups.set(gkey, { name: nm ? name : `New scheme news · ${place.state}`, headline: title, links: [], ...place });
      const g = groups.get(gkey);
      if (g.links.length < 3 && !g.links.some((l) => l.src === src)) g.links.push({ src: src.slice(0, 30), url: link });
    }
  }
  await env.CHATS.put("news:seen", JSON.stringify([...seen].slice(-5000)));

  const list = [...groups.values()].slice(0, 10);
  for (const g of list) {
    const id = crypto.randomUUID().slice(0, 8);
    await env.CHATS.put(`pending:${id}`, JSON.stringify(g), { expirationTtl: 60 * 60 * 24 * 30 });
    const text = `🆕 <b>${esc(g.name)}</b>\n${esc(g.headline)}\n\n📍 ${esc(g.state)}  ·  📶 Airtel: ${esc(g.circle)}\n📰 ${g.links.map((l) => `<a href="${esc(l.url)}">${esc(l.src)}</a>`).join(" · ")}`;
    for (const c of chats) await tg(env, "sendMessage", { chat_id: c, text, parse_mode: "HTML", disable_web_page_preview: true,
      reply_markup: { inline_keyboard: [[{ text: "✅ Add to dashboard", callback_data: `add:${id}` }, { text: "❌ Ignore", callback_data: `ign:${id}` }]] } });
  }
  return list.length;
}

async function weeklySummary(env) {
  const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
  const added = JSON.parse((await env.CHATS.get("schemes:added")) || "[]").filter((s) => s.date >= weekAgo);
  const text = added.length
    ? `📊 <b>Weekly summary</b>\n${added.length} new scheme${added.length > 1 ? "s" : ""} added this week:\n\n` + added.map((s) => `• <a href="${esc(s.link)}">${esc(s.name)}</a> · ${esc(s.circle)}`).join("\n")
    : "📊 <b>Weekly summary</b>\nNo new schemes were added this week.";
  for (const c of allowedIds(env)) await tg(env, "sendMessage", { chat_id: c, text, parse_mode: "HTML", disable_web_page_preview: true });
}
