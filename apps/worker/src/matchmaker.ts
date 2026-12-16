import { DurableObject } from 'cloudflare:workers';
import { newRoomId } from '@battleship/shared';
import type { Env } from './env';

interface Waiting {
  room: string;
  uid: string;
  at: number;
}

const WAIT_MS = 20_000;

/** Single global instance pairing random players into duels. */
export class Matchmaker extends DurableObject<Env> {
  async fetch(req: Request): Promise<Response> {
    const uid = req.headers.get('x-user-id')!;
    const now = Date.now();
    const w = await this.ctx.storage.get<Waiting>('w');
    if (w && now - w.at < WAIT_MS) {
      if (w.uid === uid) return Response.json({ room: w.room });
      await this.ctx.storage.delete('w');
      return Response.json({ room: w.room });
    }
    const room = newRoomId('duel');
    await this.ctx.storage.put('w', { room, uid, at: now } satisfies Waiting);
    return Response.json({ room });
  }
}
