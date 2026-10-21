const crypto = require('crypto');

// Respostas do formulário "RZ Cotas - Maior intenção v3" (chaves das opções na Meta)
const CAPITAL = ['ate_20k', '20_50k', '50_150k', '150_300k', '300k_mais'];
const PRAZO_CURTO = new Set(['agora', 'ate_3_meses']);
const EXPERIENTE = new Set(['1_2', '3_mais']);

// Campanha dos anúncios de clique para conversa (leads cadastrados à mão no dashboard)
const CAMPANHA_WHATSAPP = '[Leads] WhatsApp - Cotas leilão - Estáticos';

// "nao_informado" só existe no cadastro manual do WhatsApp; fora de CAPITAL, cai em desqualificado
const OPCOES = {
  capital: { nao_informado: 'Não informado', ate_20k: 'Menos de R$ 20 mil', '20_50k': 'De R$ 20 mil a R$ 50 mil', '50_150k': 'De R$ 50 mil a R$ 150 mil', '150_300k': 'De R$ 150 mil a R$ 300 mil', '300k_mais': 'Acima de R$ 300 mil' },
  prazo: { agora: 'Agora, nos próximos 30 dias', ate_3_meses: 'Em até 3 meses', pesquisando: 'Ainda estou pesquisando' },
  experiencia: { nunca: 'Nunca investi em leilão', estudo: 'Já estudei, mas nunca arrematei', '1_2': 'Já arrematei 1 ou 2 imóveis', '3_mais': 'Já arrematei 3 ou mais' }
};

// A Meta pode devolver a chave da opção ou o texto dela: normaliza para a chave
function paraChave(pergunta, valor) {
  const opcoes = OPCOES[pergunta] || {};
  if (valor in opcoes) return valor;
  const achada = Object.entries(opcoes).find(([, texto]) => texto.toLowerCase() === String(valor || '').trim().toLowerCase());
  return achada ? achada[0] : valor;
}

const ROTULOS = {
  capital: 'Capital disponível',
  prazo: 'Quando pretende investir',
  experiencia: 'Experiência com leilão'
};

function camposDoLead(lead) {
  const campos = {};
  for (const f of lead.field_data || []) {
    const valor = Array.isArray(f.values) ? f.values[0] : f.values;
    campos[f.name] = OPCOES[f.name] ? paraChave(f.name, valor) : valor;
  }
  return campos;
}

// Mesmos níveis do quiz: padrao_ouro, imediato, capitalizado, futuro, desqualificado
function tierDoFormulario({ capital, prazo, experiencia }) {
  const nivel = CAPITAL.indexOf(capital);
  if (nivel < 1) return EXPERIENTE.has(experiencia) && nivel === 0 ? 'futuro' : 'desqualificado';
  const curto = PRAZO_CURTO.has(prazo);
  if (nivel >= 2 && curto) return 'padrao_ouro';
  if (curto) return 'imediato';
  return 'capitalizado';
}

function textoDasRespostas(campos) {
  return Object.entries(ROTULOS)
    .map(([chave, rotulo], i) => `${i + 1}. ${rotulo}: ${(OPCOES[chave] || {})[campos[chave]] || campos[chave] || '-'}`)
    .join('\n');
}

// Caminho inverso de textoDasRespostas: "1. Capital disponível: Menos de R$ 20 mil" → { capital: 'ate_20k' }
function camposDasRespostas(texto) {
  const campos = {};
  String(texto || '').split('\n').forEach((linha) => {
    const m = linha.match(/^\d+\.\s*([^:]+):\s*(.*)$/);
    const chave = m && Object.keys(ROTULOS).find((k) => ROTULOS[k] === m[1].trim());
    if (chave && m[2].trim() !== '-') campos[chave] = paraChave(chave, m[2]);
  });
  return campos;
}

// Converte um lead da Meta na linha da tabela `leads`
function linhaDoLead(lead) {
  const campos = camposDoLead(lead);
  const tier = tierDoFormulario(campos);
  const plataforma = lead.platform === 'ig' ? 'instagram' : 'facebook';
  return {
    nome: (campos.full_name || 'Sem nome').trim(),
    email: (campos.email || '').trim(),
    telefone: (campos.phone_number || '').trim(),
    profissao: 'Não informada (formulário Meta)',
    responses: textoDasRespostas(campos),
    ending_type: tier === 'desqualificado' ? 'notQualified' : 'qualified',
    tier,
    ip_hash: crypto.createHash('sha256').update(`meta:${lead.id}`).digest('hex'),
    origem: 'formulario_meta',
    meta_lead_id: String(lead.id),
    utm_source: plataforma,
    utm_medium: 'formulario_instantaneo',
    utm_campaign: lead.campaign_name || null,
    utm_content: [lead.adset_name, lead.ad_name].filter(Boolean).join('_') || null,
    created_at: new Date(lead.created_time || Date.now()).toISOString()
  };
}

module.exports = { linhaDoLead, tierDoFormulario, camposDoLead, camposDasRespostas, textoDasRespostas, OPCOES, CAMPANHA_WHATSAPP };
