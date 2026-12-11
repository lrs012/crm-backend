const { calcularTier } = require('../lib/tier');
const { simularCaminho, textosDasRespostas } = require('../lib/quiz');
const { validarContato, sinaisMeta, origemDoLead, validarAtualizacao } = require('../lib/validacao');
const { dadosTecnicos, dadosDoContato, enviarEventoMeta, enviarEventoDeEtapa, TIERS_QUALIFICADOS, EVENTOS_DE_ETAPA } = require('../lib/meta');
const { enviarEmail } = require('../lib/notificacao');
const { camposDasRespostas, textoDasRespostas, tierDoFormulario, respostasEditaveis, CAMPANHA_WHATSAPP } = require('../lib/formMeta');
const { supabase, senhaDashboardValida, hashDoIp, excedeLimite, leadRepetido } = require('../lib/seguranca');

const LIMITE_LEADS_POR_HORA = Number(process.env.LIMITE_LEADS_HORA) || 10;

function recusar(res, status, motivo) {
  console.warn(`⛔ Lead recusado: ${motivo}`);
  return res.status(status).json({ error: 'Dados inválidos' });
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-dashboard-password');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    if (req.method === 'POST') {
      const body = req.body && typeof req.body === 'object' ? req.body : {};

      const caminho = simularCaminho(body.respostas_idx);
      if (!caminho.valido) return recusar(res, 400, 'respostas fora de um caminho possível');
      if (caminho.ending !== 'qualified') return recusar(res, 400, 'caminho não termina em qualificado');

      const contato = validarContato(body);
      if (!contato.ok) return recusar(res, 400, `campo inválido: ${contato.motivo}`);
      const { nome, email, telefone, profissao } = contato.dados;

      const ipHash = hashDoIp(req);
      if (await excedeLimite('leads', ipHash, LIMITE_LEADS_POR_HORA, 60)) {
        console.warn('⛔ Lead recusado: limite de envios por hora');
        return res.status(429).json({ error: 'Muitas tentativas. Tente novamente mais tarde.' });
      }

      if (await leadRepetido(email, telefone)) {
        console.log('↩️ Lead repetido nas últimas 24h: ignorado');
        return res.json({ success: true, duplicate: true });
      }

      const respostas = textosDasRespostas(body.respostas_idx)
        .map((texto, i) => `${i + 1}. ${texto || '-'}`)
        .join('\n');

      const tier = calcularTier('qualified', body.respostas_idx);
      const sinais = sinaisMeta(body);
      const camposBase = {
        nome,
        email,
        telefone,
        profissao,
        responses: respostas,
        ending_type: 'qualified',
        tier,
        ip_hash: ipHash
      };
      // Origem e sinais da Meta: colunas novas (migração supabase/2026-10-19-origem-leads.sql)
      const camposOrigem = {
        ...origemDoLead(body),
        fbc: sinais.fbc || null,
        fbp: sinais.fbp || null,
        event_id: sinais.eventId || null,
        event_source_url: sinais.sourceUrl || null
      };

      const inserir = (campos) => supabase('leads', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(campos)
      });

      let insert = await inserir({ ...camposBase, ...camposOrigem });
      if (!insert.ok && insert.status === 400) {
        // Sem a migração aplicada as colunas novas não existem: salva o lead sem elas para não perdê-lo
        console.error('⚠️ Colunas de origem indisponíveis, salvando lead sem elas:', await insert.text());
        insert = await inserir(camposBase);
      }

      if (!insert.ok) {
        console.error('Erro ao salvar lead:', insert.status, await insert.text());
        return res.status(500).json({ error: 'Erro ao salvar lead' });
      }

      const [lead] = await insert.json();
      console.log(`✅ Lead salvo: ${nome}`);

      const userData = {
        ...dadosDoContato({ nome, email, telefone, externalId: lead.id }),
        ...dadosTecnicos(req, sinais)
      };
      const customData = { lead_tier: tier, content_name: 'Quiz Grupo RZ' };

      const envios = [
        enviarEmail({ nome, email, telefone, profissao, respostas }),
        enviarEventoMeta({ eventName: 'Lead', eventId: sinais.eventId, sourceUrl: sinais.sourceUrl, userData, customData })
      ];
      // Sinal limpo para otimizar a campanha: só padrão ouro e imediato (só servidor, sem par no pixel)
      if (TIERS_QUALIFICADOS.has(tier)) {
        envios.push(enviarEventoMeta({
          eventName: 'LeadQualificado',
          eventId: `${sinais.eventId || lead.id}-qualificado`,
          sourceUrl: sinais.sourceUrl,
          userData,
          customData
        }));
      }
      await Promise.allSettled(envios);

      return res.json({
        success: true,
        message: 'Lead recebido com sucesso',
        id: lead.id
      });
    }

    if (req.method === 'GET') {
      if (!senhaDashboardValida(req)) {
        return res.status(401).json({ error: 'Não autorizado' });
      }

      const list = await supabase('leads?select=*&order=created_at.desc');
      if (!list.ok) {
        console.error('Erro ao listar leads:', list.status, await list.text());
        return res.status(500).json({ error: 'Erro ao buscar leads' });
      }
      const leads = await list.json();
      return res.json(leads.map(({ ip_hash, ...resto }) => resto));
    }

    if (req.method === 'PATCH') {
      if (!senhaDashboardValida(req)) {
        return res.status(401).json({ error: 'Não autorizado' });
      }

      const id = String((req.query && req.query.id) || '');
      if (!/^\d{1,18}$/.test(id)) return res.status(400).json({ error: 'Lead inválido' });

      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const atualizacao = validarAtualizacao(body);
      if (!atualizacao.ok) return res.status(400).json({ error: `Campo inválido: ${atualizacao.motivo}` });
      const campos = { ...atualizacao.campos };

      const atual = await supabase(`leads?id=eq.${id}&select=id,etapa,origem,responses`);
      if (!atual.ok) {
        const detalhe = await atual.text();
        console.error('Erro ao ler lead:', atual.status, detalhe);
        const semMigracao = detalhe.includes('etapa');
        return res.status(500).json({
          error: semMigracao ? 'O banco ainda não tem as colunas do CRM (rode a migração 2026-10-19-crm-kanban.sql)' : 'Erro ao ler lead'
        });
      }
      const [anterior] = await atual.json();
      if (!anterior) return res.status(404).json({ error: 'Lead não encontrado' });

      // Capital, prazo e experiência só existem nos leads do WhatsApp e do formulário (o quiz tem outras perguntas)
      if (Object.keys(atualizacao.qualificacao).length) {
        if (!['whatsapp', 'formulario_meta'].includes(anterior.origem)) {
          return res.status(400).json({ error: 'Qualificação editável só em leads do WhatsApp ou do formulário' });
        }
        // Formulários com outras perguntas (ex.: Valparaíso) não cabem nas opções de capital/prazo do dashboard
        if (anterior.responses && !respostasEditaveis(anterior.responses)) {
          return res.status(400).json({ error: 'Este formulário tem outras perguntas: a qualificação não é editável no dashboard' });
        }
        const qualificacao = { ...camposDasRespostas(anterior.responses), ...atualizacao.qualificacao };
        campos.tier = tierDoFormulario(qualificacao);
        campos.ending_type = campos.tier === 'desqualificado' ? 'notQualified' : 'qualified';
        campos.responses = textoDasRespostas(qualificacao);
      }
      // Anúncio de origem: informado à mão só nos leads do WhatsApp (os demais vêm com UTM)
      if (atualizacao.anuncio !== undefined) {
        if (anterior.origem !== 'whatsapp') return res.status(400).json({ error: 'Anúncio editável só em leads do WhatsApp' });
        campos.utm_content = atualizacao.anuncio;
        campos.utm_campaign = atualizacao.anuncio ? CAMPANHA_WHATSAPP : null;
      }

      const mudouEtapa = campos.etapa && campos.etapa !== anterior.etapa;
      if (mudouEtapa) campos.etapa_atualizada_em = new Date().toISOString();

      // Lead que já esteve nessa etapa (card movido para trás e de volta) não gera evento de novo
      let jaPassouPelaEtapa = false;
      if (mudouEtapa && EVENTOS_DE_ETAPA[campos.etapa]) {
        const passagens = await supabase(`lead_historico?lead_id=eq.${id}&etapa_nova=eq.${campos.etapa}&select=id&limit=1`);
        jaPassouPelaEtapa = passagens.ok && (await passagens.json()).length > 0;
      }

      const update = await supabase(`leads?id=eq.${id}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(campos)
      });
      if (!update.ok) {
        console.error('Erro ao atualizar lead:', update.status, await update.text());
        return res.status(500).json({ error: 'Erro ao atualizar lead' });
      }
      const [lead] = await update.json();

      if (mudouEtapa) {
        const historico = await supabase('lead_historico', {
          method: 'POST',
          body: JSON.stringify({ lead_id: Number(id), etapa_anterior: anterior.etapa || null, etapa_nova: campos.etapa })
        });
        if (!historico.ok) console.error('⚠️ Histórico de etapa não salvo:', historico.status, await historico.text());
        console.log(`🔀 Lead ${id}: ${anterior.etapa || '-'} → ${campos.etapa}`);

        // Entrou no Grupo / Investiu viram evento na Meta, uma vez por lead e etapa
        if (EVENTOS_DE_ETAPA[campos.etapa] && !jaPassouPelaEtapa) await enviarEventoDeEtapa(lead, campos.etapa);
      }

      const { ip_hash, ...resto } = lead;
      return res.json(resto);
    }

    return res.status(405).json({ error: 'Método não permitido' });
  } catch (error) {
    console.error('Erro:', error);
    return res.status(500).json({ error: 'Erro interno do servidor' });
  }
};
