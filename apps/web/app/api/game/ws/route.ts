import { connection } from 'next/server';
import { upgradeWebSocket } from '@vercel/functions';
import { database } from '@/lib/db';
import { realtimeAvailable, subscribeRoom } from '@/lib/room-pubsub';

const headers = { 'Cache-Control': 'private, no-store' };
export const maxDuration = 300;

export async function GET(req: Request) {
  await connection();
  if (!realtimeAvailable()) return new Response('Realtime unavailable', { status: 503, headers });
  const url = new URL(req.url);
  const room = url.searchParams.get('room');
  const origin = req.headers.get('origin');
  if (origin) {
    try {
      if (new URL(origin).host !== (req.headers.get('host') ?? url.host)) {
        return new Response('Forbidden origin', { status: 403, headers });
      }
    } catch { return new Response('Forbidden origin', { status: 403, headers }); }
  }
  if (!room || !/^[A-Z0-9]{6}$/.test(room)) return new Response('Invalid room', { status: 400, headers });
  if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
    return new Response('WebSocket required', { status: 426, headers });
  }
  const db = await database();
  if (!(await db.query('SELECT 1 FROM rooms WHERE id = $1', [room])).rows.length) {
    return new Response('Room not found', { status: 404, headers });
  }
  // Same public room-code access as the existing GET. No bearer credentials or
  // private host song are ever transmitted over this read-only socket.
  return upgradeWebSocket(ws => {
    let subscription: ReturnType<typeof subscribeRoom> | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let alive = true;
    let ready = false;
    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (timer) clearInterval(timer);
      subscription?.close();
    };
    const close = () => {
      cleanup();
      if (ws.readyState === 1) ws.close(1012, 'Resynchronize');
    };
    const send = (payload: unknown) => {
      if (closed || ws.readyState !== 1) return;
      if (ws.bufferedAmount > 128 * 1024) { close(); return; }
      try { ws.send(JSON.stringify(payload)); } catch { close(); }
    };
    ws.on('close', cleanup);
    ws.on('error', close);
    ws.on('pong', () => { alive = true; });
    ws.on('message', () => close()); // This is a read-only channel.
    try {
      subscription = subscribeRoom({ room, message: event => { if (ready) send(event); }, failed: close });
      void subscription.ready.then(() => {
        if (closed) return;
        ready = true;
        send({ type: 'ready' });
        if (closed) return;
        timer = setInterval(() => {
          if (!alive) { close(); return; }
          alive = false;
          try { ws.ping(); send({ type: 'heartbeat' }); } catch { close(); }
        }, 10_000);
      }).catch(close);
    } catch { close(); }
  }, { maxPayload: 1024 });
}
