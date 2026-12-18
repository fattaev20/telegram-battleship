# ⚓ Telegram Battleship

Multiplayer Battleship as a Telegram Mini App, built to spread through chats. Runs entirely on Cloudflare's free tier.

## Modes
| Mode | Players | Board | Turns |
|---|---|---|---|
| ⚔️ Duel | 2 | 10×10, ships 5-4-3-3-2 | Alternate; a hit shoots again (30 s) |
| 💥 Battle Royale | 3–6 | One map split into a 6×6 zone per player, 3 ships (3-2-2) each | Turns: fire at any enemy zone; a hit shoots again; last fleet afloat wins |
| 🤝 Team duel | 2v2 / 3v3 | 6×6 zone each, 3 ships | Battle Royale in two teams: fire at any enemy zone, a hit shoots again, last team afloat wins |

Ships can't touch (not even diagonally). Bots fill empty seats; quick match falls back to a bot after 10 s. Three idle turns forfeit.

## Viral loops
- **Invite links open straight into the room**: `t.me/<bot>/<app>?startapp=<room>_<inviterId>`; the inviter gets referral credit for new players.
- **In-app sharing** keeps the game open (`WebApp.shareMessage` with prepared inline messages; falls back to the share sheet).
- **Languages**: English, Russian, Uzbek. Picked from the Telegram language, switchable on the home screen.
- **Inline mode**: type `@<bot>` in any chat to send a duel / Battle Royale / team duel challenge.
- **Group lobbies**: `/battle`, `/duel`, `/teams` post a live card ("3/6 joined", countdown, ⏱ +30s button) that turns into results + a Rematch button. Group games wait 60 s for players (extendable), then fill empty seats with bots.
- **Group scoreboard**: a pinned message per group (`/board`) with live battles and the group leaderboard, updated automatically.
- **Result cards**: "Share result" posts your stats with a "Challenge me" button into a room you're waiting in.
- **Retention**: daily streaks, global and per-group leaderboards (`/top`), group rankings.

## Architecture
```
packages/shared   game rules, AI, views, protocol (pure TS, unit tested)
apps/worker       Cloudflare Worker: grammY webhook, /api, static assets
                  Room DO      one per match: authoritative state, WebSockets (hibernation), alarms for timers/bots
                  Matchmaker DO  pairs quick-match players
                  D1           users, streaks, referrals, group stats
apps/web          Preact + Vite Mini App (served by the same Worker)
```

## Setup (about 10 minutes)
1. **Bot**: in [@BotFather](https://t.me/BotFather): `/newbot`, then `/setinline` (enable inline mode, placeholder e.g. "Challenge…"), then `/newapp` (short name e.g. `play`, URL filled in after step 4). Optionally `/setjoingroups` → Enable.
2. **Install**: `npm install`
3. **Cloudflare** (free account): `cd apps/worker && npx wrangler login && npx wrangler d1 create battleship` and paste the `database_id` into `apps/worker/wrangler.jsonc`. Set `BOT_USERNAME` and `APP_SHORT_NAME` there too.
4. **Secrets & DB**:
   ```sh
   npx wrangler secret put BOT_TOKEN        # from BotFather
   npx wrangler secret put WEBHOOK_SECRET   # any random string, letters/digits only
   npm run db:init
   # existing databases created before the scoreboard: npx wrangler d1 execute battleship --remote --file=migrations/0002_board.sql
   ```
5. **Deploy** (from repo root): `VITE_BOT_USERNAME=<bot> VITE_APP_SHORT_NAME=play npm run deploy`. Note the `https://telegram-battleship.<you>.workers.dev` URL.
6. **Wire up**: set that URL as the Mini App URL in BotFather (`/myapps` → Edit Web App URL), then run `curl -X POST "https://<worker-url>/setup?key=<WEBHOOK_SECRET>"` once to register the webhook and commands.

## Local development
```sh
cp apps/worker/.dev.vars.example apps/worker/.dev.vars
npm run db:init:local -w apps/worker
npm run dev:worker          # API + DOs on :8787
npm run dev:web             # Mini App on :5173, open http://localhost:5173/?dev=1:Alice
npm test                    # game rules
```
With `DEV=1` the API accepts fake logins (`dev:<id>:<name>`) so you can open several browser tabs as different players. Never set `DEV` in production.

## Later
Referral rewards (skins/themes), Telegram Stars cosmetics, tournaments, ranked rating, Battle Royale on a shared ocean, crew-vote mode for groups, i18n.
