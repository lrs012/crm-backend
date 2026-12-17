const crypto = require('crypto');

const sha256 = (valor) => crypto.createHash('sha256').update(valor).digest('hex');

function normalizarTelefone(telefone) {
  const digitos = String(telefone || '').replace(/\D/g, '');
  if (!digitos) return null;
  return digitos.startsWith('55') && digitos.length >= 12 ? digitos : `55${digitos}`;
}

// Dados técnicos do navegador (sem dados pessoais): servem para todos os eventos
function dadosTecnicos(req, { fbp, fbc }) {
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return {
    client_user_agent: req.headers['user-agent'] || undefined,
    client_ip_address: ip || undefined,
    fbp: fbp || undefined,
    fbc: fbc || undefined
  };
}

// Dados de contato com hash SHA-256 (Lead, LeadQualificado e eventos do CRM).
// Campos vazios ficam de fora: hash de texto vazio só atrapalha a correspondência.
function dadosDoContato({ nome, email, telefone, externalId }) {
  const partes = String(nome || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const emailLimpo = String(email || '').trim().toLowerCase();
  const dados = {
    em: emailLimpo ? [sha256(emailLimpo)] : undefined,
    fn: partes.length ? [sha256(partes[0])] : undefined,
    ln: partes.length > 1 ? [sha256(partes[partes.length - 1])] : undefined,
    country: [sha256('br')],
    external_id: externalId ? [sha256(String(externalId))] : undefined
  };
  const ph = normalizarTelefone(telefone);
  if (ph) dados.ph = [sha256(ph)];
  return dados;
}

async function enviarEventoMeta({ eventName, eventId, sourceUrl, userData, customData, actionSource = 'website', eventTime }) {
  const token = process.env.META_CAPI_TOKEN;
  if (!token) {
    console.log(`⚠️ META_CAPI_TOKEN ausente: evento ${eventName} não enviado`);
    return false;
  }

  try {
    const datasetId = process.env.META_DATASET_ID || '2584671361927257';
    const versao = process.env.META_GRAPH_VERSION || 'v25.0';

    const payload = {
      access_token: token,
      data: [{
        event_name: eventName,
        event_time: eventTime || Math.floor(Date.now() / 1000),
        event_id: eventId || crypto.randomUUID(),
        action_source: actionSource,
        event_source_url: /^https?:\/\//.test(sourceUrl || '') ? sourceUrl : undefined,
        user_data: userData,
        custom_data: customData
      }]
    };
    if (process.env.META_TEST_EVENT_CODE) {
      payload.test_event_code = process.env.META_TEST_EVENT_CODE;
    }

    const resposta = await fetch(`https://graph.facebook.com/${versao}/${datasetId}/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000)
    });
    const corpo = await resposta.json().catch(() => ({}));

    if (!resposta.ok) {
      console.error(`❌ Meta CAPI erro (${eventName}):`, resposta.status, JSON.stringify(corpo.error || corpo));
      return false;
    }
    console.log(`✅ Meta CAPI ${eventName}: eventos recebidos =`, corpo.events_received);
    return true;
  } catch (error) {
    console.error(`❌ Meta CAPI falhou (${eventName}):`, error.message);
    return false;
  }
}

// Tiers que contam como lead qualificado para a Meta (o capitalizado sem preparo não entra)
const TIERS_QUALIFICADOS = new Set(['padrao_ouro', 'imediato']);

// Etapas do CRM que viram evento na Meta: proposta = Entrou no Grupo RZ
const EVENTOS_DE_ETAPA = { proposta: 'EntrouGrupo', investiu: 'Investiu' };

// Evento de CRM (acontece fora do navegador do lead: system_generated), no formato da integração
// Conversion Leads da Meta: event_source = crm, lead_event_source = nome do CRM e, nos leads do
// formulário instantâneo, o lead_id da Meta. Liga também pelo external_id (o mesmo do evento Lead),
// contato com hash e fbc/fbp do clique.
function eventoDeCrm(lead, eventName, eventId, { eventTime, extras } = {}) {
  const userData = {
    ...dadosDoContato({ nome: lead.nome, email: lead.email, telefone: lead.telefone, externalId: lead.id }),
    fbc: lead.fbc || undefined,
    fbp: lead.fbp || undefined
  };
  // Texto, não Number: o id de lead da Meta passa de 2^53 e perderia dígitos
  if (lead.meta_lead_id && /^\d+$/.test(String(lead.meta_lead_id))) userData.lead_id = String(lead.meta_lead_id);

  const customData = {
    event_source: 'crm',
    lead_event_source: 'RZ CRM',
    lead_tier: lead.tier || undefined,
    lead_origem: lead.origem || undefined,
    content_name: 'Grupo RZ',
    ...extras
  };
  const valor = Number(lead.valor_investido);
  if (eventName === 'Investiu' && Number.isFinite(valor) && valor > 0) {
    customData.value = valor;
    customData.currency = 'BRL';
  }

  return enviarEventoMeta({ eventName, eventId, userData, customData, actionSource: 'system_generated', eventTime });
}

// Etapa do CRM movida no dashboard (Entrou no Grupo / Investiu)
async function enviarEventoDeEtapa(lead, etapa, opcoes = {}) {
  const eventName = EVENTOS_DE_ETAPA[etapa];
  if (!eventName) return false;
  return eventoDeCrm(lead, eventName, `crm-${lead.id}-${etapa}`, opcoes);
}

// Etapas dos leads de formulário instantâneo para a otimização por Conversion Leads:
//   LeadFormulario     etapa inicial, todo lead do formulário (a Meta pede o lead bruto também)
//   LeadInvestidor     padrão ouro e imediato: o evento de qualidade
//   LeadDesqualificado quem quer morar no imóvel (sinal negativo para a Meta; no CRM segue desqualificado)
// Futuro e capitalizado só passam pela etapa inicial.
const EVENTO_INICIAL_FORM = 'LeadFormulario';
const EVENTO_QUALIFICACAO_FORM = 'LeadInvestidor';
const EVENTO_DESQUALIFICACAO_FORM = 'LeadDesqualificado';

// "Morar no imóvel" é desqualificado mesmo que o tier salvo seja de antes da regra nova
function tierParaMeta(lead) {
  if (lead.tier === 'desqualificado' || lead.ending_type === 'notQualified') return 'desqualificado';
  if (/Morar no im[oó]vel/i.test(lead.responses || '')) return 'desqualificado';
  return lead.tier;
}

// Envia as etapas de um lead de formulário. eventTime (opcional, reenvio) = hora da geração do lead.
async function enviarEtapasDoFormulario(lead, { eventTime } = {}) {
  if (lead.origem !== 'formulario_meta' || !lead.meta_lead_id) return [];
  const tier = tierParaMeta(lead);
  const alvo = { ...lead, tier };
  // A etapa precisa ser depois da geração do lead: 30 s e 60 s depois no reenvio
  const quando = (s) => (eventTime ? eventTime + s : undefined);
  const etapas = [[EVENTO_INICIAL_FORM, 'lead', 30]];
  if (TIERS_QUALIFICADOS.has(tier)) etapas.push([EVENTO_QUALIFICACAO_FORM, 'qualificado', 60]);
  if (tier === 'desqualificado') etapas.push([EVENTO_DESQUALIFICACAO_FORM, 'desqualificado', 60]);

  const enviados = [];
  for (const [nome, sufixo, atraso] of etapas) {
    if (await eventoDeCrm(alvo, nome, `crm-${lead.id}-${sufixo}`, { eventTime: quando(atraso) })) enviados.push(nome);
  }
  return enviados;
}

module.exports = {
  dadosTecnicos,
  dadosDoContato,
  enviarEventoMeta,
  enviarEventoDeEtapa,
  enviarEtapasDoFormulario,
  tierParaMeta,
  EVENTO_INICIAL_FORM,
  EVENTO_QUALIFICACAO_FORM,
  EVENTO_DESQUALIFICACAO_FORM,
  TIERS_QUALIFICADOS,
  EVENTOS_DE_ETAPA
};
