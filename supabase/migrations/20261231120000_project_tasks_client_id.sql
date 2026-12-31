-- Tasks on a multi-client project can be filtered by council.
alter table public.project_tasks
  add column if not exists client_id bigint references public.clients(id) on delete set null;

create index if not exists idx_project_tasks_client_id on public.project_tasks(client_id);

update public.project_tasks t
set client_id = b.client_id
from public.backlogs_app b
where b.task_id = t.id
  and t.client_id is null
  and b.client_id is not null;

notify pgrst, 'reload schema';
