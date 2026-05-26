/**
 * M-CORE EXECUTOR v1.0
 * WebSocket Bridge + Agent Engine para M-CORE SENTINEL v4
 * Compatível com Railway / Render / VPS
 */

const http        = require('http');
const { WebSocketServer, WebSocket } = require('ws');
const { URL }     = require('url');

// ── CONFIG ──────────────────────────────────────────────────────────────────
const PORT           = process.env.PORT  || 3737;
const AUTH_TOKEN     = process.env.TOKEN || 'mcore-secret-token';
const SCRAPE_INTERVAL_MS = parseInt(process.env.SCRAPE_INTERVAL || '60000'); // 1 min

// ── STATE ────────────────────────────────────────────────────────────────────
const agentStates = {
  social: { status: 'idle', lastAction: 'Aguardando comando', posts: 0, errors: 0 },
  infra:  { status: 'idle', lastAction: 'Aguardando comando', checks: 0, errors: 0 },
};
let dashboardClients = new Set(); // conexões ativas do dashboard
let autoMonitorTimer = null;

// ── HTTP SERVER ──────────────────────────────────────────────────────────────
const httpServer = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      status: 'online',
      version: '1.0',
      clients: dashboardClients.size,
      agents: agentStates,
      ts: new Date().toISOString(),
    }));
  }

  // POST /command  (REST alternativo ao WebSocket)
  if (req.method === 'POST' && req.url === '/command') {
    const auth = req.headers['authorization'] || '';
    if (!auth.includes(AUTH_TOKEN)) {
      res.writeHead(401); return res.end('Unauthorized');
    }
    let body = '';
    req.on('data', d => (body += d));
    req.on('end', () => {
      try {
        const cmd = JSON.parse(body);
        handleCommand(cmd, null);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, cmd }));
      } catch (e) {
        res.writeHead(400); res.end('Bad JSON');
      }
    });
    return;
  }

  res.writeHead(404); res.end('M-CORE EXECUTOR online. Use /health ou /ws/dashboard');
});

// ── WEBSOCKET SERVER ─────────────────────────────────────────────────────────
const wss = new WebSocketServer({ server: httpServer });

wss.on('connection', (ws, req) => {
  // Verifica token na query string: /ws/dashboard?token=XXX
  const u     = new URL(req.url, `http://localhost`);
  const token = u.searchParams.get('token') || '';

  if (token !== AUTH_TOKEN) {
    ws.send(JSON.stringify({ type: 'error', message: 'Token inválido.' }));
    return ws.close(1008, 'Unauthorized');
  }

  dashboardClients.add(ws);
  log(`Dashboard conectado. Total: ${dashboardClients.size}`);

  // Envia estado inicial
  ws.send(JSON.stringify({
    type: 'connected',
    message: 'M-CORE EXECUTOR v1.0 online',
    agents: agentStates,
    ts: new Date().toISOString(),
  }));

  // Sync de agentes
  broadcast({ type: 'state_sync', agents: agentStates });

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      log(`CMD recebido: ${JSON.stringify(msg)}`);
      handleCommand(msg, ws);
    } catch (e) {
      ws.send(JSON.stringify({ type: 'error', message: 'JSON inválido.' }));
    }
  });

  ws.on('close', () => {
    dashboardClients.delete(ws);
    log(`Dashboard desconectado. Total: ${dashboardClients.size}`);
  });

  ws.on('error', (err) => log(`WS error: ${err.message}`));
});

// ── COMMAND HANDLER ──────────────────────────────────────────────────────────
function handleCommand(cmd, ws) {
  const { type, agent, action } = cmd;

  // Handshake inicial
  if (type === 'handshake') {
    return broadcast({ type: 'exec_log', agent: 'SYSTEM', message: `Handshake OK · Dashboard ${cmd.version || '?'}` });
  }

  // Comandos de agente
  if (type === 'command') {
    switch (action) {

      case 'start_monitor':
        return startAgent(agent);

      case 'stop_monitor':
        return stopAgent(agent);

      case 'run_scan':
        return runScan(agent);

      case 'approve':
        broadcast({ type: 'exec_log', agent, message: `✅ Ação aprovada: ${cmd.id || '?'}` });
        return runApprovedAction(cmd);

      case 'reject':
        return broadcast({ type: 'exec_log', agent, message: `❌ Ação rejeitada: ${cmd.id || '?'}` });

      default:
        return broadcast({ type: 'exec_log', agent: agent || 'SYS', message: `Comando desconhecido: ${action}` });
    }
  }
}

// ── AGENT: SOCIAL MONITOR ────────────────────────────────────────────────────
async function startAgent(agentName) {
  updateAgent(agentName, { status: 'online', lastAction: 'Monitor iniciado' });
  broadcast({ type: 'exec_log', agent: agentName, message: `▶ Agente ${agentName.toUpperCase()} INICIADO` });

  if (agentName === 'social') {
    if (autoMonitorTimer) clearInterval(autoMonitorTimer);
    autoMonitorTimer = setInterval(() => runScan('social'), SCRAPE_INTERVAL_MS);
    await runScan('social'); // primeira execução imediata
  }

  if (agentName === 'infra') {
    await runInfraCheck();
  }
}

function stopAgent(agentName) {
  if (agentName === 'social' && autoMonitorTimer) {
    clearInterval(autoMonitorTimer);
    autoMonitorTimer = null;
  }
  updateAgent(agentName, { status: 'idle', lastAction: 'Monitor parado' });
  broadcast({ type: 'exec_log', agent: agentName, message: `⏹ Agente ${agentName.toUpperCase()} PARADO` });
}

