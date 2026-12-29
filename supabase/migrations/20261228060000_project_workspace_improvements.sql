-- Project workspace: contract reference, RAID due date, task comment author name.
alter table public.projects add column if not exists contract_ref text;
alter table public.raid_items add column if not exists due_date date;
alter table public.task_comments add column if not exists author_name text;

notify pgrst, 'reload schema';
