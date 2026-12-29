-- Periods when the helpdesk SLA clock is stopped (Menunggu, Selesai, Ditutup)
alter table public.issues_app
  add column if not exists sla_pause_log jsonb not null default '[]'::jsonb;

notify pgrst, 'reload schema';
