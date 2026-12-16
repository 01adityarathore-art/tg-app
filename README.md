# tg-app — Telegram Mini App + bot (starter)

- `index.html` — the Mini App, hosted on GitHub Pages: https://01adityarathore-art.github.io/tg-app/
- `worker/` — the bot, a Cloudflare Worker (free tier).

## Deploy the bot (you do this; keep the token out of code and chat)
1. Get a fresh token from @BotFather (`/revoke` the old one first).
2. In `worker/`:
   ```
   npx wrangler login
   npx wrangler secret put BOT_TOKEN        # paste token here
   npx wrangler secret put WEBHOOK_SECRET   # any random string, letters/digits/_-
   npx wrangler deploy
   ```
3. Open `https://tg-app-bot.<your-subdomain>.workers.dev/setup?key=<WEBHOOK_SECRET>` once.
4. In Telegram send `/start` to your bot → tap **Open app** → type text → **Send to bot**.

Note: "Send to bot" (`sendData`) only works when the app is opened from the keyboard button sent by `/start`.
