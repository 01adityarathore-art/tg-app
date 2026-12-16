// Cloudflare Worker: Telegram bot that chats with Claude.
// Secrets: BOT_TOKEN, WEBHOOK_SECRET, ANTHROPIC_API_KEY. Var: APP_URL, ALLOWED_IDS (comma-separated Telegram user ids).
import Anthropic from "@anthropic-ai/sdk";
import SEED_SCHEMES from "./known-schemes.json";

const SYSTEM = "You are Claude, chatting with the user inside a Telegram bot. Keep replies concise and readable on a phone. Use plain text, no markdown tables.";
const MAX_HISTORY = 30;

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(checkNewSchemes(env));
  },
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
    if (!msg) return new Response("ok");
    ctx.waitUntil(handle(msg, env, tg));
    return new Response("ok"); // answer Telegram fast; Claude replies in the background
  },
};

async function handle(msg, env, tg) {
  const chat_id = msg.chat.id;
  const send = (text) => tg("sendMessage", { chat_id, text });
  const allowed = (env.ALLOWED_IDS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!allowed.includes(String(msg.from.id))) {
    return send(`Sorry, this bot is private. Your Telegram id is ${msg.from.id}.`);
  }

  let text = msg.text;
  if (msg.web_app_data) {
    try { text = JSON.parse(msg.web_app_data.data).text; } catch { text = msg.web_app_data.data; }
  }
  if (!text) return send("I can only read text messages for now.");
  if (text === "/start") {
    return tg("sendMessage", { chat_id, text: "Hi! I'm Claude. Just send me a message. /new starts a fresh chat.",
      reply_markup: { keyboard: [[{ text: "Open app", web_app: { url: env.APP_URL } }]], resize_keyboard: true } });
  }
  if (text === "/check") {
    await send("Checking for new schemes… this takes a minute or two.");
    const n = await checkNewSchemes(env, chat_id);
    return n === 0 ? send("No new schemes found since the last check.") : undefined;
  }
  const key = `chat:${chat_id}`;
  if (text === "/new") { await env.CHATS.delete(key); return send("Started a new chat."); }

  const history = JSON.parse((await env.CHATS.get(key)) || "[]");
  history.push({ role: "user", content: text });
  await tg("sendChatAction", { chat_id, action: "typing" });

  try {
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
    const res = await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      system: SYSTEM,
      output_config: { effort: "low" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      messages: history.slice(-MAX_HISTORY),
    });
    if (res.stop_reason === "refusal") return send("Claude declined to answer that one.");
    const reply = res.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim() || "(no reply)";
    history.push({ role: "assistant", content: reply });
    await env.CHATS.put(key, JSON.stringify(history.slice(-MAX_HISTORY)), { expirationTtl: 60 * 60 * 24 * 30 });
    for (let i = 0; i < reply.length; i += 4000) await send(reply.slice(i, i + 4000));
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return send("Claude API key is missing or wrong.");
    if (e instanceof Anthropic.RateLimitError) return send("Too many requests, try again in a minute.");
    if (e instanceof Anthropic.APIError) return send(`Claude API error ${e.status ?? ""}. Try again.`);
    return send("Something went wrong. Try again.");
  }
}

const tgSend = (env, chat_id, text) => fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ chat_id, text, disable_web_page_preview: true }),
});

// Daily: ask Claude (with web search) for newly announced Indian DBT cash schemes not in the known list.
async function checkNewSchemes(env, onlyChat) {
  const chats = onlyChat ? [onlyChat] : (env.ALLOWED_IDS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const known = JSON.parse((await env.CHATS.get("schemes:known")) || "null") || SEED_SCHEMES;
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const prompt = `Today is ${new Date().toISOString().slice(0, 10)}. Search Indian news and government sites from the last 7 days for NEW direct benefit transfer (DBT) cash schemes announced or launched in India (central or state): women, farmers, pensions, students, or similar recurring cash payments.

Ignore schemes already on this list (including renamed versions and new instalments of them):
${known.join("\n")}

Reply with ONLY a JSON array, no other text. Each item: {"name": string, "state": string, "amount": string, "audience": string, "summary": string (one sentence), "source": url}. Reply [] if nothing new.`;

  let messages = [{ role: "user", content: prompt }];
  let res;
  for (let i = 0; i < 4; i++) {
    res = await client.beta.messages.create({
      model: "claude-opus-5-5", max_tokens: 16000,
      output_config: { effort: "medium" },
      betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
      tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 8 }],
      messages,
    });
    if (res.stop_reason !== "pause_turn") break;
    messages = [...messages, { role: "assistant", content: res.content }];
  }
  if (res.stop_reason === "refusal") return 0;
  const text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  let found = [];
  try { found = JSON.parse(text.slice(text.indexOf("["), text.lastIndexOf("]") + 1)); } catch { found = []; }
  if (!Array.isArray(found) || found.length === 0) return 0;

  for (const s of found) {
    const msg = `🆕 New DBT scheme: ${s.name}\n📍 ${s.state}\n💰 ${s.amount}\n👥 ${s.audience}\n\n${s.summary}\n\nSource: ${s.source}`;
    for (const c of chats) await tgSend(env, c, msg);
  }
  await env.CHATS.put("schemes:known", JSON.stringify([...known, ...found.map((s) => `${s.name} (${s.state})`)]));
  return found.length;
}
