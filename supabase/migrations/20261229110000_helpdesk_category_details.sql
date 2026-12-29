-- Answers to the C360 questions for each ticket category
alter table public.issues_app
  add column if not exists category_details jsonb not null default '{}'::jsonb;

notify pgrst, 'reload schema';
