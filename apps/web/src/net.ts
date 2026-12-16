import { useEffect, useRef, useState } from 'preact/hooks';
import type { ClientMsg, GameView, ServerMsg } from '@battleship/shared';
import { api } from './tg';

/** Server clock minus local clock, so countdowns and reload bars match the server. */
let clockOffset = 0;
export const serverNow = () => Date.now() + clockOffset;

/** Live connection to a room's Durable Object, with automatic reconnect. */
export function useRoom(room: string, ref?: string) {
  const [game, setGame] = useState<GameView | null>(null);
  const [you, setYou] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [online, setOnline] = useState(false);
  const ws = useRef<WebSocket | null>(null);

  useEffect(() => {
    let closed = false;
    let retry = 0;
    let timer: number | undefined;
    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const params: Record<string, string> = { room };
      if (ref) params.ref = ref;
      const sock = new WebSocket(`${proto}://${location.host}${api('/api/ws', params)}`);
      ws.current = sock;
      sock.onopen = () => {
        retry = 0;
        setOnline(true);
      };
      sock.onmessage = (e) => {
        const msg = JSON.parse(e.data) as ServerMsg;
        if (msg.t === 'state') {
          clockOffset = msg.now - Date.now();
          setGame(msg.game);
          setYou(msg.you);
        } else if (msg.t === 'error') {
          setError(msg.msg);
          setTimeout(() => setError(null), 2500);
        } else if (msg.t === 'info') {
          setInfo(msg.msg);
          setTimeout(() => setInfo(null), 3000);
        }
      };
      sock.onclose = () => {
        setOnline(false);
        if (closed) return;
        timer = window.setTimeout(connect, Math.min(8000, 500 * 2 ** retry++));
      };
    };
    connect();
    const onVisible = () => {
      if (document.visibilityState === 'visible' && ws.current?.readyState === WebSocket.CLOSED) connect();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      closed = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
      ws.current?.close();
    };
  }, [room, ref]);

  const send = (m: ClientMsg) => ws.current?.readyState === WebSocket.OPEN && ws.current.send(JSON.stringify(m));
  return { game, you, error, info, online, send };
}

export function useNow(ms = 250): number {
  const [now, setNow] = useState(serverNow());
  useEffect(() => {
    const t = setInterval(() => setNow(serverNow()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}
