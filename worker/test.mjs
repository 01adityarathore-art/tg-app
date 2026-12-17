import assert from "node:assert/strict";
import worker, {
  CIRCLES,
  FEEDS,
  alertActionKeyboard,
  circlesKeyboard,
  extractAmount,
  extractSchemeName,
  formatAlertCard,
  mainKeyboard,
  matchAction,
  matchCircleByText,
  normalizeUrl,
  placeOf,
  scoreHeadline,
  settingsKeyboard,
} from "./bot.js";

// ---------- In-memory Cloudflare KV mock ----------
function createMockKV() {
  const store = new Map();
  return {
    store,
    async get(key) {
      return store.has(key) ? store.get(key) : null;
    },
    async put(key, value) {
      store.set(key, String(value));
    },
    async delete(key) {
      store.delete(key);
    },
  };
}

// ---------- Mock RSS payloads ----------
const BING_EN_XML = `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:News="http://www.bing.com/news">
  <channel>
    <item>
      <title>Jharkhand CM Launches Mukhyamantri Maiya Protsahan Yojana with ₹2,500 monthly DBT for women - Hindustan Times</title>
      <link>https://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=https%3A%2F%2Fwww.hindustantimes.com%2Findia-news%2Fmaiya-protsahan-2500.html</link>
      <News:Source>Hindustan Times</News:Source>
    </item>
    <item>
      <title>Mukhyamantri Maiya Protsahan Yojana: Jharkhand approves ₹2,500 monthly cash aid for women beneficiaries</title>
      <link>https://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=https%3A%2F%2Findianexpress.com%2Farticle%2Findia%2Fjharkhand-maiya-protsahan-scheme.html</link>
      <News:Source>Indian Express</News:Source>
    </item>
    <item>
      <title>Karnataka launches new ₹3,000 National Youth Stipend Scheme via DBT - Deccan Herald</title>
      <link>https://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=https%3A%2F%2Fwww.deccanherald.com%2Fkarnataka-youth-stipend.html</link>
      <News:Source>Deccan Herald</News:Source>
    </item>
    <item>
      <title>SBI launches new savings account scheme offering ₹1,000 cashback bonus</title>
      <link>https://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=https%3A%2F%2Fexample.com%2Fsbi-savings.html</link>
      <News:Source>BankWire</News:Source>
    </item>
    <item>
      <title>PM slams Opposition at Rajasthan rally over freebie poll promise &amp; pension politics</title>
      <link>https://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=https%3A%2F%2Fexample.com%2Frally-noise.html</link>
      <News:Source>NewsWire</News:Source>
    </item>
    <item>
      <title>PM-KISAN 24th instalment e-KYC update: how to check beneficiary status online</title>
      <link>https://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=https%3A%2F%2Fexample.com%2Fpmkisan-ekyc.html</link>
      <News:Source>DailyPost</News:Source>
    </item>
    <item>
      <title>MP CM Mohan Yadav transfers Ladli Behna Yojana ₹1,500 monthly aid</title>
      <link>https://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=https%3A%2F%2Fexample.com%2Fladli-behna.html</link>
      <News:Source>News18</News:Source>
    </item>
    <item>
      <title>Centre unveils ₹1,800 monthly Caregiver Sahayata Yojana &lt;Phase-1&gt; DBT across India</title>
      <link>https://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=https%3A%2F%2Fexample.com%2Fcaregiver-dbt.html</link>
      <News:Source>Mint</News:Source>
    </item>
  </channel>
</rss>`;

const BING_HI_XML = `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:News="http://www.bing.com/news">
  <channel>
    <item>
      <title>बिहार में नई मुख्यमंत्री बालिका छात्रवृत्ति योजना शुरू, छात्राओं के खाते में आएंगे 1500 रुपये प्रतिमाह</title>
      <link>https://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=https%3A%2F%2Fwww.livehindustan.com%2Fbihar-balika-scholarship.html</link>
      <News:Source>Live Hindustan</News:Source>
    </item>
    <item>
      <title>ओडिशा में सुभद्रा योजना के तहत महिलाओं के खाते में पैसे ट्रांसफर</title>
      <link>https://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=https%3A%2F%2Fexample.com%2Fsubhadra-hi.html</link>
      <News:Source>Dainik Jagran</News:Source>
    </item>
    <item>
      <title>पीएनबी ने शुरू की नई बचत योजना, एफडी पर मिलेगा 1000 रुपये का लाभ</title>
      <link>https://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=https%3A%2F%2Fexample.com%2Fpnb-hi.html</link>
      <News:Source>Amar Ujala</News:Source>
    </item>
    <item>
      <title>चुनावी रैली में विपक्ष पर हमला, मुफ्त पेंशन योजना को बताया रेवड़ी</title>
      <link>https://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=https%3A%2F%2Fexample.com%2Frally-hi.html</link>
      <News:Source>Amar Ujala</News:Source>
    </item>
  </channel>
</rss>`;

