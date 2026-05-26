# M-CORE EXECUTOR — Guia de Deploy em 5 Passos

## Pré-requisitos
- Conta gratuita na [Railway](https://railway.app) ou [Render](https://render.com)
- Conta no [GitHub](https://github.com) (gratuita)

---

## PASSO 1 — Suba o código no GitHub

1. Acesse [github.com](https://github.com) → clique em **New repository**
2. Nome: `mcore-executor` → clique **Create repository**
3. Na tela seguinte, clique em **uploading an existing file**
4. Arraste os 4 arquivos (`server.js`, `package.json`, `.env.example`, `Procfile`) → clique **Commit changes**

---

## PASSO 2 — Crie o serviço na Railway

1. Acesse [railway.app](https://railway.app) → **Start a New Project**
2. Escolha **Deploy from GitHub repo**
3. Autorize o GitHub e selecione o repositório `mcore-executor`
4. Railway detecta automaticamente o `package.json` e faz o deploy

> **Render:** Em [render.com](https://render.com) → **New Web Service** → conecte o mesmo repositório → Runtime: **Node** → Start Command: `node server.js`

---

## PASSO 3 — Configure as variáveis de ambiente

Na Railway: clique no seu serviço → aba **Variables** → **Add Variable**

| Variável | Valor |
|---|---|
| `TOKEN` | `seu-token-secreto-aqui` ← **MUDE ISSO** |
| `KEYWORDS` | `bitcoin,ia,anthropic` |
| `MONITOR_URLS` | `https://seusite.com` |
| `SCRAPE_INTERVAL` | `60000` |

> A variável `PORT` é configurada **automaticamente** pela Railway/Render. Não precisa adicionar.

---

## PASSO 4 — Pegue a URL pública

1. Na Railway: aba **Settings** → seção **Networking** → clique **Generate Domain**
2. Você receberá uma URL como: `https://mcore-executor-production.up.railway.app`
3. Anote essa URL — você vai precisar dela no Dashboard

---

## PASSO 5 — Conecte ao seu Dashboard

1. Abra seu **M-CORE SENTINEL v4 Dashboard**
2. Vá na aba **EXECUTOR BRIDGE**
3. No campo **URL do Executor**, cole a URL do passo 4:
   ```
   https://mcore-executor-production.up.railway.app
   ```
4. No campo **Token**, coloque o mesmo token que você definiu no Passo 3
5. Clique **CONECTAR**

O pill `EXECUTOR ONLINE · BRIDGE ATIVA` vai acender em laranja. Pronto. 🟠

---

## Testando sem o Dashboard

Abra no browser para ver o status ao vivo:
```
https://sua-url.railway.app/health
```

Resposta esperada:
```json
{
  "status": "online",
  "version": "1.0",
  "clients": 0,
  "agents": { "social": {...}, "infra": {...} }
}
```

---

## Personalizando os Agentes

| O que mudar | Onde no `server.js` |
|---|---|
| Feeds RSS monitorados | Array `RSS_FEEDS` na função `runScan()` |
| O que fazer com ações aprovadas | Função `runApprovedAction()` |
| Novos agentes | Adicione em `agentStates` e no `switch` do `handleCommand()` |

---

**M-CORE EXECUTOR v1.0** — Conexão validada com M-CORE SENTINEL v4
