import { Pool, QueryResult, QueryResultRow } from 'pg';
import { config } from '../config.js';

const effectiveMax =
  process.env.VERCEL === '1' ? Math.min(config.dbPoolMax, 3) : config.dbPoolMax;

export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: effectiveMax,
  idleTimeoutMillis: process.env.VERCEL === '1' ? 10_000 : 30_000,
  connectionTimeoutMillis: 10_000,
  ssl: config.dbSsl ? { rejectUnauthorized: false } : undefined,
});

pool.on('error', (err) => {
  console.error('[db] Unexpected idle client error:', err.message);
});

export async function query<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  return pool.query<T>(sql, params);
}

export async function checkDbHealth(): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}