const PIB_XML = `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0">
  <channel>
    <item>
      <title>Jharkhand launches Mukhyamantri Maiya Protsahan Yojana with ₹2,500 monthly financial assistance via DBT</title>
      <link>https://pib.gov.in/PressReleasePage.aspx?PRID=2099999</link>
    </item>
  </channel>
</rss>`;

// ---------- Mock Telegram & RSS fetch ----------
const tgCalls = [];
const allTgCalls = [];
let nextMsgId = 100;
let failAllFeeds = false;

globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.startsWith("https://api.telegram.org/bot")) {
    const method = u.split("/").pop();
    const body = init.body ? JSON.parse(init.body) : {};
    const entry = { method, body };
    tgCalls.push(entry);
    allTgCalls.push(entry);

    if (method === "getMe") {
      return new Response(JSON.stringify({ ok: true, result: { username: "DBTPLEHBot" } }), { status: 200 });
    }
    if (method === "getWebhookInfo") {
      return new Response(
        JSON.stringify({ ok: true, result: { url: "https://tg-app-bot.example.workers.dev/webhook", pending_update_count: 0 } }),
        { status: 200 }
      );
    }
    const msgId = ++nextMsgId;
    return new Response(
      JSON.stringify({ ok: true, result: { message_id: msgId, chat: { id: body.chat_id || 8608059594 } } }),
      { status: 200 }
    );
  }

  if (failAllFeeds) {
    throw new Error("Simulated network outage");
  }

  if (u.includes("pib.gov.in")) {
    return new Response(PIB_XML, { status: 200 });
  }
  if (u.includes("setlang=hi-in")) {
    return new Response(BING_HI_XML, { status: 200 });
  }
  if (u.includes("bing.com/news/search")) {
    return new Response(BING_EN_XML, { status: 200 });
  }
  return new Response("", { status: 404 });
};

const env = {
  BOT_TOKEN: "TEST_TOKEN_DO_NOT_USE",
  WEBHOOK_SECRET: "test-secret-123",
  APP_URL: "https://01adityarathore-art.github.io/tg-app/dbt/",
  ALLOWED_IDS: "8608059594",
  CHATS: createMockKV(),
};

function makeCtx() {
  const pending = [];
  return {
    waitUntil(p) {
      pending.push(p);
    },
    async flush() {
      await Promise.all(pending);
      pending.length = 0;
    },
  };
}

async function sendWebhook(update) {
  const ctx = makeCtx();
  const req = new Request("https://bot.test/webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-telegram-bot-api-secret-token": env.WEBHOOK_SECRET,
    },
    body: JSON.stringify(update),
  });
  const res = await worker.fetch(req, env, ctx);
  assert.equal(res.status, 200);
  await ctx.flush();
}

const msgUpdate = (text, userId = 8608059594) => ({
  update_id: Date.now(),
  message: {
    message_id: Math.floor(Math.random() * 10000),
    from: { id: userId, first_name: "Aditya" },
    chat: { id: userId, type: "private" },
    text,
  },
});

const cbUpdate = (data, messageId = 50, userId = 8608059594) => ({
  update_id: Date.now(),
  callback_query: {
    id: `cb_${Math.random().toString(36).slice(2, 8)}`,
    from: { id: userId, first_name: "Aditya" },
    message: { message_id: messageId, chat: { id: userId, type: "private" } },
    data,
  },
});

const lastTg = (method) => [...tgCalls].reverse().find((c) => !method || c.method === method);