// ── SCAN: SOCIAL MONITOR ─────────────────────────────────────────────────────
// Usa RSS público (sem API key) para monitorar tópicos.
// Substitua os KEYWORDS e FEEDS conforme sua necessidade.
async function runScan(agentName) {
  const KEYWORDS = (process.env.KEYWORDS || 'bitcoin,ia,anthropic').split(',').map(k => k.trim().toLowerCase());
  const RSS_FEEDS = [
    'https://feeds.feedburner.com/TechCrunch',
    'https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml',
    'https://hnrss.org/newest',            // Hacker News
  ];

  updateAgent(agentName, { status: 'busy', lastAction: 'Executando scan…' });
  broadcast({ type: 'exec_log', agent: agentName, message: `🔍 Scan iniciado · Keywords: ${KEYWORDS.join(', ')}` });

  let totalMatches = 0;

  for (const feedUrl of RSS_FEEDS) {
    try {
      const items = await fetchRSS(feedUrl);
      const matches = items.filter(item =>
        KEYWORDS.some(kw => (item.title + ' ' + item.desc).toLowerCase().includes(kw))
      );

      if (matches.length > 0) {
        totalMatches += matches.length;
        for (const m of matches.slice(0, 3)) {
          // Envia para aprovação no dashboard
          broadcast({
            type: 'approval_request',
            id: `ap_${Date.now()}_${Math.random().toString(36).slice(2,6)}`,
            agent: agentName,
            title: m.title.slice(0, 80),
            body: `[${new URL(feedUrl).hostname}] ${m.link}`,
          });
        }
      }

      broadcast({ type: 'exec_log', agent: agentName, message: `📡 ${new URL(feedUrl).hostname} · ${items.length} itens · ${matches.length} matches` });
    } catch (err) {
      broadcast({ type: 'exec_log', agent: agentName, message: `⚠ Feed falhou: ${feedUrl} — ${err.message}` });
      updateAgent(agentName, { errors: (agentStates[agentName]?.errors || 0) + 1 });
    }
  }

  const prev = agentStates[agentName]?.posts || 0;
  updateAgent(agentName, { status: 'online', lastAction: `Último scan: ${new Date().toLocaleTimeString('pt-BR')}`, posts: prev + totalMatches });
  broadcast({ type: 'exec_log', agent: agentName, message: `✅ Scan concluído · ${totalMatches} matches totais` });
}

// ── SCAN: INFRA CHECK ────────────────────────────────────────────────────────
async function runInfraCheck() {
  const URLS = (process.env.MONITOR_URLS || 'https://google.com,https://github.com').split(',').map(u => u.trim());

  updateAgent('infra', { status: 'busy', lastAction: 'Verificando endpoints…' });

  let ok = 0, fail = 0;
  for (const url of URLS) {
    try {
      const start = Date.now();
      await httpGet(url);
      const ms = Date.now() - start;
      ok++;
      broadcast({ type: 'exec_log', agent: 'infra', message: `✅ ${url} · ${ms}ms` });
    } catch (e) {
      fail++;
      broadcast({ type: 'exec_log', agent: 'infra', message: `❌ ${url} OFFLINE — ${e.message}` });
    }
  }

  const prev = agentStates.infra?.checks || 0;
  updateAgent('infra', { status: 'online', lastAction: `Check: ${ok} OK / ${fail} FAIL`, checks: prev + URLS.length, errors: (agentStates.infra?.errors || 0) + fail });
}

// ── AÇÃO APROVADA ────────────────────────────────────────────────────────────
function runApprovedAction(cmd) {
  // Extensão: aqui você executa a ação real (postar, notificar, salvar no DB, etc)
  broadcast({ type: 'exec_log', agent: cmd.agent, message: `🚀 Executando ação aprovada: ${cmd.title || cmd.id}` });
  // TODO: integrar Telegram bot, salvar em DB, etc.
}

// ── HELPERS ──────────────────────────────────────────────────────────────────
function updateAgent(name, data) {
  if (agentStates[name]) {
    agentStates[name] = { ...agentStates[name], ...data };
    broadcast({ type: 'agent_update', agent: name, data: agentStates[name] });
  }
}

function broadcast(obj) {
  const payload = JSON.stringify(obj);
  for (const client of dashboardClients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}

function log(msg) {
  console.log(`[${new Date().toISOString()}] ${msg}`);
}

// RSS Parser leve (sem dependência extra)
async function fetchRSS(url) {
  const xml = await httpGet(url);
  const items = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/g;
  let m;
  while ((m = itemRegex.exec(xml)) !== null) {
    const block = m[1];
    const title = (block.match(/<title[^>]*>([\s\S]*?)<\/title>/) || [])[1] || '';
    const link  = (block.match(/<link[^>]*>([\s\S]*?)<\/link>/)  || [])[1] || '';
    const desc  = (block.match(/<description[^>]*>([\s\S]*?)<\/description>/) || [])[1] || '';
    items.push({ title: strip(title), link: strip(link), desc: strip(desc) });
  }
  return items;
}

function httpGet(url) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https') ? require('https') : require('http');
    const req = mod.get(url, { headers: { 'User-Agent': 'M-CORE-Executor/1.0' }, timeout: 8000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return resolve(httpGet(res.headers.location));
      }
      let data = '';
      res.on('data', d => (data += d));
      res.on('end', () => resolve(data));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
  });
}

function strip(s) {
  return s.replace(/<[^>]+>/g, '').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').trim();
}

// ── START ────────────────────────────────────────────────────────────────────
httpServer.listen(PORT, () => {
  log(`M-CORE EXECUTOR v1.0 rodando na porta ${PORT}`);
  log(`Token de autenticação: ${AUTH_TOKEN}`);
  log(`Health check: http://localhost:${PORT}/health`);
  log(`WebSocket: ws://localhost:${PORT}/ws/dashboard?token=${AUTH_TOKEN}`);
});
