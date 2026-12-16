// Reenvia à Meta o evento de qualidade (LeadInvestidor) dos leads de formulário instantâneo
// que chegaram antes do envio automático no sync. Só padrão ouro e imediato; nunca desqualificados
// nem quem respondeu "Morar no imóvel".
//
// Uso (na raiz do crm-backend-rz):
//   META_CAPI_TOKEN=... DASHBOARD_PASSWORD=... node scripts/reenviar-qualificados-form.js          # só mostra o que enviaria
//   META_CAPI_TOKEN=... DASHBOARD_PASSWORD=... node scripts/reenviar-qualificados-form.js --enviar
//
// A Meta só aceita eventos de até 7 dias atrás e posteriores à geração do lead: leads mais
// antigos ficam de fora. O event_id é o mesmo do sync (crm-<id>-qualificado), então a Meta
// deduplica se o mesmo lead for enviado duas vezes.
const { enviarQualificacaoDoFormulario, EVENTO_QUALIFICACAO_FORM, TIERS_QUALIFICADOS } = require('../lib/meta');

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
    TIERS_QUALIFICADOS.has(l.tier) && l.ending_type !== 'notQualified' &&
    !/Morar no im[oó]vel/i.test(l.responses || '') &&
    agora - Math.floor(Date.parse(l.created_at) / 1000) < JANELA
  );

  let ok = 0;
  for (const lead of alvo) {
    // Um minuto depois da geração do lead (a Meta descarta etapa anterior ao lead)
    const eventTime = Math.min(agora, Math.floor(Date.parse(lead.created_at) / 1000) + 60);
    console.log(`${enviar ? '→' : '(teste)'} lead ${lead.id} [${lead.tier}] ${EVENTO_QUALIFICACAO_FORM} em ${new Date(eventTime * 1000).toISOString().slice(0, 16)}`);
    if (enviar && (await enviarQualificacaoDoFormulario(lead, { eventTime }))) ok++;
  }
  console.log(`${alvo.length} evento(s) ${enviar ? `enviados (${ok} aceitos)` : 'a enviar (rode com --enviar)'}.`);
})().catch((e) => { console.error(e.message); process.exit(1); });