// =========================================================
// 1. Unit tests for helpers + review fixes
// =========================================================
console.log("1. Testing pure helpers, review fixes, and keyboard builders...");
assert.equal(
  normalizeUrl("https://www.bing.com/news/apiclick.aspx?ref=FexRss&url=https%3A%2F%2Fthehindu.com%2Fa"),
  "https://thehindu.com/a"
);
assert.equal(extractAmount("State launches ₹2,500 monthly DBT scheme"), "₹2,500/month");
assert.equal(extractAmount("₹2,400 crore scheme gives Rs. 1,500 per month to women"), "₹1,500/month");
assert.equal(extractAmount("छात्रों के खाते में आएंगे 1500 रुपये प्रतिमाह"), "₹1500/month");
assert.equal(extractAmount("New student DBT scholarship launched in Assam"), null);

assert.equal(placeOf("Jharkhand launches scheme").circle, "Bihar & Jharkhand");
assert.equal(placeOf("Odisha approves pension").circle, "Odisha");
assert.equal(placeOf("Pan-India scheme announced").circle, "All circles");

assert.equal(scoreHeadline("PM slams Opposition at Rajasthan rally").ok, false);
assert.equal(scoreHeadline("PM-KISAN 24th instalment status check").ok, false);
assert.equal(scoreHeadline("State launches new cleanliness abhiyan").ok, false);
assert.equal(scoreHeadline("SBI launches new savings account scheme offering ₹1,000 bonus").ok, false);
assert.equal(scoreHeadline("पीएनबी ने शुरू की नई बचत योजना, एफडी पर मिलेगा लाभ").ok, false);
assert.equal(scoreHeadline("Odisha launches new ₹1,500 monthly widow pension scheme").ok, true);

// Vague Hindi scheme name fallback from review commit f17e031
assert.equal(
  extractSchemeName("बिहार में महिलाओं के लिए शुरू की नई योजना, खाते में 1500 रुपये", { state: "Bihar" }),
  "New DBT scheme · Bihar"
);

assert.equal(matchAction("🔎 Check now").type, "check");
assert.equal(matchAction("🆕 Latest").type, "latest");
assert.equal(matchAction("🗺️ By state").type, "states");
assert.equal(matchAction("📌 Saved").type, "saved");
assert.equal(matchAction("📊 Dashboard").type, "dashboard");
assert.equal(matchAction("⚙️ Settings").type, "settings");
assert.equal(matchAction("🏠 Menu").type, "menu");
assert.deepEqual(matchAction("✅ Add #2"), { type: "alert_add", num: 2 });
assert.deepEqual(matchAction("❌ Ignore #3"), { type: "alert_ign", num: 3 });
assert.equal(matchAction("🔔 Alerts: ON").type, "set_toggle_alerts");
assert.equal(matchAction("🔕 Alerts: OFF").type, "set_toggle_alerts");
assert.deepEqual(matchAction("9 AM ✅"), { type: "set_hour", hour: 9 });
assert.equal(matchAction("🌫️ Unclear state: Shown").type, "set_toggle_unclear");
assert.equal(matchCircleByText("Bihar & Jharkhand (2)")?.id, "bh");
assert.equal(matchCircleByText("All circles (1)")?.id, "all");

const escapedCard = formatAlertCard(
  {
    name: "A & B <Test> Yojana",
    headline: "Test & verify <HTML> escaping",
    state: "Delhi",
    circle: "Delhi",
    amount: "₹1,000/month",
    links: [{ src: "PIB & Co", url: "https://pib.gov.in/?a=1&b=2" }],
  },
  1
);
assert.ok(escapedCard.includes("#1 · A &amp; B &lt;Test&gt; Yojana"));
assert.ok(escapedCard.includes("Test &amp; verify &lt;HTML&gt; escaping"));
assert.ok(escapedCard.includes("💰 ₹1,000/month"));
console.log("   PASS: Pure helpers, review fixes, and text matchers verified.");

// =========================================================
// 2. Security checks, allow-list, /health, /setup, legacy callback_query
// =========================================================
console.log("2. Testing security endpoints, allow-list, /setup, & legacy callback_query...");
const badWebhook = await worker.fetch(
  new Request("https://bot.test/webhook", { method: "POST", headers: { "x-telegram-bot-api-secret-token": "wrong" }, body: "{}" }),
  env,
  makeCtx()
);
assert.equal(badWebhook.status, 403);

