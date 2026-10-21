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

// Dados de contato com hash SHA-256, só para o Lead
function dadosDoContato({ nome, email, telefone, externalId }) {
  const partes = String(nome).trim().toLowerCase().split(/\s+/);
  const dados = {
    em: [sha256(String(email).trim().toLowerCase())],
    fn: [sha256(partes[0])],
    ln: partes.length > 1 ? [sha256(partes[partes.length - 1])] : undefined,
    country: [sha256('br')],
    external_id: externalId ? [sha256(String(externalId))] : undefined
  };
  const ph = normalizarTelefone(telefone);
  if (ph) dados.ph = [sha256(ph)];
  return dados;
}

async function enviarEventoMeta({ eventName, eventId, sourceUrl, userData, customData }) {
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
        event_time: Math.floor(Date.now() / 1000),
        event_id: eventId || crypto.randomUUID(),
        action_source: 'website',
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

module.exports = { dadosTecnicos, dadosDoContato, enviarEventoMeta };
