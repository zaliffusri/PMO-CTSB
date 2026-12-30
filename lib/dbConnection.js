/** Build Postgres connection string for schema migrations. */
export function getSupabaseDbUrl() {
  const base = process.env.SUPABASE_URL || '';
  const match = base.match(/https:\/\/([^.]+)\.supabase\.co/i);
  const explicit = process.env.SUPABASE_DB_URL || process.env.DATABASE_URL;
  if (explicit) {
    // Preview/staging may inherit the production database URL; never use another project's database there.
    if (process.env.VERCEL_ENV === 'preview' && !(match && explicit.includes(match[1]))) {
      console.warn('Database URL ignored: it does not belong to the SUPABASE_URL project.');
      return null;
    }
    return explicit;
  }
  const password = process.env.SUPABASE_DB_PASSWORD;
  if (password && match) {
    const ref = match[1];
    const host = process.env.SUPABASE_DB_HOST || 'aws-0-ap-southeast-1.pooler.supabase.com';
    return `postgresql://postgres.${ref}:${encodeURIComponent(password)}@${host}:6543/postgres`;
  }
  return null;
}