const badHealth = await worker.fetch(new Request("https://bot.test/health?key=wrong"), env, makeCtx());
assert.equal(badHealth.status, 403);

const okHealth = await worker.fetch(new Request(`https://bot.test/health?key=${env.WEBHOOK_SECRET}`), env, makeCtx());
assert.equal(okHealth.status, 200);
const healthJson = await okHealth.json();
assert.equal(healthJson.token_ok, true);
assert.equal(healthJson.bot, "DBTPLEHBot");
assert.equal(healthJson.feeds.length, FEEDS.length);

const okSetup = await worker.fetch(new Request(`https://bot.test/setup?key=${env.WEBHOOK_SECRET}`), env, makeCtx());
assert.equal(okSetup.status, 200);
assert.ok(tgCalls.some((c) => c.method === "setWebhook"));
assert.ok(tgCalls.some((c) => c.method === "setChatMenuButton"));
assert.ok(tgCalls.some((c) => c.method === "setMyCommands" && c.body.commands.length === 7));

// Unauthorized user check
tgCalls.length = 0;
await sendWebhook(msgUpdate("/start", 999999));
assert.ok(lastTg("sendMessage").body.text.includes("999999"));

// Legacy inline button click receives harmless answerCallbackQuery
tgCalls.length = 0;
await sendWebhook(cbUpdate("add:legacy123", 50));
assert.equal(lastTg("answerCallbackQuery").body.text, "Use the menu below");
assert.equal(tgCalls.length, 1);
console.log("   PASS: Security, /health, /setup, allow-list, and legacy callback_query verified.");

// =========================================================
// 3. /start onboarding & persistent main keyboard
// =========================================================
console.log("3. Testing /start onboarding and persistent main reply keyboard...");
tgCalls.length = 0;
await sendWebhook(msgUpdate("/start"));
const startMsg = lastTg("sendMessage").body;
assert.ok(startMsg.text.includes("Welcome to India DBT Intelligence"));
assert.equal(startMsg.reply_markup.is_persistent, true);
assert.equal(startMsg.reply_markup.resize_keyboard, true);
assert.equal(startMsg.reply_markup.keyboard.length, 3);
assert.equal(startMsg.reply_markup.keyboard[0][0].text, "🔎 Check now");
assert.equal(startMsg.reply_markup.keyboard[2][0].web_app.url, env.APP_URL);
console.log("   PASS: /start onboarding and main reply keyboard verified.");

// =========================================================
// 4. "🔎 Check now" -> numbered alert cards + action reply keyboard
// =========================================================
console.log("4. Testing '🔎 Check now' (numbered cards #1-#4 + [✅ Add #N]/[❌ Ignore #N] reply keyboard)...");
tgCalls.length = 0;
await sendWebhook(msgUpdate("🔎 Check now"));
const sentMessages = tgCalls.filter((c) => c.method === "sendMessage").map((c) => c.body);
const alertCards = sentMessages.filter((m) => m.text.startsWith("🆕 <b>#"));
assert.equal(alertCards.length, 4, `Expected 4 numbered alert cards, got ${alertCards.length}`);
assert.ok(alertCards[0].text.startsWith("🆕 <b>#1 ·"));
assert.ok(alertCards[1].text.startsWith("🆕 <b>#2 ·"));
assert.ok(alertCards[2].text.startsWith("🆕 <b>#3 ·"));
assert.ok(alertCards[3].text.startsWith("🆕 <b>#4 ·"));

const jharkhandCard = alertCards.find((m) => m.text.includes("Maiya Protsahan"));
assert.ok(jharkhandCard.text.includes("📍 Jharkhand  ·  📶 Airtel: Bihar &amp; Jharkhand"));
assert.ok(jharkhandCard.text.includes("💰 ₹2,500/month"));
assert.ok(jharkhandCard.text.includes("Hindustan Times"));
assert.ok(jharkhandCard.text.includes("Indian Express"));
assert.ok(jharkhandCard.text.includes("PIB"));
assert.equal(jharkhandCard.reply_markup, undefined);

