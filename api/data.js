// Função serverless do Vercel: lê e grava os dados compartilhados no Vercel KV (Upstash Redis).
// Endpoints:
//   GET  /api/data  -> retorna { gravacoes, pessoas, cortes, cultos }
//   POST /api/data  -> salva  { gravacoes, pessoas, cortes, cultos }
// Segurança: se a variável de ambiente ACCESS_CODE estiver definida, exige o header x-access-code.

const { KV_URL, KV_TOKEN, kv } = require('./_util');
const DATA_KEY = 'controle-gravacoes:data';
// Carimbo trocado a cada gravação: o app manda ?v=<carimbo que já tem> e, se nada mudou, o banco só lê esse carimbo
// em vez do banco inteiro (~0,5 MB). Quem lê sem ?v= (robôs, versão antiga) continua recebendo tudo.
const VERSAO_KEY = 'controle-gravacoes:versao';

module.exports = async (req, res) => {
  const required = process.env.ACCESS_CODE || '';
  const sent = req.headers['x-access-code'] || '';
  if (required && sent !== required) {
    res.status(401).json({ error: 'codigo_invalido' });
    return;
  }
  if (!KV_URL || !KV_TOKEN) {
    res.status(500).json({ error: 'banco_nao_configurado', dica: 'Crie um Vercel KV e conecte ao projeto.' });
    return;
  }
  try {
    if (req.method === 'GET') {
      res.setHeader('Cache-Control', 'no-store');
      const tem = String((req.query && req.query.v) || '');
      if (tem) {
        const v = await kv(['GET', VERSAO_KEY]);
        if (v && v.result && String(v.result) === tem) { res.status(200).json({ igual: true }); return; }
      }
      const out = await kv(['MGET', DATA_KEY, VERSAO_KEY]);
      const [bruto, versao] = (out && out.result) || [];
      const data = bruto ? JSON.parse(bruto) : { gravacoes: [], pessoas: [] };
      if (versao) res.setHeader('X-Versao', String(versao));
      res.status(200).json(data);
      return;
    }
    if (req.method === 'POST') {
      let body = req.body;
      if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = null; } }
      if (!body || typeof body !== 'object') { res.status(400).json({ error: 'body_invalido' }); return; }
      // envio sem nenhuma lista (ex.: um {} por engano) apagaria o banco inteiro: recusa
      const CHAVES = ['gravacoes', 'pessoas', 'cortes', 'cultos'];
      if (!CHAVES.some(k => Array.isArray(body[k]))) { res.status(409).json({ error: 'envio_vazio_recusado' }); return; }
      // lista que não veio no envio (versão antiga do app, robô) fica como já estava guardada
      const safe = {};
      CHAVES.forEach(k => { safe[k] = Array.isArray(body[k]) ? body[k] : null; });
      if (CHAVES.some(k => !safe[k])) {
        const atual = await kv(['GET', DATA_KEY]);
        const d = atual && atual.result ? JSON.parse(atual.result) : {};
        CHAVES.forEach(k => { if (!safe[k]) safe[k] = Array.isArray(d[k]) ? d[k] : []; });
      }
      const versao = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      await kv(['MSET', DATA_KEY, JSON.stringify(safe), VERSAO_KEY, versao]);   // os dois juntos, numa operação só
      res.status(200).json({ ok: true, versao });
      return;
    }
    res.status(405).json({ error: 'metodo_nao_suportado' });
  } catch (e) {
    res.status(500).json({ error: String((e && e.message) || e) });
  }
};
