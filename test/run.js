#!/usr/bin/env node
// Uji server.js terhadap server tiruan (mock) lokal: OpenAI-compatible,
// Anthropic, dan MCP Pasal.id. Tanpa internet, tanpa dependensi.
//
//   node test/run.js

'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
let failures = 0;
let passes = 0;

function check(name, cond, detail) {
  if (cond) {
    passes++;
    console.log(`PASS  ${name}`);
  } else {
    failures++;
    console.log(`FAIL  ${name}${detail !== undefined ? '  -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function listen(handler) {
  return new Promise((resolve) => {
    const s = http.createServer(handler);
    s.listen(0, '127.0.0.1', () => resolve(s));
  });
}

function freePort() {
  return new Promise((resolve) => {
    const s = http.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

function readBody(req) {
  return new Promise((resolve) => {
    const c = [];
    req.on('data', (d) => c.push(d));
    req.on('end', () => resolve(Buffer.concat(c).toString('utf8')));
  });
}

// ---------------------------------------------------------------------------
// Mock 1: API kompatibel OpenAI
// ---------------------------------------------------------------------------
const openaiState = { last: null, lastAuth: null, slowClosed: false };

async function openaiHandler(req, res) {
  const body = JSON.parse((await readBody(req)) || '{}');
  openaiState.last = body;
  openaiState.lastAuth = req.headers.authorization;
  if (req.url !== '/v1/chat/completions') {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: { message: 'no route' } }));
  }
  if (req.headers.authorization === 'Bearer bad-key') {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: { message: 'Incorrect API key provided: bad-key', type: 'invalid_request_error' } }));
  }
  if (body.model === 'missing-model') {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: { message: 'The model `missing-model` does not exist or you do not have access to it.' } }));
  }
  if (body.model === 'rate-model') {
    res.writeHead(429, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: { message: 'Rate limit reached' } }));
  }
  if (body.model === 'no-system-model' && body.messages.some((m) => m.role !== 'user')) {
    openaiState.rejected = (openaiState.rejected || 0) + 1;
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: { message: 'System role not supported' } }));
  }
  const prompt = body.messages[0].content;
  const long = prompt === 'LONG';

  if (!body.stream) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(
      JSON.stringify({
        id: 'x',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: long ? 'Jawaban terpotong' : `Halo dari ${body.model}` },
            finish_reason: long ? 'length' : 'stop',
          },
        ],
      })
    );
  }

  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const ev = (o) => `data: ${JSON.stringify(o)}`;
  const chunk = (delta, finish) => ({ id: 'x', choices: [{ index: 0, delta, finish_reason: finish || null }] });

  if (prompt === 'PAUSE') {
    // diam sebentar di tengah jawaban; server harus mengirim komentar ping
    res.write(ev(chunk({ content: 'awal ' })) + '\n\n');
    await sleep(300);
    res.write(ev(chunk({ content: 'akhir' })) + '\n\n' + ev(chunk({}, 'stop')) + '\n\ndata: [DONE]\n\n');
    res.end();
    return;
  }
  if (prompt === 'CUT') {
    // penyedia memutus sambungan di tengah jawaban
    res.write(ev(chunk({ content: 'sebagian ' })) + '\n\n');
    await sleep(20);
    res.socket.destroy();
    return;
  }

  if (prompt === 'SLOW') {
    res.write(ev(chunk({ content: 'mulai' })) + '\n\n');
    res.on('close', () => {
      openaiState.slowClosed = true;
    });
    return; // tidak pernah selesai; harus dibatalkan oleh server.js
  }

  // Sengaja campur pemisah \n\n dan \r\n\r\n, potong di tengah baris,
  // sisipkan komentar, delta peran, dan delta reasoning saja.
  const parts = [
    ': keep-alive\n\n',
    ev(chunk({ role: 'assistant', content: '' })) + '\r\n\r\n',
    ev(chunk({ reasoning_content: 'berpikir...' })) + '\n\n',
    ev(chunk({ content: 'Pasal ' })) + '\n\n',
    ev(chunk({ content: '1338 ' })) + '\r\n\r\n',
    ev(chunk({ content: 'KUHPerdata' })) + '\n\n',
    ev(chunk({}, long ? 'length' : 'stop')) + '\n\n',
    'data: [DONE]\n\n',
  ];
  const all = parts.join('');
  // kirim dalam potongan 7 byte untuk menguji buffering
  for (let i = 0; i < all.length; i += 7) {
    res.write(all.slice(i, i + 7));
    await sleep(1);
  }
  res.end();
}

// ---------------------------------------------------------------------------
// Mock 2: API Anthropic
// ---------------------------------------------------------------------------
const anthropicState = { last: null, headers: null };

async function anthropicHandler(req, res) {
  const body = JSON.parse((await readBody(req)) || '{}');
  anthropicState.last = body;
  anthropicState.headers = req.headers;
  if (req.url !== '/v1/messages') {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'no route' } }));
  }
  if (req.headers['x-api-key'] !== 'ant-key' || req.headers['anthropic-version'] !== '2023-06-01') {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }));
  }
  const prompt = body.messages[0].content;
  const stop = prompt === 'LONG' ? 'max_tokens' : prompt === 'REFUSE' ? 'refusal' : 'end_turn';

  if (!body.stream) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(
      JSON.stringify({
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'rahasia' },
          { type: 'text', text: 'Halo ' },
          { type: 'text', text: `dari ${body.model}` },
        ],
        stop_reason: stop,
      })
    );
  }

  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const e = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  const out = [
    e('message_start', { message: { id: 'msg_1', content: [], stop_reason: null } }),
    e('content_block_start', { index: 0, content_block: { type: 'thinking', thinking: '' } }),
    e('content_block_delta', { index: 0, delta: { type: 'thinking_delta', thinking: 'hmm' } }),
    e('content_block_stop', { index: 0 }),
    e('ping', {}),
    e('content_block_start', { index: 1, content_block: { type: 'text', text: '' } }),
    e('content_block_delta', { index: 1, delta: { type: 'text_delta', text: 'Halo ' } }),
    e('content_block_delta', { index: 1, delta: { type: 'text_delta', text: 'Anthropic' } }),
    e('content_block_stop', { index: 1 }),
    e('message_delta', { delta: { stop_reason: stop }, usage: { output_tokens: 3 } }),
    e('message_stop', {}),
  ].join('');
  for (let i = 0; i < out.length; i += 11) {
    res.write(out.slice(i, i + 11));
    await sleep(1);
  }
  res.end();
}

// ---------------------------------------------------------------------------
// Mock 3: server MCP Streamable HTTP (Pasal.id)
// ---------------------------------------------------------------------------
const mcpState = {
  initCount: 0,
  initByToken: {},
  initializedNotified: 0,
  sessions: new Map(), // id -> {token, initialized}
  expireNext: false,
  failInitFor: new Set(),
  toolCalls: 0,
  lastProtoHeader: null,
  nextSession: 1,
};
const GOOD_TOKENS = new Set(['good-token', 'good-token-2', 'flaky-token']);

async function mcpHandler(req, res) {
  const raw = await readBody(req);
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const json = (status, obj, headers) => {
    res.writeHead(status, { 'Content-Type': 'application/json', ...(headers || {}) });
    res.end(obj === undefined ? '' : JSON.stringify(obj));
  };
  if (req.method !== 'POST' || req.url !== '/mcp') return json(404, { error: 'no route' });
  if (!GOOD_TOKENS.has(token)) return json(401, { error: 'invalid_token', error_description: 'bad token' });
  const accept = req.headers.accept || '';
  if (!accept.includes('application/json') || !accept.includes('text/event-stream')) {
    return json(406, { error: 'bad accept' });
  }
  const msg = JSON.parse(raw);

  if (msg.method === 'initialize') {
    if (mcpState.failInitFor.has(token)) {
      mcpState.failInitFor.delete(token);
      return json(503, { error: 'temporarily unavailable' });
    }
    mcpState.initCount++;
    mcpState.initByToken[token] = (mcpState.initByToken[token] || 0) + 1;
    const sid = `sess-${mcpState.nextSession++}`;
    mcpState.sessions.set(sid, { token, initialized: false });
    await sleep(30); // beri waktu panggilan bersamaan untuk "balapan"
    return json(
      200,
      {
        jsonrpc: '2.0',
        id: msg.id,
        result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'mock-pasal', version: '0' } },
      },
      { 'Mcp-Session-Id': sid }
    );
  }

  const sid = req.headers['mcp-session-id'];
  const sess = sid && mcpState.sessions.get(sid);
  if (!sid) return json(400, { jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32000, message: 'Missing session' } });
  if (!sess || sess.token !== token) return json(404, { jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32001, message: 'Session not found' } });

  if (msg.method === 'notifications/initialized') {
    sess.initialized = true;
    mcpState.initializedNotified++;
    res.writeHead(202);
    return res.end();
  }

  if (msg.method === 'tools/call') {
    mcpState.lastProtoHeader = req.headers['mcp-protocol-version'];
    if (!sess.initialized) return json(400, { jsonrpc: '2.0', id: msg.id, error: { code: -32002, message: 'not initialized' } });
    if (mcpState.expireNext) {
      mcpState.expireNext = false;
      mcpState.sessions.delete(sid);
      return json(404, { jsonrpc: '2.0', id: msg.id, error: { code: -32001, message: 'Session expired' } });
    }
    mcpState.toolCalls++;
    const { name, arguments: args } = msg.params;
    if (args && args.fail) {
      return json(200, { jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: 'Invalid params: query kosong' } });
    }
    const result = {
      content: [{ type: 'text', text: `hasil ${name}: ${JSON.stringify(args)}` }],
      structuredContent: { tool: name, args },
      isError: false,
    };
    if (name === 'search_legal') {
      // jawab lewat SSE, didahului notifikasi progres dan pesan id lain
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Mcp-Session-Id': sid });
      res.write(`event: message\r\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: { progress: 1 } })}\r\n\r\n`);
      await sleep(5);
      res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 'other', result: {} })}\n\n`);
      const payload = JSON.stringify({ jsonrpc: '2.0', id: msg.id, result });
      // data multi-baris tidak valid untuk JSON yang berisi \n, jadi potong di tengah tulis saja
      res.write(`id: 1\nevent: message\ndata: ${payload.slice(0, 10)}`);
      await sleep(5);
      res.write(`${payload.slice(10)}\n\n`);
      // biarkan stream terbuka sebentar (server sungguhan bisa begitu)
      await sleep(200);
      return res.end();
    }
    return json(200, { jsonrpc: '2.0', id: msg.id, result });
  }

  return json(200, { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } });
}

