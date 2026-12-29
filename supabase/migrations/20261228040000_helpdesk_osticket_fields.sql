-- osTicket client-portal fields on PMO helpdesk tickets
alter table public.issues_app
  add column if not exists help_topic text,
  add column if not exists osticket_status text,
  add column if not exists osticket_department text,
  add column if not exists client_contact text,
  add column if not exists billable boolean not null default false,
  add column if not exists source_system text;