const afterCheckMsg = sentMessages[sentMessages.length - 1];
assert.ok(afterCheckMsg.text.includes("Done: <b>4</b> new schemes"));
assert.equal(afterCheckMsg.reply_markup.is_persistent, true);
assert.equal(afterCheckMsg.reply_markup.resize_keyboard, true);
assert.equal(afterCheckMsg.reply_markup.keyboard.length, 5); // 4 alert rows + 1 [🏠 Menu]
assert.deepEqual(afterCheckMsg.reply_markup.keyboard[0], [{ text: "✅ Add #1" }, { text: "❌ Ignore #1" }]);
assert.deepEqual(afterCheckMsg.reply_markup.keyboard[4], [{ text: "🏠 Menu" }]);
console.log("   PASS: Numbered cards, source links, noise/bank drops, and dynamic action keyboard verified.");

// =========================================================
// 5. Tapping [✅ Add #N] & [❌ Ignore #N] shrinks keyboard, returns to Menu when empty + /schemes.json
// =========================================================
console.log("5. Testing [✅ Add #N] & [❌ Ignore #N] text actions, row removal, and /schemes.json...");
const batchBefore = JSON.parse(await env.CHATS.get("batch:8608059594"));
const jhNum = batchBefore.find((b) => true)?.num; // #1 is highest score (Maiya Protsahan)
assert.equal(batchBefore.length, 4);

tgCalls.length = 0;
await sendWebhook(msgUpdate("✅ Add #1"));
const addReply = lastTg("sendMessage").body;
assert.ok(addReply.text.includes("✅ Added"));
assert.ok(addReply.text.includes("(#1)"));
assert.equal(addReply.reply_markup.keyboard.length, 4); // 3 alerts left + [🏠 Menu]
assert.ok(!addReply.reply_markup.keyboard.flat().some((b) => b.text.includes("#1")));
assert.deepEqual(addReply.reply_markup.keyboard[0], [{ text: "✅ Add #2" }, { text: "❌ Ignore #2" }]);

await sendWebhook(msgUpdate("❌ Ignore #2"));
const ignReply = lastTg("sendMessage").body;
assert.ok(ignReply.text.includes("❌ Ignored"));
assert.equal(ignReply.reply_markup.keyboard.length, 3); // 2 alerts left + [🏠 Menu]

await sendWebhook(msgUpdate("❌ Ignore #3"));
assert.equal(lastTg("sendMessage").body.reply_markup.keyboard.length, 2); // 1 alert left + [🏠 Menu]

await sendWebhook(msgUpdate("✅ Add #4"));
const lastActionReply = lastTg("sendMessage").body;
assert.ok(lastActionReply.text.includes("✅ Added"));
// None left -> returns main menu keyboard!
assert.equal(lastActionReply.reply_markup.keyboard[0][0].text, "🔎 Check now");
assert.equal(lastActionReply.reply_markup.keyboard[2][0].web_app.url, env.APP_URL);

const schemesPre = await worker.fetch(new Request("https://bot.test/schemes.json", { method: "OPTIONS" }), env, makeCtx());
assert.equal(schemesPre.status, 204);
assert.equal(schemesPre.headers.get("access-control-allow-origin"), "*");

const schemesRes = await worker.fetch(new Request("https://bot.test/schemes.json"), env, makeCtx());
const schemesList = await schemesRes.json();
assert.equal(schemesList.length, 2);
console.log("   PASS: Row-by-row action keyboard removal, auto-return to Main Menu, and /schemes.json verified.");

// =========================================================
// 6. "🆕 Latest", "📌 Saved", "/recent", "/help", & "🏠 Menu"
// =========================================================
console.log("6. Testing '🆕 Latest', '📌 Saved', '/recent', '/help', and '🏠 Menu'...");
tgCalls.length = 0;
await sendWebhook(msgUpdate("🆕 Latest"));
assert.ok(lastTg("sendMessage").body.text.includes("Latest Scheme Alerts"));
assert.equal(lastTg("sendMessage").body.reply_markup.keyboard[0][0].text, "🔎 Check now");

await sendWebhook(msgUpdate("📌 Saved"));
assert.ok(lastTg("sendMessage").body.text.includes("Saved Schemes"));

await sendWebhook(msgUpdate("/recent"));
assert.ok(lastTg("sendMessage").body.text.includes("Saved Schemes"));

await sendWebhook(msgUpdate("/help"));
assert.ok(lastTg("sendMessage").body.text.includes("DBT Bot Commands"));

