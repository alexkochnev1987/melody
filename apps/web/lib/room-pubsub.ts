import 'server-only';
import { Client } from '@neondatabase/serverless';
import { createRoomPatch, decodeRoomMessage, encodeRoomNotification, type RoomMessage } from './game-realtime';
import type { Game } from './game';
import { directDatabaseUrl } from './room-realtime-config';

const CHANNEL = 'melody_room_updates_v1';
const MAX_SUBSCRIBERS = 100;
type Query = { query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> };
type Subscriber = { room: string; message: (event: RoomMessage) => void; failed: () => void };
type Hub = {
  client: Client; ready: Promise<void>; subscribers: Set<Subscriber>; closed: boolean;
  healthTimer?: ReturnType<typeof setInterval>; healthTimeout?: ReturnType<typeof setTimeout>;
};
let hub: Hub | undefined;

let configurationWarningLogged = false;

export function realtimeAvailable(): boolean {
  if (process.env.NODE_ENV === 'development' || process.env.VERCEL !== '1') return false;
  if (directDatabaseUrl(process.env)) return true;
  if (!configurationWarningLogged) {
    configurationWarningLogged = true;
    console.error('Room realtime unavailable: DATABASE_URL_UNPOOLED must be a direct connection to the DATABASE_URL database');
  }
  return false;
}

/** Called inside the same transaction as UPDATE rooms. NOTIFY is delivered only on COMMIT. */
export async function publishRoomChange(tx: Query, before: Game, after: Game) {
  if (!realtimeAvailable() || before.revision === after.revision) return;
  await tx.query('SELECT pg_notify($1, $2)', [CHANNEL, encodeRoomNotification(createRoomPatch(before, after))]);
}

/** Wake existing clients immediately; their authoritative REST read returns 404. */
export async function publishRoomDeletion(tx: Query, state: Game) {
  if (!realtimeAvailable()) return;
  await tx.query('SELECT pg_notify($1, $2)', [CHANNEL, JSON.stringify({
    type: 'resync', room: state.id, revision: (state.revision ?? 0) + 1,
  } satisfies RoomMessage)]);
}

function dispose(value: Hub, failed: boolean) {
  if (value.closed) return;
  value.closed = true;
  clearInterval(value.healthTimer);
  clearTimeout(value.healthTimeout);
  if (hub === value) hub = undefined;
  const subscribers = [...value.subscribers];
  value.subscribers.clear();
  if (failed) for (const subscriber of subscribers) subscriber.failed();
  void value.client.end().catch(() => {});
}

function getHub(): Hub {
  if (hub && !hub.closed) return hub;
  const connectionString = directDatabaseUrl(process.env);
  if (!connectionString) throw new Error('Room realtime database configuration is invalid');
  const client = new Client({ connectionString, connectionTimeoutMillis: 5000 });
  const value: Hub = { client, ready: Promise.resolve(), subscribers: new Set(), closed: false };
  hub = value;
  client.on('error', () => dispose(value, true));
  client.on('end', () => dispose(value, true));
  client.on('notification', notification => {
    if (notification.channel !== CHANNEL || !notification.payload) return;
    const event = decodeRoomMessage(notification.payload);
    if (!event || !('room' in event)) {
      // An unknown publication must not leave the connected clients silently stale.
      dispose(value, true);
      return;
    }
    for (const subscriber of value.subscribers) {
      if (subscriber.room === event.room) subscriber.message(event);
    }
  });
  value.ready = (async () => {
    await client.connect();
    if (value.closed) { await client.end(); throw new Error('Realtime subscriber closed'); }
    await client.query('LISTEN ' + CHANNEL);
    if (value.closed) return;
    // A socket heartbeat alone is insufficient if the DB listener is hung.
    // Probe once per instance, not once per participant or room.
    value.healthTimer = setInterval(() => {
      if (value.closed || value.healthTimeout) return;
      value.healthTimeout = setTimeout(() => dispose(value, true), 3000);
      const rooms = [...new Set([...value.subscribers].map(subscriber => subscriber.room))];
      // The revision watermark also catches a silent missed final notification,
      // e.g. a writer from a deployment where realtime was disabled.
      void client.query('SELECT id, state->>\'revision\' AS revision FROM rooms WHERE id = ANY($1::text[])', [rooms]).then(result => {
        clearTimeout(value.healthTimeout);
        value.healthTimeout = undefined;
        if (value.closed) return;
        const revisions = new Map(result.rows.map(row => [String(row.id), Number(row.revision)]));
        for (const subscriber of value.subscribers) {
          const revision = revisions.get(subscriber.room);
          if (revision === undefined) {
            subscriber.failed(); // Deleted room or a missed deletion notification.
          } else if (Number.isSafeInteger(revision)) {
            subscriber.message({ type: 'resync', room: subscriber.room, revision });
          }
        }
      }).catch(() => dispose(value, true));
    }, 10_000);
  })().catch(error => {
    dispose(value, true);
    throw error;
  });
  return value;
}

/** One direct Neon connection per warm instance, shared across its rooms. */
export function subscribeRoom(subscriber: Subscriber): { ready: Promise<void>; close: () => void } {
  const value = getHub();
  if (value.subscribers.size >= MAX_SUBSCRIBERS) throw new Error('Realtime instance is full');
  value.subscribers.add(subscriber);
  return {
    ready: value.ready,
    close() {
      value.subscribers.delete(subscriber);
      if (!value.subscribers.size) dispose(value, false);
    },
  };
}
