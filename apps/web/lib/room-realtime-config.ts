/** The LISTEN connection must be direct and use the writer's database/branch. */
export function directDatabaseUrl(env: Record<string, string | undefined>): string | undefined {
  const direct = env.DATABASE_URL_UNPOOLED;
  if (!direct || !env.DATABASE_URL) return undefined;
  try {
    const listener = new URL(direct);
    const writer = new URL(env.DATABASE_URL);
    const isPostgres = (url: URL) => ['postgres:', 'postgresql:'].includes(url.protocol);
    return isPostgres(listener) && isPostgres(writer) &&
      !listener.hostname.includes('-pooler') &&
      writer.hostname.replace(/-pooler(?=\.)/, '') === listener.hostname &&
      (writer.port || '5432') === (listener.port || '5432') &&
      writer.pathname === listener.pathname ? direct : undefined;
  } catch { return undefined; }
}