await sendWebhook(msgUpdate("🏠 Menu"));
assert.equal(lastTg("sendMessage").body.reply_markup.keyboard[0][0].text, "🔎 Check now");
console.log("   PASS: Latest, Saved, /recent, /help, and 🏠 Menu verified.");

// =========================================================
// 7. "🗺️ By state" reply keyboard of 22 circles -> circle list -> Menu
// =========================================================
console.log("7. Testing '🗺️ By state' reply keyboard of 22 circles...");
tgCalls.length = 0;
await sendWebhook(msgUpdate("🗺️ By state"));
const stateMsg = lastTg("sendMessage").body;
assert.ok(stateMsg.text.includes("Browse Alerts by Airtel Circle"));
assert.equal(stateMsg.reply_markup.is_persistent, true);
assert.equal(stateMsg.reply_markup.resize_keyboard, true);
assert.equal(stateMsg.reply_markup.keyboard.length, 12); // 11 rows of 2 + [🏠 Menu]
assert.deepEqual(stateMsg.reply_markup.keyboard[11], [{ text: "🏠 Menu" }]);
const bhBtn = stateMsg.reply_markup.keyboard.flat().find((b) => b.text.startsWith("Bihar & Jharkhand"));
assert.equal(bhBtn.text, "Bihar & Jharkhand (2)");

// Tap circle button with "(2)" count -> sends normal message AND keeps circles keyboard
await sendWebhook(msgUpdate("Bihar & Jharkhand (2)"));
const bhListMsg = lastTg("sendMessage").body;
assert.ok(bhListMsg.text.includes("Airtel Circle: Bihar &amp; Jharkhand"));
assert.ok(bhListMsg.text.includes("Maiya Protsahan"));
assert.ok(bhListMsg.text.includes("बालिका छात्रवृत्ति"));
assert.equal(bhListMsg.reply_markup.keyboard.length, 12);

// Empty circle tap keeps circles keyboard
await sendWebhook(msgUpdate("Punjab"));
assert.ok(lastTg("sendMessage").body.text.includes("No recent DBT scheme alerts"));
assert.equal(lastTg("sendMessage").body.reply_markup.keyboard.length, 12);

// Tap 🏠 Menu -> back to main menu
await sendWebhook(msgUpdate("🏠 Menu"));
assert.equal(lastTg("sendMessage").body.reply_markup.keyboard[0][0].text, "🔎 Check now");
console.log("   PASS: 22-circle reply keyboard, count stripping, circle list, and 🏠 Menu return verified.");

// =========================================================
// 8. "⚙️ Settings" reply keyboard toggles + cron scheduling + failure alert
// =========================================================
console.log("8. Testing '⚙️ Settings' reply keyboard toggles, cron matching, weekly summary, & failure alert...");
tgCalls.length = 0;
await sendWebhook(msgUpdate("⚙️ Settings"));
const setMsg = lastTg("sendMessage").body;
assert.ok(setMsg.text.includes("9:00 AM IST"));
assert.equal(setMsg.reply_markup.keyboard.length, 4);
assert.deepEqual(setMsg.reply_markup.keyboard[0], [{ text: "🔔 Alerts: ON" }]);
assert.deepEqual(setMsg.reply_markup.keyboard[1], [{ text: "8 AM" }, { text: "9 AM ✅" }, { text: "10 AM" }]);
assert.deepEqual(setMsg.reply_markup.keyboard[2], [{ text: "🌫️ Unclear state: Shown" }]);
assert.deepEqual(setMsg.reply_markup.keyboard[3], [{ text: "🏠 Menu" }]);

// Tap "8 AM" -> 1-line confirmation + updated keyboard
await sendWebhook(msgUpdate("8 AM"));
const hrMsg = lastTg("sendMessage").body;
assert.equal(hrMsg.text, "🕘 Daily alert time set to 8:00 AM IST.");
assert.deepEqual(hrMsg.reply_markup.keyboard[1], [{ text: "8 AM ✅" }, { text: "9 AM" }, { text: "10 AM" }]);

// Tap "🌫️ Unclear state: Shown" -> 1-line confirmation + updated keyboard
await sendWebhook(msgUpdate("🌫️ Unclear state: Shown"));
const muteMsg = lastTg("sendMessage").body;
assert.equal(muteMsg.text, "🌫️ Unclear-state news muted.");
assert.deepEqual(muteMsg.reply_markup.keyboard[2], [{ text: "🌫️ Unclear state: Muted" }]);

