import 'server-only';
import { Pool as NeonPool } from '@neondatabase/serverless';
import { Pool as PostgresPool } from 'pg';
import { localDatabaseUrl } from './local-database';

type QueryResult<T> = { rows: T[] };
type QueryClient = {
  query<T>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
};
export type DatabaseClient = QueryClient & {
  transaction<T>(operation: (client: QueryClient) => Promise<T>): Promise<T>;
};
type SqlQuery = (sql: string, params?: unknown[]) => Promise<QueryResult<unknown>>;
type SqlPool = {
  query: SqlQuery;
  connect(): Promise<{ query: SqlQuery; release(): void }>;
};

const globalDb = globalThis as typeof globalThis & {
  melodyLocalPool?: PostgresPool;
  melodyPool?: NeonPool;
};

export function databasePool(): NeonPool | PostgresPool {
  if (process.env.NODE_ENV === 'development') {
    return globalDb.melodyLocalPool ??= new PostgresPool({ connectionString: localDatabaseUrl(), max: 3, ssl: false });
  }
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL required for deployment');
  return globalDb.melodyPool ??= new NeonPool({ connectionString: process.env.DATABASE_URL, max: 3 });
}

export async function database(): Promise<DatabaseClient> {
  const pool: SqlPool = databasePool();
  return {
    query: async <T>(sql: string, params?: unknown[]) => ({ rows: (await pool.query(sql, params)).rows as T[] }),
    transaction: async <T>(operation: (client: QueryClient) => Promise<T>) => {
      const connection = await pool.connect();
      try {
        await connection.query('BEGIN');
        const result = await operation({ query: async <R>(sql: string, params?: unknown[]) => ({ rows: (await connection.query(sql, params)).rows as R[] }) });
        await connection.query('COMMIT');
        return result;
      } catch (error) {
        await connection.query('ROLLBACK');
        throw error;
      } finally {
        connection.release();
      }
    },
  };
}
