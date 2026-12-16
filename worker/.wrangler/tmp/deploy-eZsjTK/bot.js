var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// bot.js
var bot_default = {
  async fetch(req, env) {
    const url = new URL(req.url);
    const api = /* @__PURE__ */ __name((m, body) => fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${m}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    }), "api");
    if (url.pathname === "/setup") {
      if (url.searchParams.get("key") !== env.WEBHOOK_SECRET) return new Response("forbidden", { status: 403 });
      const r = await api("setWebhook", { url: `${url.origin}/webhook`, secret_token: env.WEBHOOK_SECRET });
      await api("setChatMenuButton", { menu_button: { type: "web_app", text: "Open app", web_app: { url: env.APP_URL } } });
      return new Response(await r.text());
    }
    if (url.pathname !== "/webhook" || req.method !== "POST") return new Response("ok");
    if (req.headers.get("x-telegram-bot-api-secret-token") !== env.WEBHOOK_SECRET) return new Response("forbidden", { status: 403 });
    const update = await req.json();
    const msg = update.message;
    if (!msg) return new Response("ok");
    const chat_id = msg.chat.id;
    if (msg.web_app_data) {
      let data;
      try {
        data = JSON.parse(msg.web_app_data.data);
      } catch {
        data = { text: msg.web_app_data.data };
      }
      await api("sendMessage", { chat_id, text: `Got from app: ${data.text}` });
    } else if (msg.text === "/start") {
      await api("sendMessage", {
        chat_id,
        text: "Welcome! Tap below to open the app.",
        reply_markup: { keyboard: [[{ text: "Open app", web_app: { url: env.APP_URL } }]], resize_keyboard: true }
      });
    } else {
      await api("sendMessage", { chat_id, text: "Send /start to open the app." });
    }
    return new Response("ok");
  }
};
export {
  bot_default as default
};
//# sourceMappingURL=bot.js.map