// Tap "🔔 Alerts: ON" -> 1-line confirmation + updated keyboard
await sendWebhook(msgUpdate("🔔 Alerts: ON"));
const offMsg = lastTg("sendMessage").body;
assert.equal(offMsg.text, "🔕 Daily alerts turned OFF.");
assert.deepEqual(offMsg.reply_markup.keyboard[0], [{ text: "🔕 Alerts: OFF" }]);

// Scheduled at 9 AM IST skips when hour=8; at 8 AM skips when OFF
const monday9amIst = Date.UTC(2026, 11, 21, 3, 30, 0);
const monday8amIst = Date.UTC(2026, 11, 21, 2, 30, 0);
tgCalls.length = 0;
let cronCtx = makeCtx();
await worker.scheduled({ scheduledTime: monday9amIst }, env, cronCtx);
await cronCtx.flush();
assert.equal(tgCalls.length, 0);

cronCtx = makeCtx();
await worker.scheduled({ scheduledTime: monday8amIst }, env, cronCtx);
await cronCtx.flush();
assert.equal(tgCalls.length, 0);

// Turn Alerts back ON, verify Monday 8 AM cron sends weekly summary & alert keyboard resets cleanly
await sendWebhook(msgUpdate("🔕 Alerts: OFF"));
assert.deepEqual(lastTg("sendMessage").body.reply_markup.keyboard[0], [{ text: "🔔 Alerts: ON" }]);
tgCalls.length = 0;
cronCtx = makeCtx();
await worker.scheduled({ scheduledTime: monday8amIst }, env, cronCtx);
await cronCtx.flush();
assert.ok(tgCalls.some((c) => c.method === "sendMessage" && c.body.text.includes("Weekly summary")));

// Verify muteUnclear suppresses India/unclear scheme on fresh check
const savedAdded = await env.CHATS.get("schemes:added");
await env.CHATS.delete("news:seen");
await env.CHATS.delete("alerts:recent");
await env.CHATS.delete("schemes:added");
tgCalls.length = 0;
await sendWebhook(msgUpdate("/check"));
const afterMuteMsgs = tgCalls.filter((c) => c.method === "sendMessage").map((c) => c.body);
assert.ok(!afterMuteMsgs.some((m) => m.text.includes("Caregiver")), "Unclear-state item should be muted");
assert.ok(afterMuteMsgs.some((m) => m.text.includes("unclear-state")), "Should report muted unclear-state count");
await env.CHATS.put("schemes:added", savedAdded);

// Tap 🏠 Menu returns main menu
await sendWebhook(msgUpdate("🏠 Menu"));
assert.equal(lastTg("sendMessage").body.reply_markup.keyboard[0][0].text, "🔎 Check now");

// Failure alert
failAllFeeds = true;
tgCalls.length = 0;
cronCtx = makeCtx();
await worker.scheduled({ scheduledTime: monday8amIst }, env, cronCtx);
await cronCtx.flush();
failAllFeeds = false;
assert.ok(lastTg("sendMessage").body.text.includes("Today's scheme check failed"));
console.log("   PASS: Settings reply keyboard, KV persistence, cron schedule, weekly summary, & failure alert verified.");

// =========================================================
// 9. Global invariant: ZERO inline_keyboard and ZERO editMessage* anywhere!
// =========================================================
console.log("9. Checking global invariant across ALL Telegram API calls...");
for (const call of allTgCalls) {
  assert.ok(!call.method.startsWith("editMessage"), `Forbidden method called: ${call.method}`);
  assert.equal(call.body?.reply_markup?.inline_keyboard, undefined, `Found forbidden inline_keyboard in ${call.method}`);
  if (call.body?.reply_markup?.keyboard) {
    assert.equal(call.body.reply_markup.is_persistent, true, "Every reply keyboard must have is_persistent: true");
    assert.equal(call.body.reply_markup.resize_keyboard, true, "Every reply keyboard must have resize_keyboard: true");
  }
}
console.log(`   PASS: Verified 0 inline_keyboards and 0 editMessage* across ${allTgCalls.length} Telegram API calls.`);

console.log("\nALL TESTS PASSED (9/9 test groups).");
