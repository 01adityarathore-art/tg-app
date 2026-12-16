// Cloudflare Worker: Telegram bot that chats with Claude.
// Secrets: BOT_TOKEN, WEBHOOK_SECRET, ANTHROPIC_API_KEY. Var: APP_URL, ALLOWED_IDS (comma-separated Telegram user ids).
import Anthropic from "@anthropic-ai/sdk";

const SYSTEM = "You are Claude, chatting with the user inside a Telegram bot. Keep replies concise and readable on a phone. Use plain text, no markdown tables.";
const MAX_HISTORY = 30;

export default {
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
