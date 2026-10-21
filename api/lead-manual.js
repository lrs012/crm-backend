const crypto = require('crypto');
const { supabase, senhaDashboardValida } = require('../lib/seguranca');
const { tierDoFormulario, OPCOES, CAMPANHA_WHATSAPP } = require('../lib/formMeta');

// Cadastro manual pelo dashboard dos leads que chegam pelo WhatsApp (anúncios de clique para conversa).
// Usa as mesmas perguntas e o mesmo cálculo de tier do formulário instantâneo.
const CONTROLE = /[\u0000-\u001F\u007F]/;

const texto = (v, max) => typeof v === 'string' && v.trim() && v.length <= max && !CONTROLE.test(v) ? v.trim() : null;

function validar(body) {
  const nome = texto(body.nome, 120);
  if (!nome || nome.split(/\s+/).length < 1) return { ok: false, motivo: 'nome' };
  const telefone = texto(body.telefone, 30);
  const digitos = String(telefone || '').replace(/\D/g, '');
  if (digitos.length < 10 || digitos.length > 13) return { ok: false, motivo: 'telefone' };
  const email = body.email ? texto(body.email, 254) : '';
  if (email === null || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return { ok: false, motivo: 'email' };
  for (const campo of ['capital', 'prazo']) {
    if (!(body[campo] in OPCOES[campo])) return { ok: false, motivo: campo };
  }
  if (body.experiencia && !(body.experiencia in OPCOES.experiencia)) return { ok: false, motivo: 'experiencia' };
  const anuncio = body.anuncio ? texto(body.anuncio, 200) : null;
  const observacoes = body.observacoes ? texto(body.observacoes, 5000) : null;
  return {
    ok: true,
    dados: { nome, telefone, digitos, email: email || '', capital: body.capital, prazo: body.prazo, experiencia: body.experiencia || null, anuncio, observacoes }
  };
}

function respostas({ capital, prazo, experiencia }) {
  return [
    `1. Capital disponível: ${OPCOES.capital[capital]}`,
    `2. Quando pretende investir: ${OPCOES.prazo[prazo]}`,
    `3. Experiência com leilão: ${experiencia ? OPCOES.experiencia[experiencia] : '-'}`
  ].join('\n');
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-dashboard-password');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });
  if (!senhaDashboardValida(req)) return res.status(401).json({ error: 'Não autorizado' });

  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const validacao = validar(body);
    if (!validacao.ok) return res.status(400).json({ error: 'Dados inválidos', campo: validacao.motivo });
    const d = validacao.dados;

    // Mesmo telefone já cadastrado (qualquer origem): devolve o lead existente em vez de duplicar
    const existentes = await supabase(`leads?select=id,nome,origem,telefone&order=created_at.desc&limit=500`);
    if (existentes.ok) {
      const repetido = (await existentes.json()).find((l) => String(l.telefone || '').replace(/\D/g, '').slice(-10) === d.digitos.slice(-10));
      if (repetido) return res.status(409).json({ error: 'Telefone já cadastrado', lead: repetido });
    }

    const tier = tierDoFormulario(d);
    const base = {
      nome: d.nome,
      email: d.email,
      telefone: d.telefone,
      profissao: 'Não informada (WhatsApp)',
      responses: respostas(d),
      ending_type: tier === 'desqualificado' ? 'notQualified' : 'qualified',
      tier,
      ip_hash: crypto.createHash('sha256').update(`whatsapp:${d.digitos}:${Date.now()}`).digest('hex'),
      origem: 'whatsapp',
      utm_source: 'whatsapp',
      utm_medium: 'whatsapp_ctwa',
      utm_campaign: d.anuncio ? CAMPANHA_WHATSAPP : null,
      utm_content: d.anuncio
    };
    // Lead do WhatsApp já está em conversa: entra no CRM na etapa "Contato realizado"
    const crm = { etapa: 'contato', etapa_atualizada_em: new Date().toISOString(), observacoes: d.observacoes };

    const inserir = (campos) => supabase('leads', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(campos)
    });

    let insert = await inserir({ ...base, ...crm });
    if (!insert.ok && insert.status === 400) {
      console.error('⚠️ Colunas do CRM indisponíveis, salvando sem etapa:', await insert.text());
      insert = await inserir(base);
    }
    if (!insert.ok) {
      console.error('Erro ao salvar lead manual:', insert.status, await insert.text());
      return res.status(500).json({ error: 'Erro ao salvar lead' });
    }

    const [lead] = await insert.json();
    console.log(`✅ Lead do WhatsApp cadastrado: ${d.nome} (${tier})`);
    const { ip_hash, ...semHash } = lead;
    return res.json({ success: true, lead: semHash });
  } catch (error) {
    console.error('Erro:', error);
    return res.status(500).json({ error: 'Erro interno do servidor' });
  }
};