// ---------------------------------------------------------------------------
// Klien HTTP kecil (http.request, supaya header Origin bisa dikendalikan)
// ---------------------------------------------------------------------------
function request(port, method, p, { headers, body, onFirstData } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
    const h = { ...(headers || {}) };
    if (data !== undefined) {
      if (!Object.keys(h).some((k) => k.toLowerCase() === 'content-type')) h['Content-Type'] = 'application/json';
      h['Content-Length'] = Buffer.byteLength(data);
    }
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: h }, (res) => {
      const chunks = [];
      let first = true;
      res.on('data', (c) => {
        chunks.push(c);
        if (first && onFirstData) {
          first = false;
          onFirstData(req, res);
        }
      });
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          /* bukan JSON */
        }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
      res.on('error', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8'), aborted: true }));
      res.on('aborted', () => resolve({ status: res.statusCode, aborted: true }));
    });
    req.on('error', (e) => (onFirstData ? resolve({ aborted: true }) : reject(e)));
    if (data !== undefined) req.write(data);
    req.end();
  });
}

function sseData(text) {
  return text
    .split('\n\n')
    .filter((b) => b.startsWith('data: '))
    .map((b) => JSON.parse(b.slice(6)));
}

function startServer(envOverrides) {
  return new Promise(async (resolve, reject) => {
    const port = await freePort();
    const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', ...envOverrides };
    const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('exit', (code) => reject(new Error(`server exited ${code}: ${out}`)));
    for (let i = 0; i < 100; i++) {
      await sleep(50);
      if (out.includes('Paugera berjalan')) return resolve({ child, port, output: () => out });
    }
    child.kill();
    reject(new Error('server did not start: ' + out));
  });
}

