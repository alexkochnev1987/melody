import 'server-only';
import { dangerouslyDeleteByTag } from '@vercel/functions';
import { roomCacheTag, ROOM_CACHE_TTL_SECONDS } from './room-cache';

export function publicRoomHeaders(room: string): HeadersInit {
  return {
    // Browsers must revalidate; only Vercel may share the public representation.
    'Cache-Control': 'public, max-age=0, must-revalidate',
    'Vercel-CDN-Cache-Control': `public, max-age=${ROOM_CACHE_TTL_SECONDS}`,
    'Vercel-Cache-Tag': roomCacheTag(room),
  };
}

export async function purgePublicRoom(room: string): Promise<void> {
  if (process.env.VERCEL !== '1') return;
  try {
    // Foreground revalidation: serving stale-while-revalidate is inappropriate for STOP.
    await dangerouslyDeleteByTag(roomCacheTag(room), { revalidationDeadlineSeconds: 0 });
  } catch (error) {
    // The database mutation already committed. Do not report a failed command.
    // The short CDN TTL bounds the lifetime of an unpurged response.
    console.warn('Room CDN invalidation failed', error);
  }
}
