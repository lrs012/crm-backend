-- Leads dos formulários instantâneos da Meta na mesma tabela do quiz.
-- Rodar no SQL Editor do Supabase ANTES do deploy do backend.

alter table public.leads
  add column if not exists origem text default 'quiz',
  add column if not exists meta_lead_id text;

create unique index if not exists leads_meta_lead_id_key on public.leads (meta_lead_id);

notify pgrst, 'reload schema';

-- Agendador: chama o backend a cada 10 minutos para buscar leads novos.
-- Antes de rodar, troque COLE_AQUI_O_SYNC_SECRET pelo valor de SYNC_SECRET da Vercel.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule(
  'sync-leads-meta',
  '*/10 * * * *',
  $$
  select net.http_get(
    url := 'https://crm-backend-one-ashy.vercel.app/api/sync-leads-meta',
    headers := jsonb_build_object('x-sync-secret', 'COLE_AQUI_O_SYNC_SECRET'),
    timeout_milliseconds := 30000
  );
  $$
);
