// Reenvia à Meta as etapas dos leads de formulário instantâneo que chegaram antes do envio
// automático no sync: LeadFormulario (todos), LeadInvestidor (padrão ouro e imediato) e
// LeadDesqualificado (quem quer morar no imóvel, mesmo com tier salvo antes da regra nova).
//
// Uso (na raiz do crm-backend-rz):
//   META_CAPI_TOKEN=... DASHBOARD_PASSWORD=... node scripts/reenviar-qualificados-form.js          # só mostra o que enviaria
//   META_CAPI_TOKEN=... DASHBOARD_PASSWORD=... node scripts/reenviar-qualificados-form.js --enviar
//
// A Meta só aceita eventos de até 7 dias atrás e posteriores à geração do lead: leads mais
// antigos ficam de fora. Os event_id são os mesmos do sync (crm-<id>-lead / -qualificado /
// -desqualificado), então a Meta deduplica se o mesmo lead for enviado duas vezes.
const { enviarEtapasDoFormulario, tierParaMeta } = require('../lib/meta');

const BACKEND = process.env.BACKEND_URL || 'https://crm-backend-one-ashy.vercel.app';
const JANELA = 7 * 24 * 3600 - 3600;
const enviar = process.argv.includes('--enviar');

(async () => {
  const resposta = await fetch(`${BACKEND}/api/leads`, { headers: { 'x-dashboard-password': process.env.DASHBOARD_PASSWORD || '' } });
  if (!resposta.ok) throw new Error(`GET /api/leads: ${resposta.status}`);
  const leads = await resposta.json();

  const agora = Math.floor(Date.now() / 1000);
  const alvo = leads.filter((l) =>
    l.origem === 'formulario_meta' && l.meta_lead_id &&
    agora - Math.floor(Date.parse(l.created_at) / 1000) < JANELA
  );

  const total = {};
  for (const lead of alvo) {
    const eventTime = Math.floor(Date.parse(lead.created_at) / 1000);
    const tier = tierParaMeta(lead);
    console.log(`${enviar ? '→' : '(teste)'} lead ${lead.id} [salvo ${lead.tier} → Meta ${tier}] ${new Date(eventTime * 1000).toISOString().slice(0, 16)}`);
    if (enviar) for (const nome of await enviarEtapasDoFormulario(lead, { eventTime })) total[nome] = (total[nome] || 0) + 1;
  }
  console.log(`${alvo.length} lead(s) ${enviar ? `enviados; eventos aceitos: ${JSON.stringify(total)}` : 'a enviar (rode com --enviar)'}.`);
})().catch((e) => { console.error(e.message); process.exit(1); });
