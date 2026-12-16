-- Formulários "Só investidores" (Valparaíso e Santa Rita): quem respondeu
-- "Morar no imóvel" é desqualificado. A regra nova (lib/formMeta.js) vale para os
-- leads que chegarem daqui em diante; este update corrige os que já estão no CRM.
-- Só muda tier e ending_type: etapa, histórico e anotações ficam como estão.
-- Rodar uma vez no SQL Editor do Supabase.

update leads
set tier = 'desqualificado',
    ending_type = 'notQualified'
where origem = 'formulario_meta'
  and responses like '%Morar no imóvel%'
  and tier <> 'desqualificado';
