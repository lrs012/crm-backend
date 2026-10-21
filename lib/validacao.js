const { OPCOES } = require('./formMeta');

const CONTROLE = /[\u0000-\u001F\u007F]/;

// Mesmas regras do quiz.html (isValidName, isValidPhone, isValidEmail)
function nomeValido(nome) {
  const partes = nome.trim().split(/\s+/);
  return partes.length >= 2 && partes.every((p) => p.length >= 2);
}

function emailValido(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function telefoneValido(telefone) {
  const digitos = telefone.replace(/\D/g, '');
  return digitos.length === 10 || digitos.length === 11;
}

function textoSeguro(valor, maximo) {
  return typeof valor === 'string' && valor.length <= maximo && !CONTROLE.test(valor);
}

function validarContato({ nome, email, telefone, profissao }) {
  if (!textoSeguro(nome, 120) || !nomeValido(nome)) return { ok: false, motivo: 'nome' };
  if (!textoSeguro(email, 254) || !emailValido(email)) return { ok: false, motivo: 'email' };
  if (!textoSeguro(telefone, 30) || !telefoneValido(telefone)) return { ok: false, motivo: 'telefone' };
  if (!textoSeguro(profissao, 120) || !profissao.trim()) return { ok: false, motivo: 'profissao' };

  return {
    ok: true,
    dados: {
      nome: nome.trim(),
      email: email.trim(),
      telefone: telefone.trim(),
      profissao: profissao.trim()
    }
  };
}

const FBP = /^fb\.\d{1,2}\.\d{10,16}\.\d{1,20}$/;
const FBC = /^fb\.\d{1,2}\.\d{10,16}\.[\w-]{1,300}$/;

function sinaisMeta({ event_id, fbp, fbc, event_source_url }) {
  return {
    eventId: typeof event_id === 'string' && /^[\w-]{1,100}$/.test(event_id) ? event_id : undefined,
    fbp: typeof fbp === 'string' && FBP.test(fbp) ? fbp : undefined,
    fbc: typeof fbc === 'string' && FBC.test(fbc) ? fbc : undefined,
    sourceUrl:
      typeof event_source_url === 'string' && event_source_url.length <= 500 && /^https?:\/\//.test(event_source_url)
        ? event_source_url
        : undefined
  };
}

// UTMs e fbclid do anúncio de origem; valor fora do formato é descartado (não recusa o lead)
const CAMPOS_ORIGEM = { utm_source: 300, utm_medium: 300, utm_campaign: 300, utm_content: 300, utm_term: 300, fbclid: 500 };

function origemDoLead(body) {
  const origem = {};
  for (const [campo, maximo] of Object.entries(CAMPOS_ORIGEM)) {
    const valor = body[campo];
    if (textoSeguro(valor, maximo) && valor.trim()) origem[campo] = valor.trim();
  }
  return origem;
}

// Acompanhamento comercial editado no CRM do dashboard (PATCH /api/leads?id=…)
// Os ids seguem os da migração 2026-10-19 (check no banco); os nomes das colunas ficam no dashboard:
// novo = Novo lead, contato = Contato realizado, reuniao = 2º Contato realizado,
// proposta = Entrou no Grupo RZ, investiu = Investiu, perdido = Perdido
const ETAPAS = ['novo', 'contato', 'reuniao', 'proposta', 'investiu', 'perdido'];

function validarAtualizacao(body) {
  const campos = {};

  if ('etapa' in body) {
    if (!ETAPAS.includes(body.etapa)) return { ok: false, motivo: 'etapa' };
    campos.etapa = body.etapa;
  }
  if ('proximo_contato' in body) {
    const data = body.proximo_contato;
    if (data !== null && !(typeof data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data) && !Number.isNaN(Date.parse(data)))) {
      return { ok: false, motivo: 'proximo_contato' };
    }
    campos.proximo_contato = data;
  }
  if ('observacoes' in body) {
    const texto = body.observacoes;
    if (texto !== null && !(typeof texto === 'string' && texto.length <= 5000)) return { ok: false, motivo: 'observacoes' };
    campos.observacoes = texto && texto.trim() ? texto.trim() : null;
  }
  if ('valor_investido' in body) {
    const valor = body.valor_investido;
    if (valor !== null && !(typeof valor === 'number' && Number.isFinite(valor) && valor >= 0 && valor < 1e12)) {
      return { ok: false, motivo: 'valor_investido' };
    }
    campos.valor_investido = valor;
  }

  // Dados do lead editados no card
  if ('nome' in body) {
    if (!textoSeguro(body.nome, 120) || !body.nome.trim()) return { ok: false, motivo: 'nome' };
    campos.nome = body.nome.trim();
  }
  if ('telefone' in body) {
    const digitos = String(body.telefone || '').replace(/\D/g, '');
    if (!textoSeguro(body.telefone, 30) || digitos.length < 10 || digitos.length > 13) return { ok: false, motivo: 'telefone' };
    campos.telefone = body.telefone.trim();
  }
  if ('email' in body) {
    if (!textoSeguro(body.email, 254) || (body.email.trim() && !emailValido(body.email))) return { ok: false, motivo: 'email' };
    campos.email = body.email.trim();
  }
  if ('profissao' in body) {
    if (!textoSeguro(body.profissao, 120) || !body.profissao.trim()) return { ok: false, motivo: 'profissao' };
    campos.profissao = body.profissao.trim();
  }
  // Qualificação (mesmas perguntas do formulário/WhatsApp) e anúncio: não são colunas, o backend recalcula tier e origem
  const qualificacao = {};
  for (const campo of ['capital', 'prazo', 'experiencia']) {
    if (!(campo in body)) continue;
    const valor = body[campo];
    const opcional = campo === 'experiencia' && valor === null;
    if (!opcional && !(typeof valor === 'string' && valor in OPCOES[campo])) return { ok: false, motivo: campo };
    qualificacao[campo] = valor;
  }
  let anuncio;
  if ('anuncio' in body) {
    if (body.anuncio !== null && !(textoSeguro(body.anuncio, 200) && body.anuncio.trim())) return { ok: false, motivo: 'anuncio' };
    anuncio = body.anuncio === null ? null : body.anuncio.trim();
  }

  if (!Object.keys(campos).length && !Object.keys(qualificacao).length && anuncio === undefined) return { ok: false, motivo: 'nenhum campo' };
  return { ok: true, campos, qualificacao, anuncio };
}

module.exports = { validarContato, sinaisMeta, origemDoLead, validarAtualizacao, ETAPAS };
