const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.GMAIL_EMAIL,
    pass: process.env.GMAIL_PASSWORD
  }
});

async function enviarEmail(dados) {
  try {
    const origem = dados.origem || 'Quiz';
    const mensagem = `
🎯 NOVO LEAD QUALIFICADO - GRUPO RZ (${origem})

📌 INFORMAÇÕES PESSOAIS
Nome: ${dados.nome}
Email: ${dados.email}
Telefone: ${dados.telefone}
Profissão: ${dados.profissao}

📋 RESPOSTAS:
${dados.respostas}

---
Dashboard: https://dashboard-deploy-zeta-drab.vercel.app
    `.trim();

    await transporter.sendMail({
      from: process.env.GMAIL_EMAIL,
      to: process.env.GMAIL_EMAIL,
      subject: `🎯 Novo Lead Qualificado (${origem}) - ${dados.nome}`,
      text: mensagem
    });

    console.log('✅ Email enviado com sucesso');
    return true;
  } catch (error) {
    console.error('❌ Erro ao enviar email:', error.message);
    return false;
  }
}

module.exports = { enviarEmail };