// ---------------------------------------------------------------------------
// Skenario
// ---------------------------------------------------------------------------
async function main() {
  const oai = await listen(openaiHandler);
  const ant = await listen(anthropicHandler);
  const mcp = await listen(mcpHandler);
  const oaiBase = `http://127.0.0.1:${oai.address().port}/v1`;
  const antBase = `http://127.0.0.1:${ant.address().port}`;
  const mcpUrl = `http://127.0.0.1:${mcp.address().port}/mcp`;

  // Semua variabel diisi eksplisit supaya .env lokal (bila ada) tidak ikut campur.
  const baseEnv = {
    LLM_PROVIDER: 'openai',
    LLM_BASE_URL: oaiBase + '/',
    LLM_API_KEY: 'test-key',
    LLM_MODEL: 'gpt-test',
    LLM_MODEL_QUICK: 'gpt-quick',
    LLM_MODEL_COMPLEX: '',
    LLM_MAX_TOKENS: '1234',
    LLM_MAX_TOKENS_PARAM: 'max_tokens',
    LLM_HEARTBEAT_MS: '50',
    LLM_SYSTEM_ROLE: '',
    PASAL_TOKEN: 'good-token',
    PASAL_MCP_URL: mcpUrl,
    ALLOW_BROWSER_SETTINGS: 'true',
  };
  const A = await startServer(baseEnv);
  const B = await startServer({
    ...baseEnv,
    LLM_API_KEY: '',
    LLM_MAX_TOKENS_PARAM: 'max_completion_tokens',
    LLM_SYSTEM_ROLE: 'developer',
    PASAL_TOKEN: '',
    ALLOW_BROWSER_SETTINGS: 'false',
  });
  const C = await startServer({
    ...baseEnv,
    LLM_BASE_URL: '',
    LLM_API_KEY: '',
    PASAL_TOKEN: '',
  }); // openai resmi tanpa kunci -> belum siap, tapi browser boleh override

  const a = A.port;
  try {
    // --- status & statis ---
    let r = await request(a, 'GET', '/api/status');
    check('status: configured server', r.status === 200 && r.json.llm === true && r.json.pasal === true && r.json.provider === 'openai' && r.json.model === 'gpt-test' && r.json.browserSettings === true, r.json);
    r = await request(B.port, 'GET', '/api/status');
    check('status: browser settings off, no pasal', r.json.pasal === false && r.json.browserSettings === false && r.json.llm === true, r.json);
    check('status: local openai-compatible URL needs no key', r.json.llm === true, r.json);
    r = await request(C.port, 'GET', '/api/status');
    check('status: api.openai.com without key is not ready', r.json.llm === false && r.json.pasal === false, r.json);

    const hasIndex = fs.existsSync(path.join(ROOT, 'index.html'));
    r = await request(a, 'GET', '/');
    check(
      `GET / ${hasIndex ? 'serves index.html' : 'returns 404 JSON (no index.html yet)'}`,
      hasIndex
        ? r.status === 200 && /text\/html; charset=utf-8/.test(r.headers['content-type']) && r.headers['cache-control'] === 'no-cache'
        : r.status === 404 && r.json && r.json.error.code === 'not_found',
      { status: r.status, ct: r.headers['content-type'] }
    );
    r = await request(a, 'GET', '/index.html');
    check('GET /index.html same as /', hasIndex ? r.status === 200 : r.status === 404);
    r = await request(a, 'GET', '/nope');
    check('unknown path -> 404 JSON', r.status === 404 && r.json.error.code === 'not_found');
    r = await request(a, 'GET', '/api/llm');
    check('GET /api/llm -> 405', r.status === 405 && r.json.error.code === 'method_not_allowed');

    // --- keamanan ---
    r = await request(a, 'POST', '/api/llm', { headers: { Origin: 'https://evil.example' }, body: { prompt: 'hai' } });
    check('Origin mismatch -> 403', r.status === 403 && r.json.error.code === 'forbidden_origin', r.json);
    r = await request(a, 'POST', '/api/llm', { headers: { Origin: `http://127.0.0.1:${a}` }, body: { prompt: 'hai' } });
    check('same Origin allowed', r.status === 200 && r.json.text === 'Halo dari gpt-test', r.json);
    r = await request(a, 'GET', '/api/status', { headers: { Origin: 'null' } });
    check('Origin "null" -> 403', r.status === 403);
    r = await request(a, 'POST', '/api/llm', { headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ prompt: 'hai' }) });
    check('text/plain body -> 415', r.status === 415 && r.json.error.code === 'unsupported_media_type', r.json);
    r = await request(a, 'POST', '/api/mcp', { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'name=ping' });
    check('form body on /api/mcp -> 415', r.status === 415);
    r = await request(a, 'POST', '/api/llm', { body: '{not json' });
    check('invalid JSON -> 400 bad_request', r.status === 400 && r.json.error.code === 'bad_request');
    r = await request(a, 'POST', '/api/llm', { body: 'x'.repeat(4 * 1024 * 1024 + 10) });
    check('body over 4 MB -> 413', r.status === 413 && r.json.error.code === 'too_large', r.status);
    r = await request(a, 'POST', '/api/llm', { body: { prompt: '' } });
    check('empty prompt -> 400', r.status === 400 && r.json.error.code === 'bad_request');

    // --- LLM openai ---
    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'Apa itu wanprestasi?', tier: 'default', stream: false } });
    check('openai non-stream text', r.status === 200 && r.json.text === 'Halo dari gpt-test' && r.json.truncated === false, r.json);
    check(
      'openai request shape (Bearer, max_tokens, single user message)',
      openaiState.lastAuth === 'Bearer test-key' &&
        openaiState.last.max_tokens === 1234 &&
        openaiState.last.stream === false &&
        openaiState.last.messages.length === 1 &&
        openaiState.last.messages[0].role === 'user',
      openaiState.last
    );
    // --- pesan sistem terpisah dari teks pengguna ---
    const pesan = () => openaiState.last.messages.map((m) => m.role + ':' + m.content).join(' | ');
    r = await request(a, 'POST', '/api/llm', { body: { system: 'ATURAN', prompt: 'TEKS' } });
    check('openai: system goes in its own message', r.status === 200 && pesan() === 'system:ATURAN | user:TEKS', pesan());
    openaiState.rejected = 0;
    r = await request(a, 'POST', '/api/llm', { body: { system: 'ATURAN', prompt: 'TEKS', config: { model: 'no-system-model' } } });
    check('model without a system role: retried once with the rules in front', r.status === 200 && openaiState.rejected === 1 && pesan() === 'user:ATURAN\n\nTEKS', pesan());
    r = await request(a, 'POST', '/api/llm', { body: { system: 'ATURAN', prompt: 'TEKS', stream: true, config: { model: 'no-system-model' } } });
    check('same retry while streaming', r.status === 200 && sseData(r.text).some((e) => e.done), r.text);
    r = await request(a, 'POST', '/api/llm', { body: { system: ['x'], prompt: 'TEKS' } });
    check('system must be a string', r.status === 400 && r.json.error.code === 'bad_request', r.json);
    r = await request(B.port, 'POST', '/api/llm', { body: { system: 'ATURAN', prompt: 'TEKS' } });
    check('LLM_SYSTEM_ROLE=developer is honoured', pesan() === 'developer:ATURAN | user:TEKS', pesan());
    r = await request(a, 'GET', '/api/status');
    check('status tells the page that system is supported', r.json.system === true, r.json);
    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'x', tier: 'quick' } });
    check('tier quick -> LLM_MODEL_QUICK', r.json.text === 'Halo dari gpt-quick', r.json);
    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'x', tier: 'complex' } });
    check('tier complex falls back to LLM_MODEL', r.json.text === 'Halo dari gpt-test', r.json);
    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'LONG' } });
    check('openai finish_reason length -> truncated', r.json.truncated === true, r.json);

    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'stream', stream: true } });
    let evs = sseData(r.text);
    check('openai stream content-type', /text\/event-stream/.test(r.headers['content-type']), r.headers['content-type']);
    check(
      'openai stream deltas concatenate (reasoning ignored)',
      evs.filter((e) => e.t).map((e) => e.t).join('') === 'Pasal 1338 KUHPerdata',
      evs
    );
    check('openai stream ends with done, not truncated', JSON.stringify(evs[evs.length - 1]) === '{"done":true,"truncated":false}', evs[evs.length - 1]);
    check('stream opens with a ping comment', r.text.startsWith(': ping\n\n'), r.text.slice(0, 40));
    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'PAUSE', stream: true } });
    evs = sseData(r.text);
    check(
      'quiet stream gets keep-alive pings and still finishes',
      (r.text.match(/^: ping$/gm) || []).length >= 3 &&
        evs.filter((e) => e.t).map((e) => e.t).join('') === 'awal akhir' &&
        evs[evs.length - 1].done === true,
      r.text
    );
    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'CUT', stream: true } });
    evs = sseData(r.text);
    check(
      'provider cut mid-stream -> partial text then error event, no done',
      evs.some((e) => e.t === 'sebagian ') && evs[evs.length - 1].error && evs[evs.length - 1].error.code === 'upstream' && !evs.some((e) => e.done),
      evs
    );
    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'LONG', stream: true } });
    evs = sseData(r.text);
    check('openai stream truncated flag', evs[evs.length - 1].done === true && evs[evs.length - 1].truncated === true, evs);

    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'x', config: { apiKey: 'bad-key' } } });
    check('upstream 401 -> 401 auth', r.status === 401 && r.json.error.code === 'auth', r.json);
    check('auth error leaks no key', !r.text.includes('bad-key') && !r.text.includes('test-key'), r.text);
    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'x', stream: true, config: { apiKey: 'bad-key' } } });
    check('upstream 401 while streaming -> JSON 401 before stream starts', r.status === 401 && r.json && r.json.error.code === 'auth', r.status);
    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'x', config: { model: 'missing-model' } } });
    check('upstream 404 model -> 400 bad_request with detail', r.status === 400 && r.json.error.code === 'bad_request' && r.json.error.message.includes('missing-model'), r.json);
    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'x', config: { model: 'rate-model' } } });
    check('upstream 429 -> 429 rate_limited', r.status === 429 && r.json.error.code === 'rate_limited', r.json);
    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'x', config: { baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'k' } } });
    check('network failure -> 502 upstream', r.status === 502 && r.json.error.code === 'upstream', r.json);
    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'x', config: { baseUrl: 'ftp://example.com' } } });
    check('bad baseUrl scheme -> 400', r.status === 400 && r.json.error.code === 'bad_request', r.json);

    // .env key is not sent to a browser-chosen base URL
    openaiState.lastAuth = 'unset';
    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'x', config: { baseUrl: oaiBase.replace('127.0.0.1', 'localhost') } } });
    check('env key not forwarded to browser-supplied baseUrl', r.status === 200 && openaiState.lastAuth === undefined, openaiState.lastAuth);

    // disconnect aborts upstream
    openaiState.slowClosed = false;
    await request(a, 'POST', '/api/llm', {
      body: { prompt: 'SLOW', stream: true },
      onFirstData: (req) => req.destroy(),
    });
    for (let i = 0; i < 40 && !openaiState.slowClosed; i++) await sleep(25);
    check('browser disconnect aborts upstream fetch', openaiState.slowClosed === true);

    // --- override ke Anthropic per permintaan ---
    const antCfg = { provider: 'anthropic', baseUrl: antBase, apiKey: 'ant-key', model: 'claude-test', modelQuick: 'claude-quick' };
    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'Halo', config: antCfg } });
    check('anthropic non-stream (text blocks joined, thinking skipped)', r.status === 200 && r.json.text === 'Halo dari claude-test' && r.json.truncated === false, r.json);
    check(
      'anthropic request shape (x-api-key, version, max_tokens)',
      anthropicState.headers['x-api-key'] === 'ant-key' &&
        anthropicState.headers['anthropic-version'] === '2023-06-01' &&
        !anthropicState.headers.authorization &&
        anthropicState.last.max_tokens === 1234 &&
        anthropicState.last.model === 'claude-test',
      anthropicState.last
    );
    r = await request(a, 'POST', '/api/llm', { body: { system: 'ATURAN', prompt: 'TEKS', config: antCfg } });
    check('anthropic: system goes in the top-level system field', anthropicState.last.system === 'ATURAN' && anthropicState.last.messages.length === 1 && anthropicState.last.messages[0].content === 'TEKS', anthropicState.last);
    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'Halo', tier: 'quick', config: antCfg } });
    check('anthropic modelQuick override', r.json.text === 'Halo dari claude-quick', r.json);
    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'Halo', stream: true, config: antCfg } });
    evs = sseData(r.text);
    check('anthropic stream deltas', evs.filter((e) => e.t).map((e) => e.t).join('') === 'Halo Anthropic', evs);
    check('anthropic stream done', JSON.stringify(evs[evs.length - 1]) === '{"done":true,"truncated":false}', evs);
    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'LONG', stream: true, config: antCfg } });
    evs = sseData(r.text);
    check('anthropic stream max_tokens -> truncated', evs[evs.length - 1].truncated === true, evs);
    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'LONG', config: antCfg } });
    check('anthropic non-stream max_tokens -> truncated', r.json.truncated === true, r.json);
    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'REFUSE', stream: true, config: antCfg } });
    evs = sseData(r.text);
    check('anthropic stream refusal -> error refused', evs[evs.length - 1].error && evs[evs.length - 1].error.code === 'refused', evs);
    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'REFUSE', config: antCfg } });
    check('anthropic non-stream refusal -> refused', r.json.error && r.json.error.code === 'refused', r.json);
    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'Halo', config: { ...antCfg, apiKey: 'wrong' } } });
    check('anthropic 401 -> auth', r.status === 401 && r.json.error.code === 'auth', r.json);
    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'Halo', config: { ...antCfg, baseUrl: antBase + '/v1/' } } });
    check('anthropic baseUrl ending in /v1 still works', r.status === 200 && r.json.text === 'Halo dari claude-test', r.json);
    r = await request(a, 'POST', '/api/llm', { body: { prompt: 'Halo', config: { provider: 'anthropic', baseUrl: antBase, model: 'claude-test' } } });
    check('provider switch without key -> 503 tanpa_kunci (env key not reused)', r.status === 503 && r.json.error.code === 'tanpa_kunci', r.json);

    // --- server B: browser settings dimatikan, param max_completion_tokens, tanpa kunci (lokal) ---
    r = await request(B.port, 'POST', '/api/llm', { body: { prompt: 'x', config: antCfg } });
    check('ALLOW_BROWSER_SETTINGS=false ignores config', r.status === 200 && r.json.text === 'Halo dari gpt-test', r.json);
    check('LLM_MAX_TOKENS_PARAM=max_completion_tokens', openaiState.last.max_completion_tokens === 1234 && openaiState.last.max_tokens === undefined, openaiState.last);
    check('no key -> no Authorization header', openaiState.lastAuth === undefined, openaiState.lastAuth);
    r = await request(B.port, 'POST', '/api/mcp', { body: { name: 'ping', arguments: {}, token: 'good-token' } });
    check('ALLOW_BROWSER_SETTINGS=false ignores token -> 503 tanpa_mcp', r.status === 503 && r.json.error.code === 'tanpa_mcp', r.json);

    // --- server C: belum siap ---
    r = await request(C.port, 'POST', '/api/llm', { body: { prompt: 'x' } });
    check('not ready -> 503 tanpa_kunci', r.status === 503 && r.json.error.code === 'tanpa_kunci', r.json);
    r = await request(C.port, 'POST', '/api/llm', { body: { prompt: 'x', config: { baseUrl: oaiBase, apiKey: 'test-key' } } });
    check('browser config makes unconfigured server usable', r.status === 200 && r.json.text === 'Halo dari gpt-test', r.json);
    r = await request(C.port, 'POST', '/api/mcp', { body: { name: 'ping' } });
    check('MCP without token -> 503 tanpa_mcp', r.status === 503 && r.json.error.code === 'tanpa_mcp', r.json);

    // --- MCP ---
    r = await request(a, 'POST', '/api/mcp', { body: { name: 'search_legal', arguments: { query: 'wanprestasi' } } });
    check(
      'MCP tools/call via SSE',
      r.status === 200 && r.json.result && r.json.result.structuredContent.tool === 'search_legal' && r.json.result.isError === false && r.json.result.content[0].type === 'text',
      r.json
    );
    check('MCP initialize + notifications/initialized sent', mcpState.initByToken['good-token'] === 1 && mcpState.initializedNotified >= 1, mcpState.initByToken);
    check('MCP-Protocol-Version header sent after init', mcpState.lastProtoHeader === '2025-06-18', mcpState.lastProtoHeader);
    r = await request(a, 'POST', '/api/mcp', { body: { name: 'read_law', arguments: { law_id: 'uu-1-1974' } } });
    check('MCP tools/call via JSON', r.status === 200 && r.json.result.structuredContent.tool === 'read_law', r.json);
    check('MCP session reused (one initialize for two calls)', mcpState.initByToken['good-token'] === 1, mcpState.initByToken);

    mcpState.expireNext = true;
    r = await request(a, 'POST', '/api/mcp', { body: { name: 'get_law_context', arguments: { citation: 'Pasal 1 UU 1/1974' } } });
    check('MCP session expiry (404) -> re-init and retry', r.status === 200 && r.json.result.structuredContent.tool === 'get_law_context' && mcpState.initByToken['good-token'] === 2, { status: r.status, inits: mcpState.initByToken });

    r = await request(a, 'POST', '/api/mcp', { body: { name: 'ping', token: 'wrong-token' } });
    check('MCP wrong token -> 401 needs_reauth', r.status === 401 && r.json.error.code === 'needs_reauth', r.json);
    check('needs_reauth message leaks no token', !r.text.includes('wrong-token'));
    r = await request(a, 'POST', '/api/mcp', { body: { name: 'delete_everything' } });
    check('MCP unknown tool -> 400 bad_request', r.status === 400 && r.json.error.code === 'bad_request', r.json);
    r = await request(a, 'POST', '/api/mcp', { body: { name: 'search_legal', arguments: { fail: true } } });
    check('MCP JSON-RPC error -> 502 tool_error', r.status === 502 && r.json.error.code === 'tool_error' && r.json.error.message.includes('query kosong'), r.json);
    r = await request(a, 'POST', '/api/mcp', { body: { name: 'ping', arguments: [1] } });
    check('MCP arguments must be an object', r.status === 400);

    const before = mcpState.initByToken['good-token-2'] || 0;
    const [c1, c2, c3] = await Promise.all([
      request(a, 'POST', '/api/mcp', { body: { name: 'ping', token: 'good-token-2' } }),
      request(a, 'POST', '/api/mcp', { body: { name: 'resolve_law', arguments: { q: 'UU ITE' }, token: 'good-token-2' } }),
      request(a, 'POST', '/api/mcp', { body: { name: 'search_court_decisions', arguments: { q: 'MK' }, token: 'good-token-2' } }),
    ]);
    check(
      'concurrent first calls share one initialize',
      c1.status === 200 && c2.status === 200 && c3.status === 200 && mcpState.initByToken['good-token-2'] - before === 1,
      { statuses: [c1.status, c2.status, c3.status], inits: mcpState.initByToken['good-token-2'] }
    );

    mcpState.failInitFor.add('flaky-token');
    r = await request(a, 'POST', '/api/mcp', { body: { name: 'ping', token: 'flaky-token' } });
    check('MCP init 5xx -> 502 server_unavailable', r.status === 502 && r.json.error.code === 'server_unavailable', r.json);
    r = await request(a, 'POST', '/api/mcp', { body: { name: 'ping', token: 'flaky-token' } });
    check('failed init not cached (next call succeeds)', r.status === 200 && r.json.result.structuredContent.tool === 'ping', r.json);

    // MCP server unreachable
    const D = await startServer({ ...baseEnv, PASAL_MCP_URL: 'http://127.0.0.1:1/mcp' });
    try {
      r = await request(D.port, 'POST', '/api/mcp', { body: { name: 'ping' } });
      check('MCP network failure -> 502 server_unavailable', r.status === 502 && r.json.error.code === 'server_unavailable', r.json);
      check('startup line shows no secrets', !D.output().includes('test-key') && !D.output().includes('good-token'), D.output());
    } finally {
      D.child.removeAllListeners('exit');
      D.child.kill();
    }

    // Di balik proxy HTTPS yang tidak meneruskan Host asli
    const PUB = 'https://8787-contoh.instabox.tech';
    const E = await startServer({ ...baseEnv, PUBLIC_ORIGIN: ` ${PUB}/ , https://kedua.example` });
    const F = await startServer({ ...baseEnv, TRUST_PROXY: 'true' });
    try {
      r = await request(a, 'GET', '/api/status', { headers: { Origin: PUB } });
      check('default: proxied Origin without PUBLIC_ORIGIN -> 403', r.status === 403 && r.json.error.code === 'forbidden_origin', r.json);
      r = await request(E.port, 'POST', '/api/llm', { headers: { Origin: PUB }, body: { prompt: 'hai' } });
      check('PUBLIC_ORIGIN allows that Origin (trailing slash/space ok)', r.status === 200 && r.json.text === 'Halo dari gpt-test', r.json);
      r = await request(E.port, 'GET', '/api/status', { headers: { Origin: 'https://kedua.example' } });
      check('PUBLIC_ORIGIN accepts a comma-separated second origin', r.status === 200, r.json);
      r = await request(E.port, 'GET', '/api/status', { headers: { Origin: 'http://8787-contoh.instabox.tech' } });
      check('PUBLIC_ORIGIN is exact (http vs https differs) -> 403', r.status === 403, r.json);
      r = await request(E.port, 'GET', '/api/status', { headers: { Origin: 'https://evil.example' } });
      check('PUBLIC_ORIGIN set: other Origin still 403', r.status === 403, r.json);
      r = await request(E.port, 'GET', '/api/status', { headers: { Origin: `http://127.0.0.1:${E.port}` } });
      check('PUBLIC_ORIGIN set: same-host Origin still allowed', r.status === 200, r.json);
      check('startup line lists the public origin', E.output().includes(PUB), E.output());
      r = await request(a, 'GET', '/api/status', { headers: { Origin: 'https://proxy.example', 'X-Forwarded-Host': 'proxy.example' } });
      check('X-Forwarded-Host ignored without TRUST_PROXY -> 403', r.status === 403, r.json);
      r = await request(F.port, 'GET', '/api/status', { headers: { Origin: 'https://proxy.example', 'X-Forwarded-Host': 'proxy.example' } });
      check('TRUST_PROXY=true honours X-Forwarded-Host', r.status === 200, r.json);
      r = await request(F.port, 'GET', '/api/status', { headers: { Origin: 'https://evil.example', 'X-Forwarded-Host': 'proxy.example' } });
      check('TRUST_PROXY=true: mismatched Origin still 403', r.status === 403, r.json);
    } finally {
      for (const s of [E, F]) {
        s.child.removeAllListeners('exit');
        s.child.kill();
      }
    }

    const logs = A.output() + B.output() + C.output();
    check('server logs contain no keys, tokens or prompts', !/test-key|bad-key|ant-key|good-token|wanprestasi|Apa itu/.test(logs), logs);
  } finally {
    for (const s of [A, B, C]) {
      s.child.removeAllListeners('exit');
      s.child.kill();
    }
    oai.closeAllConnections && oai.closeAllConnections();
    ant.closeAllConnections && ant.closeAllConnections();
    mcp.closeAllConnections && mcp.closeAllConnections();
    oai.close();
    ant.close();
    mcp.close();
  }

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error('FAIL  test harness crashed:', e);
  process.exit(1);
});
