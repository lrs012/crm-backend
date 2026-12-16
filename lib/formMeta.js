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

// perguntas (opcional): as do próprio formulário, para converter texto da opção em chave
function camposDoLead(lead, perguntas = null) {
  const campos = {};
  for (const f of lead.field_data || []) {
    const valor = Array.isArray(f.values) ? f.values[0] : f.values;
    const q = perguntas && perguntas.find((p) => p.key === f.name);
    const opcao = q && (q.options || []).find((o) => o.key === valor || String(o.value).trim().toLowerCase() === String(valor || '').trim().toLowerCase());
    campos[f.name] = perguntas ? (opcao ? opcao.key : valor) : OPCOES[f.name] ? paraChave(f.name, valor) : valor;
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

// Formulários de imóvel específico ("Só investidores"): quem quer MORAR no imóvel é desqualificado,
// pois a cota é para reformar e revender. Para quem quer investir, o tier depende de ter o aporte.
function tierDeImovel(investir, aporte) {
  if (!investir) return 'desqualificado';
  if (aporte === 'sim') return 'padrao_ouro';
  if (aporte === 'parte') return 'imediato';
  return 'futuro';
}

// Formulários com perguntas próprias. Cada um tem sua regra de tier; os demais usam tierDoFormulario (formulário v3).
const REGRAS_POR_FORMULARIO = {
  // "RZ Valparaíso - Só investidores (dez26)": reaproveita as chaves do v3 com outro significado
  //   capital: ate_20k = Investir (reformar e revender) | 20_50k = Morar no imóvel
  //   prazo:   agora = já tem o valor | ate_3_meses = tem parte | pesquisando = não neste momento
  '1431764468743544': ({ capital, prazo }) =>
    tierDeImovel(capital === 'ate_20k', { agora: 'sim', ate_3_meses: 'parte' }[prazo] || 'nao'),
  // "RZ Santa Rita - Só investidores (dez26)": objetivo = investir | morar; aporte = sim | parte | nao
  '29456365660657683': ({ objetivo, aporte }) => tierDeImovel(objetivo === 'investir', aporte)
};

// O formulário tem as mesmas opções do v3? (aí a regra do v3 vale para ele)
function mesmasOpcoesDoV3(perguntas) {
  return (perguntas || [])
    .filter((q) => OPCOES[q.key])
    .every((q) => (q.options || []).every((o) => (OPCOES[q.key][o.key] || '').toLowerCase() === String(o.value || '').trim().toLowerCase()));
}

// Respostas com o texto real do formulário (perguntas vindas da Meta), para o CRM mostrar o que o lead viu
function textoComPerguntasDoFormulario(lead, perguntas) {
  const linhas = [];
  for (const q of perguntas) {
    if (!q.options || !q.options.length) continue;
    const campo = (lead.field_data || []).find((f) => f.name === q.key);
    const valor = campo ? (Array.isArray(campo.values) ? campo.values[0] : campo.values) : '';
    const opcao = q.options.find((o) => o.key === valor || String(o.value).toLowerCase() === String(valor).toLowerCase());
    linhas.push(`${linhas.length + 1}. ${q.label}: ${opcao ? opcao.value : valor || '-'}`);
  }
  return linhas.join('\n');
}

// Converte um lead da Meta na linha da tabela `leads`.
// formulario = { id, name, questions } da Meta; sem ele, trata como o formulário v3.
function linhaDoLead(lead, formulario = {}) {
  const regraPropria = REGRAS_POR_FORMULARIO[formulario.id];
  const perguntas = formulario.questions || [];
  const usaV3 = !regraPropria && mesmasOpcoesDoV3(perguntas);
  const campos = camposDoLead(lead, usaV3 || !perguntas.length ? null : perguntas);
  const tier = regraPropria ? regraPropria(campos) : usaV3 || !perguntas.length ? tierDoFormulario(campos) : 'futuro';
  const plataforma = lead.platform === 'ig' ? 'instagram' : 'facebook';
  return {
    nome: (campos.full_name || 'Sem nome').trim(),
    email: (campos.email || '').trim(),
    telefone: (campos.phone_number || '').trim(),
    profissao: 'Não informada (formulário Meta)',
    responses: usaV3 || !perguntas.length ? textoDasRespostas(campos) : textoComPerguntasDoFormulario(lead, perguntas),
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

// Só as respostas no formato do v3/WhatsApp dão para editar no dashboard (as de outros formulários têm outras perguntas)
function respostasEditaveis(texto) {
  const linhas = String(texto || '').split('\n').filter((l) => l.trim());
  return linhas.length > 0 && linhas.every((l) => {
    const m = l.match(/^\d+\.\s*([^:]+):/);
    return m && Object.values(ROTULOS).includes(m[1].trim());
  });
}

module.exports = { linhaDoLead, respostasEditaveis, REGRAS_POR_FORMULARIO, tierDoFormulario, camposDoLead, camposDasRespostas, textoDasRespostas, OPCOES, CAMPANHA_WHATSAPP };
