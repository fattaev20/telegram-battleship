export interface Env {
  ROOM: DurableObjectNamespace;
  MATCH: DurableObjectNamespace;
  DB: D1Database;
  ASSETS: Fetcher;
  BOT_TOKEN: string;
  WEBHOOK_SECRET: string;
  BOT_USERNAME: string;
  APP_SHORT_NAME: string;
  /** "1" enables fake logins (`dev:<id>:<name>`) for local testing outside Telegram. Never set in production. */
  DEV?: string;
}

/** Link that opens the Mini App straight into a room, crediting the inviter for referrals. */
export function appLink(env: Env, payload = ''): string {
  // Empty APP_SHORT_NAME = the bot's main Mini App (BotFather > Bot Settings > Configure Mini App).
  const base = env.APP_SHORT_NAME ? `https://t.me/${env.BOT_USERNAME}/${env.APP_SHORT_NAME}` : `https://t.me/${env.BOT_USERNAME}`;
  return payload ? `${base}?startapp=${payload}` : env.APP_SHORT_NAME ? base : `${base}?startapp`;
}

export function roomPayload(roomId: string, inviter?: number | string): string {
  return inviter ? `${roomId}_${inviter}` : roomId;
}
