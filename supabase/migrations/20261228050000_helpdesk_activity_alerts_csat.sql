-- Helpdesk history and comments, SLA alert state, client feedback links, and SLA settings
alter table public.issues_app
  add column if not exists activity_log jsonb not null default '[]'::jsonb,
  add column if not exists sla_alert_state text,
  add column if not exists csat_token text,
  add column if not exists csat_submitted_at timestamptz;

create unique index if not exists idx_issues_app_csat_token
  on public.issues_app (csat_token)
  where csat_token is not null;

alter table public.settings_app
  add column if not exists helpdesk_sla jsonb;

notify pgrst, 'reload schema';
