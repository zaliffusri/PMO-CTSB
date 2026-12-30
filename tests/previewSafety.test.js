import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../db/store.js', () => ({ store: { getSettings: async () => ({}) } }));

import { getSupabaseDbUrl } from '../lib/dbConnection.js';
import { resolveSmtpConfig } from '../lib/smtpConfig.js';

const PROD_DB = 'postgresql://postgres.prodref:x@pooler.example.com:6543/postgres';
const STAGING_DB = 'postgresql://postgres.stagingref:x@pooler.example.com:6543/postgres';

describe('preview deployments stay away from production', () => {
  beforeEach(() => {
    vi.stubEnv('SUPABASE_URL', 'https://stagingref.supabase.co');
    vi.stubEnv('DATABASE_URL', '');
    vi.stubEnv('SMTP_SERVICE', '');
    vi.stubEnv('SMTP_HOST', 'smtp.example.com');
    vi.stubEnv('SMTP_PORT', '587');
    vi.stubEnv('SMTP_USER', 'user');
    vi.stubEnv('SMTP_PASS', 'pass');
    vi.stubEnv('SMTP_FROM', 'pmo@example.com');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('ignores a database URL from another project on preview', () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('SUPABASE_DB_URL', PROD_DB);
    expect(getSupabaseDbUrl()).toBeNull();
    vi.stubEnv('SUPABASE_DB_URL', STAGING_DB);
    expect(getSupabaseDbUrl()).toBe(STAGING_DB);
  });

  it('leaves production database URLs alone', () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('SUPABASE_DB_URL', PROD_DB);
    expect(getSupabaseDbUrl()).toBe(PROD_DB);
  });

  it('does not use inherited SMTP values on preview', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    expect((await resolveSmtpConfig()).configured).toBe(false);
    vi.stubEnv('VERCEL_ENV', 'production');
    expect((await resolveSmtpConfig()).configured).toBe(true);
  });
});
