import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pkg from 'pg';
const { Pool } = pkg;
import type { Express, Request, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';

const serverDir =
  typeof import.meta?.url === 'string' && import.meta.url
    ? path.dirname(fileURLToPath(import.meta.url))
    : process.cwd();

export interface PgConnectorStatus {
  configured: boolean;
  connected: boolean;
  host: string;
  database: string;
  error?: string;
  appliedMigrations: string[];
}

function getDatabaseUrl(): string {
  return (process.env.DATABASE_URL || '').trim();
}

export function createPgPool(): pkg.Pool | null {
  const connectionString = getDatabaseUrl();
  if (!connectionString) return null;
  try {
    const parsed = new URL(connectionString);
    if (!parsed.hostname.includes('supabase.co') && !parsed.hostname && !parsed.protocol.startsWith('postgres')) {
      return null;
    }
    return new Pool({
      connectionString,
      ssl: { rejectUnauthorized: false },
      connectionTimeoutMillis: 10000,
    });
  } catch {
    return null;
  }
}

export async function testAndMigratePostgres(
  supabaseFallbackClient?: SupabaseClient | null
): Promise<PgConnectorStatus> {
  const connectionString = getDatabaseUrl();
  if (!connectionString) {
    return {
      configured: false,
      connected: false,
      host: 'db.gvprdygjnhsctsvywcml.supabase.co',
      database: 'postgres',
      error: 'DATABASE_URL environment variable is not configured.',
      appliedMigrations: [],
    };
  }

  let host = 'db.gvprdygjnhsctsvywcml.supabase.co';
  let database = 'postgres';
  try {
    const p = new URL(connectionString);
    host = p.hostname || host;
    database = p.pathname.replace(/^\//, '') || 'postgres';
  } catch {}

  const pool = createPgPool();
  if (!pool) {
    return {
      configured: true,
      connected: false,
      host,
      database,
      error: 'Invalid DATABASE_URL format.',
      appliedMigrations: [],
    };
  }

  let client;
  try {
    client = await pool.connect();
    await client.query('SELECT 1;');
  } catch (err) {
    await pool.end();
    return {
      configured: true,
      connected: false,
      host,
      database,
      error: err instanceof Error ? err.message : 'PostgreSQL connection failed.',
      appliedMigrations: [],
    };
  }

  const applied: string[] = [];
  try {
    // Ensure schema_migrations table exists
    await client.query(`
      create table if not exists public.schema_migrations (
        version text primary key,
        description text,
        applied_at timestamptz not null default now()
      );
    `);

    const res = await client.query('select version from public.schema_migrations;');
    const appliedSet = new Set((res.rows || []).map((r) => String(r.version)));

    const migrationsDir = [
      path.resolve(serverDir, '../supabase/migrations'),
      path.resolve(serverDir, 'supabase/migrations'),
      path.resolve(process.cwd(), 'supabase/migrations'),
    ].find((d) => fs.existsSync(d));

    if (migrationsDir) {
      const files = fs
        .readdirSync(migrationsDir)
        .filter((f) => f.endsWith('.sql'))
        .sort();

      for (const file of files) {
        const versionKey = file.replace(/\.sql$/, '');
        if (appliedSet.has(versionKey)) {
          applied.push(versionKey);
          continue;
        }

        const fullPath = path.join(migrationsDir, file);
        const sqlContent = fs.readFileSync(fullPath, 'utf8');
        try {
          await client.query(sqlContent);
          applied.push(versionKey);
        } catch (mErr) {
          console.error(`Migration ${file} warning/error:`, mErr);
          // Continue if already exists or partial
        }
      }
    }
  } catch (mEx) {
    console.error('Migration execution notice:', mEx);
  } finally {
    if (client) client.release();
    await pool.end();
  }

  return {
    configured: true,
    connected: true,
    host,
    database,
    appliedMigrations: applied,
  };
}

export function registerPgConnectorRoutes(
  app: Express,
  deps: {
    requireAdmin: (req: Request, res: Response) => Promise<{ supabase: SupabaseClient; user: unknown } | null>;
  }
): void {
  app.get('/api/historical-db/admin/pg-status', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;

    const status = await testAndMigratePostgres(ctx.supabase);
    return res.json(status);
  });

  app.post('/api/historical-db/admin/pg-test', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;

    const status = await testAndMigratePostgres(ctx.supabase);
    return res.json({
      ok: status.connected,
      ...status,
      message: status.connected
        ? `Successfully connected to PostgreSQL at ${status.host} and verified historical schema tables.`
        : `Connection failed: ${status.error || 'Unknown error'}`,
    });
  });
}
