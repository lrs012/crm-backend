const { sinaisMeta } = require('../lib/validacao');
const { dadosTecnicos, enviarEventoMeta } = require('../lib/meta');

// Etapas do funil do quiz, sem dados pessoais: só repassa para a API de Conversões
const EVENTOS_PERMITIDOS = new Set(['QuizStart', 'QuizMeio', 'QuizContato']);

// Limite simples por instância (a função não guarda nada no Supabase)
const LIMITE_POR_MINUTO = Number(process.env.LIMITE_EVENTOS_MINUTO) || 30;
const envios = new Map();

function excedeLimiteLocal(ip) {
  const agora = Date.now();
  const recentes = (envios.get(ip) || []).filter((t) => agora - t < 60 * 1000);
  recentes.push(agora);
  envios.set(ip, recentes);
  if (envios.size > 5000) envios.clear();
  return recentes.length > LIMITE_POR_MINUTO;
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido' });
  }

  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (!EVENTOS_PERMITIDOS.has(body.event_name)) {
      return res.status(400).json({ error: 'Dados inválidos' });
    }

    const sinais = sinaisMeta(body);
    if (!sinais.eventId) {
      return res.status(400).json({ error: 'Dados inválidos' });
    }

    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'desconhecido';
    if (excedeLimiteLocal(ip)) {
      return res.status(429).json({ error: 'Muitas tentativas. Tente novamente mais tarde.' });
    }

    await enviarEventoMeta({
      eventName: body.event_name,
      eventId: sinais.eventId,
      sourceUrl: sinais.sourceUrl,
      userData: dadosTecnicos(req, sinais),
      customData: { content_name: 'Quiz Grupo RZ' }
    });

    return res.json({ success: true });
  } catch (error) {
    console.error('Erro:', error);
    return res.status(500).json({ error: 'Erro interno do servidor' });
  }
};
