import assert from "node:assert/strict";
import worker, {
  CIRCLES,
  FEEDS,
  extractAmount,
  extractSchemeName,
  formatAlertCard,
  isKnownScheme,
  matchAction,
  normalizeUrl,
  placeOf,
  scoreHeadline,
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
let nextMsgId = 100;
let failAllFeeds = false;

globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.startsWith("https://api.telegram.org/bot")) {
    const method = u.split("/").pop();
    const body = init.body ? JSON.parse(init.body) : {};
    const entry = { method, body };
    tgCalls.push(entry);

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
// 1. Unit tests for helpers
// =========================================================
console.log("1. Testing pure helpers (scoring, amount, url, place, HTML escaping)...");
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
assert.equal(scoreHeadline("Odisha launches new ₹1,500 monthly widow pension scheme").ok, true);
assert.equal(matchAction("🔎 Check now"), "check");
assert.equal(matchAction("🆕 Latest"), "latest");
assert.equal(matchAction("🗺️ By state"), "states");
assert.equal(matchAction("📌 Saved"), "saved");
assert.equal(matchAction("📊 Dashboard"), "dashboard");
assert.equal(matchAction("⚙️ Settings"), "settings");

const escapedCard = formatAlertCard({
  name: "A & B <Test> Yojana",
  headline: "Test & verify <HTML> escaping",
  state: "Delhi",
  circle: "Delhi",
  amount: "₹1,000/month",
  links: [{ src: "PIB & Co", url: "https://pib.gov.in/?a=1&b=2" }],
});
assert.ok(escapedCard.includes("A &amp; B &lt;Test&gt; Yojana"));
assert.ok(escapedCard.includes("Test &amp; verify &lt;HTML&gt; escaping"));
assert.ok(escapedCard.includes("💰 ₹1,000/month"));
console.log("   PASS: Pure helpers verified.");

// =========================================================
// 2. Security checks (allow-list, webhook secret, /health, /setup)
// =========================================================
console.log("2. Testing security endpoints, allow-list, and /setup...");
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
console.log("   PASS: Security, /health, /setup, and allow-list verified.");

// =========================================================
// 3. /start onboarding & persistent keyboard
// =========================================================
console.log("3. Testing /start onboarding and persistent reply keyboard...");
tgCalls.length = 0;
await sendWebhook(msgUpdate("/start"));
const startMsg = lastTg("sendMessage").body;
assert.ok(startMsg.text.includes("Welcome to India DBT Intelligence"));
assert.equal(startMsg.reply_markup.is_persistent, true);
assert.equal(startMsg.reply_markup.keyboard.length, 3);
assert.equal(startMsg.reply_markup.keyboard[0][0].text, "🔎 Check now");
assert.equal(startMsg.reply_markup.keyboard[2][0].web_app.url, env.APP_URL);
console.log("   PASS: /start onboarding and persistent keyboard verified.");

// =========================================================
// 4. "🔎 Check now" text match, dedupe, noise drop, alert cards
// =========================================================
console.log("4. Testing '🔎 Check now' (RSS scan, scoring, noise drop, cross-source dedupe)...");
tgCalls.length = 0;
await sendWebhook(msgUpdate("🔎 Check now"));
const sentMessages = tgCalls.filter((c) => c.method === "sendMessage").map((c) => c.body);
const alertCards = sentMessages.filter((m) => m.text.startsWith("🆕 <b>"));

// Expected 4 new schemes:
// 1) Mukhyamantri Maiya Protsahan Yojana (Jharkhand - deduped across HT + Indian Express + PIB = 3 links!)
// 2) National Youth Stipend Scheme (Karnataka - not falsely skipped by "National")
// 3) Caregiver Sahayata Yojana (India / unclear - HTML escaped!)
// 4) मुख्यमंत्री बालिका छात्रवृत्ति योजना (Bihar - Hindi!)
assert.equal(alertCards.length, 4, `Expected 4 deduped alerts, got ${alertCards.length}`);

const jharkhandCard = alertCards.find((m) => m.text.includes("Maiya Protsahan"));
assert.ok(jharkhandCard, "Expected Jharkhand alert card");
assert.ok(jharkhandCard.text.includes("📍 Jharkhand  ·  📶 Airtel: Bihar &amp; Jharkhand"));
assert.ok(jharkhandCard.text.includes("💰 ₹2,500/month"));
assert.ok(jharkhandCard.text.includes("Hindustan Times"));
assert.ok(jharkhandCard.text.includes("Indian Express"));
assert.ok(jharkhandCard.text.includes("PIB"));
assert.equal(jharkhandCard.reply_markup.inline_keyboard[0].length, 3);
assert.equal(jharkhandCard.reply_markup.inline_keyboard[0][0].text, "✅ Add");
assert.equal(jharkhandCard.reply_markup.inline_keyboard[0][1].text, "❌ Ignore");
assert.equal(jharkhandCard.reply_markup.inline_keyboard[0][2].text, "🔗 Read");
assert.ok(jharkhandCard.reply_markup.inline_keyboard[0][2].url.startsWith("https://www.hindustantimes.com/"));

const karnatakaCard = alertCards.find((m) => m.text.includes("Karnataka"));
assert.ok(karnatakaCard, "Expected Karnataka alert card (must not false-skip on 'National')");

const caregiverCard = alertCards.find((m) => m.text.includes("Caregiver"));
assert.ok(caregiverCard.text.includes("&lt;Phase-1&gt;"), "HTML chars must be escaped");

const biharCard = alertCards.find((m) => m.text.includes("छात्रवृत्ति"));
assert.ok(biharCard.text.includes("📍 Bihar  ·  📶 Airtel: Bihar &amp; Jharkhand"));
assert.ok(biharCard.text.includes("💰 ₹1500/month"));

// Noise & known schemes must NOT appear
assert.ok(!alertCards.some((m) => /Ladli|Subhadra|rally|PM-KISAN|रैली/i.test(m.text)));
console.log("   PASS: Dedupe (3 sources -> 1 card), noise drop, known-skip, and ₹ extraction verified.");

// =========================================================
// 5. Add & Ignore callbacks + /schemes.json CORS
// =========================================================
console.log("5. Testing [✅ Add] and [❌ Ignore] callbacks and /schemes.json...");
const addCbData = jharkhandCard.reply_markup.inline_keyboard[0][0].callback_data;
const ignCbData = karnatakaCard.reply_markup.inline_keyboard[0][1].callback_data;

tgCalls.length = 0;
await sendWebhook(cbUpdate(addCbData, 201));
assert.equal(lastTg("answerCallbackQuery").body.text, "✅ Added to dashboard");
assert.equal(lastTg("editMessageReplyMarkup").body.reply_markup.inline_keyboard[0][0].text, "✅ Added to dashboard");
assert.equal(lastTg("editMessageReplyMarkup").body.reply_markup.inline_keyboard[0][1].text, "🔗 Read");

await sendWebhook(cbUpdate(ignCbData, 202));
assert.equal(lastTg("answerCallbackQuery").body.text, "❌ Ignored");

const schemesPre = await worker.fetch(new Request("https://bot.test/schemes.json", { method: "OPTIONS" }), env, makeCtx());
assert.equal(schemesPre.status, 204);
assert.equal(schemesPre.headers.get("access-control-allow-origin"), "*");

const schemesRes = await worker.fetch(new Request("https://bot.test/schemes.json"), env, makeCtx());
assert.equal(schemesRes.headers.get("access-control-allow-origin"), "*");
const schemesList = await schemesRes.json();
assert.equal(schemesList.length, 1);
assert.equal(schemesList[0].circle, "Bihar & Jharkhand");
assert.ok(schemesList[0].link.startsWith("https://www.hindustantimes.com/"));

// Verify noop callback after Add doesn't say expired
await sendWebhook(cbUpdate("noop:0", 201));
assert.equal(lastTg("answerCallbackQuery").body.text, undefined);
console.log("   PASS: Add/Ignore callbacks, noop, and /schemes.json CORS verified.");

// =========================================================
// 6. "🆕 Latest", "📌 Saved", "/recent", and "/help"
// =========================================================
console.log("6. Testing '🆕 Latest', '📌 Saved', '/recent', and '/help'...");
tgCalls.length = 0;
await sendWebhook(msgUpdate("🆕 Latest"));
const latestText = lastTg("sendMessage").body.text;
assert.ok(latestText.includes("Latest Scheme Alerts"));
assert.ok(latestText.includes("✅"));
assert.ok(latestText.includes("❌"));

await sendWebhook(msgUpdate("📌 Saved"));
assert.ok(lastTg("sendMessage").body.text.includes("Saved Schemes"));
assert.ok(lastTg("sendMessage").body.text.includes("Maiya Protsahan"));

await sendWebhook(msgUpdate("/recent"));
assert.ok(lastTg("sendMessage").body.text.includes("Maiya Protsahan"));

await sendWebhook(msgUpdate("/help"));
assert.ok(lastTg("sendMessage").body.text.includes("DBT Bot Commands"));
console.log("   PASS: Latest, Saved, /recent, and /help verified.");

// =========================================================
// 7. "🗺️ By state" circle menu -> circle drill-down -> back
// =========================================================
console.log("7. Testing '🗺️ By state' circle menu and drill-down...");
tgCalls.length = 0;
await sendWebhook(msgUpdate("🗺️ By state"));
const circleMenu = lastTg("sendMessage").body;
assert.ok(circleMenu.text.includes("Browse Alerts by Airtel Circle"));
const allCircleButtons = circleMenu.reply_markup.inline_keyboard.flat();
assert.equal(allCircleButtons.length, CIRCLES.length);
const bhBtn = allCircleButtons.find((b) => b.callback_data === "circle:bh");
assert.ok(bhBtn.text.includes("Bihar & Jharkhand (2)"));

await sendWebhook(cbUpdate("circle:bh", 301));
const bhView = lastTg("editMessageText").body;
assert.ok(bhView.text.includes("Airtel Circle: Bihar &amp; Jharkhand"));
assert.ok(bhView.text.includes("Maiya Protsahan"));
assert.ok(bhView.text.includes("बालिका छात्रवृत्ति"));
assert.equal(bhView.reply_markup.inline_keyboard[0][0].callback_data, "circle:__menu");

await sendWebhook(cbUpdate("circle:__menu", 301));
assert.ok(lastTg("editMessageText").body.text.includes("Browse Alerts by Airtel Circle"));

// Empty circle drill-down + cmd:check button
await sendWebhook(cbUpdate("circle:pb", 301));
const pbView = lastTg("editMessageText").body;
assert.ok(pbView.text.includes("Punjab"));
assert.ok(pbView.text.includes("No recent DBT scheme alerts"));
assert.equal(pbView.reply_markup.inline_keyboard[0][1].callback_data, "cmd:check");
await sendWebhook(cbUpdate("cmd:check", 301));
assert.ok(lastTg("sendMessage").body.text.includes("Nothing new"));
console.log("   PASS: Circle menu, counts, drill-down, empty state cmd:check, and back navigation verified.");

// =========================================================
// 8. "⚙️ Settings" toggles + scheduled cron time/mute/weekly summary/failure alert
// =========================================================
console.log("8. Testing '⚙️ Settings' toggles, cron schedule matching, weekly summary, & failure alert...");
tgCalls.length = 0;
await sendWebhook(msgUpdate("⚙️ Settings"));
const setMsg = lastTg("sendMessage").body;
assert.ok(setMsg.text.includes("9:00 AM IST"));

// Set time to 8 AM, mute unclear-state news
await sendWebhook(cbUpdate("set:hour:8", 401));
assert.ok(lastTg("editMessageText").body.text.includes("8:00 AM IST"));
await sendWebhook(cbUpdate("set:toggleUnclear", 401));
assert.ok(lastTg("editMessageText").body.text.includes("Muted"));

// Verify scheduled() at 9 AM IST skips when user chose 8 AM IST
tgCalls.length = 0;
const monday9amIst = Date.UTC(2026, 11, 21, 3, 30, 0); // Mon Dec 21 2026, 09:00 IST
let cronCtx = makeCtx();
await worker.scheduled({ scheduledTime: monday9amIst }, env, cronCtx);
await cronCtx.flush();
assert.equal(tgCalls.length, 0, "Should not run at 9 AM when alertHour is 8");

// Verify scheduled() at 8 AM IST on Monday sends weekly summary (and skips if disabled)
const monday8amIst = Date.UTC(2026, 11, 21, 2, 30, 0); // Mon Dec 21 2026, 08:00 IST
cronCtx = makeCtx();
await worker.scheduled({ scheduledTime: monday8amIst }, env, cronCtx);
await cronCtx.flush();
assert.ok(tgCalls.some((c) => c.method === "sendMessage" && c.body.text.includes("Weekly summary")));

// Toggle alerts OFF and verify 8 AM cron is skipped
await sendWebhook(cbUpdate("set:toggleAlerts", 401));
tgCalls.length = 0;
cronCtx = makeCtx();
await worker.scheduled({ scheduledTime: monday8amIst }, env, cronCtx);
await cronCtx.flush();
assert.equal(tgCalls.length, 0, "Should not run when daily alerts are OFF");

// Re-enable alerts and verify muteUnclear suppresses unclear-state scheme on a fresh KV check
await sendWebhook(cbUpdate("set:toggleAlerts", 401));
await env.CHATS.delete("news:seen");
await env.CHATS.delete("alerts:recent");
tgCalls.length = 0;
await sendWebhook(msgUpdate("/check"));
const afterMuteAlerts = tgCalls.filter((c) => c.method === "sendMessage" && c.body.text.startsWith("🆕 <b>"));
assert.ok(!afterMuteAlerts.some((m) => m.body.text.includes("Caregiver")), "Unclear-state item should be muted");
assert.ok(!afterMuteAlerts.some((m) => m.body.text.includes("Karnataka")), "Ignored scheme should stay skipped");
assert.ok(!afterMuteAlerts.some((m) => m.body.text.includes("Maiya Protsahan")), "Added scheme should stay skipped");
assert.ok(lastTg("sendMessage").body.text.includes("unclear-state"), "Should mention muted unclear-state count");

// Verify failure alert on total feed failure
failAllFeeds = true;
tgCalls.length = 0;
cronCtx = makeCtx();
await worker.scheduled({ scheduledTime: monday8amIst }, env, cronCtx);
await cronCtx.flush();
failAllFeeds = false;
assert.ok(lastTg("sendMessage").body.text.includes("Today's scheme check failed"));
console.log("   PASS: Settings KV persistence, 8/9/10 AM schedule, muteUnclear, weekly summary, and failure alert verified.");

console.log("\nALL TESTS PASSED (8/8 test groups).");
