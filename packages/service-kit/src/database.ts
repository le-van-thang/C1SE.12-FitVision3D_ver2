import pg from 'pg';
import { getSharedEnv } from './env.js';

const { Pool } = pg;

export interface ServiceDatabase {
  schema: string;
  pool: pg.Pool;
  query: <T = any>(text: string, params?: any[]) => Promise<T[]>;
  testConnection: () => Promise<boolean>;
  closePool: () => Promise<void>;
}

const SAFE_SCHEMA_REGEX = /^[a-z_][a-z0-9_]*$/i;

export function createServiceDatabase(schema: 'auth' | 'commerce' | 'measurement' | 'public'): ServiceDatabase {
  if (!SAFE_SCHEMA_REGEX.test(schema)) {
    throw new Error(`Invalid schema name: ${schema}`);
  }

  const shared = getSharedEnv();
  const searchPathValue = schema === 'public' ? 'public' : `${schema},public`;
  const searchPathSql = schema === 'public' ? 'SET search_path TO public' : `SET search_path TO ${schema}, public`;

  const databaseUrl = (process.env.DATABASE_URL || '').trim();
  const useSsl =
    process.env.DB_SSL === 'true' ||
    databaseUrl.includes('sslmode=require') ||
    databaseUrl.includes('neon.tech') ||
    databaseUrl.includes('supabase.co');

  const pool = databaseUrl
    ? new Pool({
        connectionString: databaseUrl,
        ssl: useSsl ? { rejectUnauthorized: false } : undefined,
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 10000,
      })
    : new Pool({
        host: shared.DB_HOST,
        port: shared.DB_PORT,
        user: shared.DB_USER,
        password: shared.DB_PASSWORD,
        database: shared.DB_NAME,
        options: `-c search_path=${searchPathValue}`,
        ssl: useSsl ? { rejectUnauthorized: false } : undefined,
        max: 15,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 5000,
      });

  if (databaseUrl && schema !== 'public') {
    pool.on('connect', (client) => {
      void client.query(`CREATE SCHEMA IF NOT EXISTS ${schema}; ${searchPathSql}`).catch(() => undefined);
    });
  }

  pool.on('error', (err) => {
    console.warn(`[Postgres:${schema} Pool Warn]:`, err.message);
  });

  async function query<T = any>(text: string, params?: any[]): Promise<T[]> {
    const result = await pool.query(text, params);
    return result.rows as T[];
  }

  async function testConnection(): Promise<boolean> {
    try {
      await pool.query(`CREATE SCHEMA IF NOT EXISTS ${schema}; ${searchPathSql}; SELECT 1`);
      return true;
    } catch (err: any) {
      console.warn(`[PostgreSQL:${schema}] Fallback notice (${err?.message || 'not connected'})`);
      return false;
    }
  }

  async function closePool(): Promise<void> {
    await pool.end();
  }

  return { schema, pool, query, testConnection, closePool };
}

