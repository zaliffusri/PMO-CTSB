-- Reserve every helpdesk ticket number that has been used, including deleted tickets.
create table if not exists public.helpdesk_used_ticket_nos (
  ticket_no text primary key,
  remembered_at timestamptz not null default now()
);

alter table public.helpdesk_used_ticket_nos enable row level security;

insert into public.helpdesk_used_ticket_nos (ticket_no)
select distinct upper(btrim(ticket_no))
from public.issues_app
where ticket_no is not null and btrim(ticket_no) <> ''
on conflict (ticket_no) do nothing;

insert into public.helpdesk_used_ticket_nos (ticket_no)
select distinct upper(btrim(external_ticket_ref))
from public.issues_app
where external_ticket_ref is not null and btrim(external_ticket_ref) <> ''
on conflict (ticket_no) do nothing;

create unique index if not exists issues_app_ticket_no_uidx
  on public.issues_app (upper(ticket_no));

create unique index if not exists issues_app_external_ticket_ref_uidx
  on public.issues_app (upper(btrim(external_ticket_ref)))
  where external_ticket_ref is not null and btrim(external_ticket_ref) <> '';
