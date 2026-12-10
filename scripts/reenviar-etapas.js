// Reenvia à Meta os leads que já estão em "Entrou no Grupo RZ" (proposta) ou "Investiu",
// para os casos anteriores ao envio automático na mudança de etapa.
//
// Uso (na raiz do crm-backend-rz):
//   META_CAPI_TOKEN=... DASHBOARD_PASSWORD=... node scripts/reenviar-etapas.js          # só mostra o que enviaria
//   META_CAPI_TOKEN=... DASHBOARD_PASSWORD=... node scripts/reenviar-etapas.js --enviar
//
// A Meta só aceita eventos de até 7 dias atrás: dentro disso vai a data real da etapa;
// fora, vai a data de hoje com custom_data.reenvio = true.
const { enviarEventoDeEtapa, EVENTOS_DE_ETAPA } = require('../lib/meta');

const BACKEND = process.env.BACKEND_URL || 'https://crm-backend-one-ashy.vercel.app';
const SETE_DIAS = 7 * 24 * 3600;
const enviar = process.argv.includes('--enviar');

(async () => {
  const resposta = await fetch(`${BACKEND}/api/leads`, { headers: { 'x-dashboard-password': process.env.DASHBOARD_PASSWORD || '' } });
  if (!resposta.ok) throw new Error(`GET /api/leads: ${resposta.status}`);
  const leads = await resposta.json();

  const agora = Math.floor(Date.now() / 1000);
  // Quem investiu também entrou no grupo: manda as duas etapas
  const envios = [];
  for (const lead of leads) {
    const etapas = lead.etapa === 'investiu' ? ['proposta', 'investiu'] : lead.etapa === 'proposta' ? ['proposta'] : [];
    for (const etapa of etapas) {
      const quando = Math.floor(Date.parse(lead.etapa_atualizada_em || lead.created_at) / 1000);
      const recente = agora - quando < SETE_DIAS - 3600;
      envios.push({ lead, etapa, eventTime: recente ? quando : agora, reenvio: !recente });
    }
  }

  for (const { lead, etapa, eventTime, reenvio } of envios) {
    console.log(`${enviar ? '→' : '(teste)'} lead ${lead.id} [${lead.origem}/${lead.tier}] ${EVENTOS_DE_ETAPA[etapa]} em ${new Date(eventTime * 1000).toISOString().slice(0, 10)}${reenvio ? ' (data de hoje: etapa com mais de 7 dias)' : ''}`);
    if (enviar) await enviarEventoDeEtapa(lead, etapa, { eventTime, extras: reenvio ? { reenvio: true } : undefined });
  }
  console.log(`${envios.length} evento(s) ${enviar ? 'enviados' : 'a enviar (rode com --enviar)'}.`);
})().catch((e) => { console.error(e.message); process.exit(1); });
