import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { resolvePgSsl } from './pool.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function getOrderedMigrationSqls(
  migrationsDir?: string
): Promise<Array<{ name: string; sql: string }>> {
  let resolvedDir = migrationsDir;
  if (!resolvedDir) {
    const localMigrations = path.join(__dirname, 'migrations');
    try {
      await fs.access(localMigrations);
      resolvedDir = localMigrations;
    } catch {
      resolvedDir = path.resolve(__dirname, '../../src/db/migrations');
    }
  }
  const entries = await fs.readdir(resolvedDir);
  const sqlFiles = entries.filter((f) => f.endsWith('.sql')).sort((a, b) => a.localeCompare(b));
  const out: Array<{ name: string; sql: string }> = [];
  for (const name of sqlFiles) {
    const sqlText = await fs.readFile(path.join(resolvedDir, name), 'utf8');
    out.push({ name, sql: sqlText });
  }
  return out;
}

export async function runMigrations(connectionString: string, appRoleName?: string) {
  const pool = new Pool({
    connectionString,
    ssl: resolvePgSsl(connectionString),
  });
  try {
    const migrations = await getOrderedMigrationSqls();
    for (const m of migrations) {
      await pool.query(m.sql);
    }

    if (appRoleName) {
      // Grant DML on all tables to appRoleName, then REVOKE UPDATE, DELETE on append-only tables
      await pool.query(`
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${appRoleName}') THEN
            GRANT USAGE ON SCHEMA public TO ${appRoleName};
            GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${appRoleName};
            GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${appRoleName};
            REVOKE UPDATE, DELETE ON audit_events FROM ${appRoleName};
            REVOKE UPDATE, DELETE ON stock_movements FROM ${appRoleName};
            REVOKE UPDATE, DELETE ON variance_explanations FROM ${appRoleName};
          END IF;
        END
        $$;
      `);
    }
  } finally {
    await pool.end();
  }
}

if (
  process.argv[1] &&
  (process.argv[1].endsWith('migrate.ts') || process.argv[1].endsWith('migrate.js'))
) {
  const url = process.env.MIGRATOR_DATABASE_URL || process.env.DATABASE_URL;
  if (!url) {
    console.error('Missing MIGRATOR_DATABASE_URL or DATABASE_URL');
    process.exit(1);
  }
  const startedAt = Date.now();
  runMigrations(url, 'app_user')
    .then(() => {
      console.log(`Migrations applied successfully (in ${Date.now() - startedAt}ms).`);
      process.exit(0);
    })
    .catch((err) => {
      console.error('Migration failed:', err);
      process.exit(1);
    });
}
