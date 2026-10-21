-- CRM (kanban) do dashboard: etapa comercial de cada lead, próximo contato,
-- observações e valor investido, mais o histórico de mudanças de etapa.
-- Rodar no SQL Editor do Supabase ANTES de usar a visão CRM do dashboard.

alter table public.leads
  add column if not exists etapa text not null default 'novo',
  add column if not exists etapa_atualizada_em timestamptz,
  add column if not exists proximo_contato date,
  add column if not exists observacoes text,
  add column if not exists valor_investido numeric(14, 2);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'leads_etapa_valida') then
    alter table public.leads
      add constraint leads_etapa_valida
      check (etapa in ('novo', 'contato', 'reuniao', 'proposta', 'investiu', 'perdido'));
  end if;
end $$;

create index if not exists leads_etapa_idx on public.leads (etapa);

-- Uma linha por mudança de etapa: tempo em cada etapa e base para eventos do CRM na Meta
create table if not exists public.lead_historico (
  id bigint generated always as identity primary key,
  lead_id bigint not null references public.leads (id) on delete cascade,
  etapa_anterior text,
  etapa_nova text not null,
  created_at timestamptz not null default now()
);

create index if not exists lead_historico_lead_idx on public.lead_historico (lead_id, created_at);

-- Só o backend (chave de serviço) acessa; sem políticas, a chave pública não lê nada
alter table public.lead_historico enable row level security;

notify pgrst, 'reload schema';
