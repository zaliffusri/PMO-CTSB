-- Helpdesk working-hours SLA, severity, and contribution clocks
alter table public.issues_app
  add column if not exists severity text,
  add column if not exists client_severity text,
  add column if not exists client_priority text,
  add column if not exists submitted_at timestamptz,
  add column if not exists closed_at timestamptz,
  add column if not exists sla_hours numeric,
  add column if not exists sla_due_at timestamptz,
  add column if not exists sla_clock text,
  add column if not exists assignment_log jsonb not null default '[]'::jsonb,
  add column if not exists classification_log jsonb not null default '[]'::jsonb,
  add column if not exists csat_score integer,
  add column if not exists csat_comment text;

update public.issues_app
set
  severity = coalesce(severity, priority, 'medium'),
  client_severity = coalesce(client_severity, severity, priority, 'medium'),
  client_priority = coalesce(client_priority, priority, 'medium'),
  submitted_at = coalesce(submitted_at, created_at),
  closed_at = case
    when status = 'closed' then coalesce(closed_at, resolved_at, updated_at)
    else closed_at
  end
where true;
