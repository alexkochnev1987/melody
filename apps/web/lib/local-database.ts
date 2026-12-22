const defaultDatabaseUrl = 'postgresql://melody_dev:melody_dev@127.0.0.1:55432/melody_dev';

export function localDatabaseUrl(): string {
  const connectionString = process.env.LOCAL_DATABASE_URL || defaultDatabaseUrl;
  const url = URL.parse(connectionString);
  if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['127.0.0.1', 'localhost', '[::1]', 'db'].includes(url.hostname) ||
      !url.username || !url.password || url.pathname.length < 2 || url.search) {
    throw new Error('LOCAL_DATABASE_URL must point to a local PostgreSQL database or the Docker Compose db service.');
  }
  return connectionString;
}
