import { networkInterfaces } from 'node:os';

export async function GET(request: Request) {
  const url = new URL(request.url);
  if (process.env.NODE_ENV !== 'development' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    return Response.json({ origin: null }, { headers: { 'Cache-Control': 'no-store' } });
  }
  // In Docker the detected address is the container bridge, not the LAN IP
  // of the computer. Only advertise an explicitly configured origin there.
  const configured = process.env.MELODY_PUBLIC_ORIGIN;
  if (configured) {
    try {
      const publicUrl = new URL(configured);
      if (['http:', 'https:'].includes(publicUrl.protocol) && !publicUrl.username &&
        !publicUrl.password && publicUrl.pathname === '/' && !publicUrl.search && !publicUrl.hash) {
        return Response.json({ origin: publicUrl.origin }, { headers: { 'Cache-Control': 'no-store' } });
      }
    } catch { /* Invalid configuration must not advertise a broken URL. */ }
  }
  if (process.env.MELODY_DOCKER_DEV === '1') {
    return Response.json({ origin: null }, { headers: { 'Cache-Control': 'no-store' } });
  }
  const interfaces = networkInterfaces();
  const addresses = [...(interfaces.en0 ?? []), ...Object.entries(interfaces).filter(([name]) => name !== 'en0').flatMap(([, list]) => list ?? [])];
  const address = addresses.find(item => item.family === 'IPv4' && !item.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(item.address));
  return Response.json({ origin: address ? `http://${address.address}:${url.port || '3000'}` : null }, { headers: { 'Cache-Control': 'no-store' } });
}
