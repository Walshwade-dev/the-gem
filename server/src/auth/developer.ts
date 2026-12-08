import { asc } from 'drizzle-orm';
import { AppConfig, parseCsvEnv } from '../config.js';
import type { AppDb } from '../db/pool.js';
import { masters } from '../db/schema.js';

export async function getPrimaryDeveloperMaster(db: AppDb) {
  const [primary] = await db
    .select()
    .from(masters)
    .orderBy(asc(masters.createdAt))
    .limit(1);
  return primary ?? null;
}

export function isDeveloperIdentity(
  config: AppConfig,
  opts: { email?: string | null; clerkUserId?: string | null }
): boolean {
  const devEmails = parseCsvEnv(config.DEVELOPER_EMAILS);
  const devClerkIds = (config.DEVELOPER_CLERK_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (opts.email && devEmails.includes(opts.email.trim().toLowerCase())) {
    return true;
  }
  if (opts.clerkUserId && devClerkIds.includes(opts.clerkUserId.trim())) {
    return true;
  }
  return false;
}

export async function isDeveloperAccount(
  db: AppDb,
  config: AppConfig,
  opts: { masterId?: string; email?: string | null; clerkUserId?: string | null }
): Promise<boolean> {
  if (isDeveloperIdentity(config, opts)) {
    return true;
  }
  const primary = await getPrimaryDeveloperMaster(db);
  if (!primary) return false;
  if (opts.masterId && primary.id === opts.masterId) return true;
  if (opts.clerkUserId && primary.clerkUserId === opts.clerkUserId) return true;
  return false;
}
