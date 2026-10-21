-- Origem do lead (UTMs dos anúncios) e sinais da Meta, para atribuição no dashboard
-- e para enviar eventos do CRM (reunião, investimento) ligados ao clique.
-- Rodar no SQL Editor do Supabase ANTES do deploy do backend.

alter table public.leads
  add column if not exists utm_source text,
  add column if not exists utm_medium text,
  add column if not exists utm_campaign text,
  add column if not exists utm_content text,
  add column if not exists utm_term text,
  add column if not exists fbclid text,
  add column if not exists fbc text,
  add column if not exists fbp text,
  add column if not exists event_id text,
  add column if not exists event_source_url text;

create index if not exists leads_utm_campaign_idx on public.leads (utm_campaign);

-- Faz o PostgREST enxergar as colunas novas na hora
notify pgrst, 'reload schema';
