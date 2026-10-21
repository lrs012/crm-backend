const crypto = require('crypto');
const { supabase } = require('../lib/seguranca');
const { linhaDoLead } = require('../lib/formMeta');
const { enviarEmail } = require('../lib/notificacao');

// Busca os leads dos formulários instantâneos na Meta e grava na tabela `leads`.
// Chamado pelo pg_cron do Supabase (a cada 10 min) e pelo cron diário da Vercel.
const FORMULARIOS = (process.env.META_LEADGEN_FORM_IDS || '1439326808154631').split(',').map((s) => s.trim()).filter(Boolean);
const JANELA_HORAS = Number(process.env.SYNC_JANELA_HORAS) || 72;

function autorizado(req) {
  const segredos = [process.env.SYNC_SECRET, process.env.CRON_SECRET].filter(Boolean);
  const auth = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const recebido = req.headers['x-sync-secret'] || auth;
  if (!segredos.length || typeof recebido !== 'string' || !recebido) return false;
  const a = crypto.createHash('sha256').update(recebido).digest();
  return segredos.some((s) => crypto.timingSafeEqual(a, crypto.createHash('sha256').update(s).digest()));
}

async function leadsDoFormulario(formId, desde) {
  const versao = process.env.META_GRAPH_VERSION || 'v25.0';
  const params = new URLSearchParams({
    fields: 'id,created_time,field_data,ad_name,adset_name,campaign_name,platform,is_organic',
    filtering: JSON.stringify([{ field: 'time_created', operator: 'GREATER_THAN', value: desde }]),
    limit: '100',
    access_token: process.env.META_PAGE_TOKEN
  });
  let url = `https://graph.facebook.com/${versao}/${formId}/leads?${params}`;
  const todos = [];
  while (url) {
    const resposta = await fetch(url, { signal: AbortSignal.timeout(10000) });
    const corpo = await resposta.json().catch(() => ({}));
    if (!resposta.ok) throw new Error(`Meta ${resposta.status}: ${JSON.stringify(corpo.error || corpo)}`);
    todos.push(...(corpo.data || []));
    url = corpo.paging && corpo.paging.next;
  }
  return todos;
}

module.exports = async (req, res) => {
  if (!autorizado(req)) return res.status(401).json({ error: 'Não autorizado' });
  if (!process.env.META_PAGE_TOKEN) return res.status(500).json({ error: 'META_PAGE_TOKEN ausente' });

  const desde = Math.floor(Date.now() / 1000) - JANELA_HORAS * 3600;
  const resumo = { formularios: FORMULARIOS.length, recebidos: 0, novos: 0, erros: [] };

  for (const formId of FORMULARIOS) {
    try {
      const leads = await leadsDoFormulario(formId, desde);
      resumo.recebidos += leads.length;
      if (!leads.length) continue;

      // meta_lead_id é único: leads já sincronizados são ignorados e não voltam na resposta
      const insert = await supabase('leads?on_conflict=meta_lead_id', {
        method: 'POST',
        headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
        body: JSON.stringify(leads.map(linhaDoLead))
      });
      if (!insert.ok) throw new Error(`Supabase ${insert.status}: ${await insert.text()}`);

      const novos = await insert.json();
      resumo.novos += novos.length;
      await Promise.allSettled(
        novos
          .filter((l) => l.ending_type === 'qualified')
          .map((l) => enviarEmail({ ...l, respostas: l.responses, origem: 'Formulário Meta' }))
      );
    } catch (error) {
      console.error(`❌ Sync formulário ${formId}:`, error.message);
      resumo.erros.push({ formId, erro: error.message.slice(0, 300) });
    }
  }

  console.log('🔄 Sync leads Meta:', JSON.stringify(resumo));
  return res.status(resumo.erros.length ? 502 : 200).json(resumo);
};
