import { useEffect, useRef, useState } from 'preact/hooks';
import type { ClientMsg, GameView, ServerMsg, Shot } from '@battleship/shared';
import { api } from './tg';

export interface Ping {
  from: string;
  shot: Shot;
  at: number;
}

/** Live connection to a room's Durable Object, with automatic reconnect. */
export function useRoom(room: string, ref?: string) {
  const [game, setGame] = useState<GameView | null>(null);
  const [you, setYou] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [online, setOnline] = useState(false);
  const [pings, setPings] = useState<Ping[]>([]);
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
          setGame(msg.game);
          setYou(msg.you);
        } else if (msg.t === 'error') {
          setError(msg.msg);
          setTimeout(() => setError(null), 3000);
        } else if (msg.t === 'info') {
          setInfo(msg.msg);
          setTimeout(() => setInfo(null), 3000);
        } else if (msg.t === 'ping') {
          setPings((p) => [...p.filter((x) => Date.now() - x.at < 4000), { ...msg, at: Date.now() }]);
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
  return { game, you, error, info, online, pings, send };
}

export function useNow(ms = 250): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}
