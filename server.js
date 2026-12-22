#!/usr/bin/env node
// Paugera — backend kecil tanpa dependensi untuk aplikasi chat hukum Indonesia.
//
// Tugasnya:
//   1. Menyajikan index.html (aplikasi browser).
//   2. Meneruskan prompt ke penyedia LLM pilihan pengguna (API kompatibel OpenAI
//      — OpenAI, OpenRouter, Groq, Together, Ollama, LM Studio, vLLM, dll — atau
//      API Anthropic), lengkap dengan streaming.
//   3. Menjadi klien MCP (Streamable HTTP) untuk server Pasal.id, supaya token
//      Pasal.id tidak pernah perlu ada di kode browser.
//
// Jalankan: `node server.js` (Node >= 18). Konfigurasi lewat .env — lihat .env.example.
// Kunci API dan prompt tidak pernah ditulis ke log.

'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------------------
// .env loader (KEY=value, kutip opsional, komentar #). process.env yang sudah
// ada selalu menang.
// ---------------------------------------------------------------------------
function loadEnvFile(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return; // .env opsional
  }
  for (const line of raw.split(/\r?\n/)) {
    let s = line.trim();
    if (!s || s.startsWith('#')) continue;
    if (s.startsWith('export ')) s = s.slice(7).trim();
    const eq = s.indexOf('=');
    if (eq <= 0) continue;
    const key = s.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let val = s.slice(eq + 1).trim();
    const q = val[0];
    if ((q === '"' || q === "'") && val.length >= 2 && val.lastIndexOf(q) > 0) {
      val = val.slice(1, val.lastIndexOf(q));
      if (q === '"') val = val.replace(/\\n/g, '\n').replace(/\\"/g, '"');
    } else {
      // komentar di akhir baris: "nilai  # catatan"
      const hash = val.search(/\s#/);
      if (hash >= 0) val = val.slice(0, hash).trim();
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

loadEnvFile(path.join(__dirname, '.env'));

// ---------------------------------------------------------------------------
// Konfigurasi
// ---------------------------------------------------------------------------
const DEFAULT_BASE = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
};

function env(name) {
  const v = process.env[name];
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : '';
}

function stripSlash(u) {
  return u.replace(/\/+$/, '');
}

function normProvider(p) {
  return String(p || '').toLowerCase() === 'anthropic' ? 'anthropic' : 'openai';
}

function boolEnv(name, dflt) {
  const v = env(name).toLowerCase();
  if (!v) return dflt;
  return !['0', 'false', 'no', 'off'].includes(v);
}

const ENV_PROVIDER = normProvider(env('LLM_PROVIDER') || 'openai');
const LLM_ENV = {
  provider: ENV_PROVIDER,
  baseUrl: stripSlash(env('LLM_BASE_URL') || DEFAULT_BASE[ENV_PROVIDER]),
  apiKey: env('LLM_API_KEY'),
  model: env('LLM_MODEL'),
  modelQuick: env('LLM_MODEL_QUICK') || env('LLM_MODEL'),
  modelComplex: env('LLM_MODEL_COMPLEX') || env('LLM_MODEL'),
};
// Komentar SSE berkala supaya proxy (misalnya proxy HTTPS di depan server) tidak menutup aliran yang sedang diam.
const HEARTBEAT_MS = parseInt(env('LLM_HEARTBEAT_MS'), 10) > 0 ? parseInt(env('LLM_HEARTBEAT_MS'), 10) : 15000;
const MAX_TOKENS = parseInt(env('LLM_MAX_TOKENS'), 10) > 0 ? parseInt(env('LLM_MAX_TOKENS'), 10) : 8192;
const MAX_TOKENS_PARAM = env('LLM_MAX_TOKENS_PARAM') || 'max_tokens';
// Peran pesan sistem pada API kompatibel OpenAI: "system" (bawaan), "developer", atau
// "user" untuk model yang tidak mengenal pesan sistem (aturannya digabung di depan pesan pengguna).
const SYSTEM_ROLE = ['developer', 'user'].includes(env('LLM_SYSTEM_ROLE').toLowerCase())
  ? env('LLM_SYSTEM_ROLE').toLowerCase()
  : 'system';
const PASAL_TOKEN = env('PASAL_TOKEN');
const PASAL_MCP_URL = env('PASAL_MCP_URL') || 'https://mcp.pasal.id/mcp';
const PORT = parseInt(env('PORT'), 10) || 8787;
const HOST = env('HOST') || '127.0.0.1';
const ALLOW_BROWSER_SETTINGS = boolEnv('ALLOW_BROWSER_SETTINGS', true);
// Alamat publik yang boleh memanggil API ini, misalnya bila server berada di balik
// proxy HTTPS yang tidak meneruskan Host asli. Dipisah koma: https://a.example,https://b.example
const PUBLIC_ORIGINS = new Set(
  env('PUBLIC_ORIGIN')
    .split(',')
    .map((x) => {
      try {
        const u = new URL(x.trim());
        return /^https?:$/.test(u.protocol) ? u.origin : '';
      } catch {
        return '';
      }
    })
    .filter(Boolean)
);
// Hanya bila server memang di balik proxy tepercaya: cocokkan Origin dengan X-Forwarded-Host.
const TRUST_PROXY = boolEnv('TRUST_PROXY', false);

const BODY_LIMIT = 4 * 1024 * 1024;
const INDEX_FILE = path.join(__dirname, 'index.html');
const MCP_TOOLS = new Set([
  'search_legal',
  'resolve_law',
  'get_law_context',
  'read_law',
  'search_court_decisions',
  'ping',
]);

// Siap = model ada DAN (ada kunci ATAU server lokal kompatibel OpenAI tanpa kunci).
function llmReady(c) {
  if (!c.model) return false;
  if (c.apiKey) return true;
  if (c.provider !== 'openai') return false;
  try {
    return new URL(c.baseUrl).hostname !== 'api.openai.com';
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Utilitas HTTP
// ---------------------------------------------------------------------------
class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function sendJson(res, status, obj, extraHeaders) {
  if (res.headersSent) return;
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...(extraHeaders || {}),
  });
  res.end(body);
}

function sendError(res, status, code, message) {
  sendJson(res, status, { error: { code, message } });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    req.on('data', (c) => {
      if (done) return;
      size += c.length;
      if (size > BODY_LIMIT) {
        done = true;
        reject(new ApiError(413, 'too_large', 'Permintaan terlalu besar (maks 4 MB).'));
        req.resume();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      const text = Buffer.concat(chunks).toString('utf8');
      try {
        const obj = text ? JSON.parse(text) : {};
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('not an object');
        resolve(obj);
      } catch {
        reject(new ApiError(400, 'bad_request', 'Body harus berupa objek JSON yang valid.'));
      }
    });
    req.on('error', (e) => {
      if (!done) {
        done = true;
        reject(e);
      }
    });
  });
}

// Hapus apa pun yang mirip kunci/token dari pesan upstream sebelum dikirim ke browser.
function scrub(msg, secrets) {
  let s = String(msg || '');
  for (const sec of secrets || []) {
    if (sec && sec.length >= 4) s = s.split(sec).join('***');
  }
  s = s.replace(/\b(sk|pk|rk)-[A-Za-z0-9_\-]{6,}/g, '***');
  s = s.replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, 'Bearer ***');
  s = s.replace(/\s+/g, ' ').trim();
  return s.length > 300 ? s.slice(0, 300) + '…' : s;
}

function upstreamMessage(text) {
  try {
    const j = JSON.parse(text);
    if (j && j.error) {
      if (typeof j.error === 'string') return j.error;
      if (j.error.message) return j.error.message;
    }
    if (j && typeof j.message === 'string') return j.message;
    if (j && typeof j.detail === 'string') return j.detail;
  } catch {
    /* bukan JSON */
  }
  return text;
}

// ---------------------------------------------------------------------------
// Parser SSE (dipakai untuk LLM dan MCP). Tangguh terhadap \r\n, \r, data
// multi-baris, dan potongan chunk di tengah baris.
// ---------------------------------------------------------------------------
async function* sseEvents(body) {
  const decoder = new TextDecoder('utf-8');
  let buf = '';
  let pendingCR = false;

  function* drain(final) {
    let idx;
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const ev = parseBlock(block);
      if (ev) yield ev;
    }
    if (final && buf.trim()) {
      const ev = parseBlock(buf);
      buf = '';
      if (ev) yield ev;
    }
  }

  for await (const chunk of body) {
    let text = (pendingCR ? '\r' : '') + decoder.decode(chunk, { stream: true });
    pendingCR = text.endsWith('\r');
    if (pendingCR) text = text.slice(0, -1);
    buf += text.replace(/\r\n?/g, '\n');
    yield* drain(false);
  }
  buf += decoder.decode().replace(/\r\n?/g, '\n') + (pendingCR ? '\n' : '');
  yield* drain(true);
}

function parseBlock(block) {
  let event = 'message';
  const data = [];
  for (const line of block.split('\n')) {
    if (!line || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'data') data.push(value);
    else if (field === 'event') event = value;
  }
  if (!data.length) return null;
  return { event, data: data.join('\n') };
}

// ---------------------------------------------------------------------------
// LLM
// ---------------------------------------------------------------------------

// Gabungkan konfigurasi .env dengan override dari browser (jika diizinkan).
function resolveLlmConfig(override) {
  const c = { ...LLM_ENV };
  if (!ALLOW_BROWSER_SETTINGS || !override || typeof override !== 'object') return c;
  const str = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : '');

  if (str(override.provider)) c.provider = normProvider(override.provider);
  let base = str(override.baseUrl);
  if (base) {
    if (!/^https?:\/\//i.test(base)) {
      throw new ApiError(400, 'bad_request', 'Base URL harus diawali http:// atau https://.');
    }
    try {
      new URL(base);
    } catch {
      throw new ApiError(400, 'bad_request', 'Base URL tidak valid.');
    }
    c.baseUrl = stripSlash(base);
  } else if (c.provider !== LLM_ENV.provider) {
    c.baseUrl = DEFAULT_BASE[c.provider];
  }
  // Kunci dari .env hanya dipakai untuk endpoint yang sama dengan di .env,
  // supaya kunci server tidak bisa "dibelokkan" ke URL lain dari browser.
  if (str(override.apiKey)) c.apiKey = str(override.apiKey);
  else if (c.provider !== LLM_ENV.provider || c.baseUrl !== LLM_ENV.baseUrl) c.apiKey = '';

  if (str(override.model)) {
    c.model = str(override.model);
    c.modelQuick = c.model;
    c.modelComplex = c.model;
  }
  if (str(override.modelQuick)) c.modelQuick = str(override.modelQuick);
  if (str(override.modelComplex)) c.modelComplex = str(override.modelComplex);
  return c;
}

function pickModel(c, tier) {
  if (tier === 'quick') return c.modelQuick || c.model;
  if (tier === 'complex') return c.modelComplex || c.model;
  return c.model;
}

// Aturan aplikasi (system) dikirim terpisah dari teks pengguna (prompt), supaya model
// bisa membedakan aturan Paugera dari teks yang ditulis atau ditempel orang lain.
function buildLlmRequest(c, model, system, prompt, stream, role) {
  const gabung = system && c.provider !== 'anthropic' && role === 'user';
  const messages = [{ role: 'user', content: gabung ? `${system}\n\n${prompt}` : prompt }];
  if (c.provider === 'anthropic') {
    const url = /\/v1$/.test(c.baseUrl) ? `${c.baseUrl}/messages` : `${c.baseUrl}/v1/messages`;
    const headers = {
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
    };
    if (c.apiKey) headers['x-api-key'] = c.apiKey;
    return { url, headers, body: { model, max_tokens: MAX_TOKENS, ...(system ? { system } : {}), messages, stream } };
  }
  if (system && !gabung) messages.unshift({ role, content: system });
  const headers = { 'Content-Type': 'application/json' };
  if (c.apiKey) headers.Authorization = `Bearer ${c.apiKey}`;
  const body = { model, messages, stream };
  body[MAX_TOKENS_PARAM] = MAX_TOKENS;
  return { url: `${c.baseUrl}/chat/completions`, headers, body };
}

// Sebagian model menolak pesan sistem ("System role not supported", "Developer instruction is not enabled").
function systemRoleRejected(status, text) {
  return (
    (status === 400 || status === 422) &&
    /\b(system|developer)\b.{0,40}\b(role|message|instruction|prompt)s?\b.{0,60}\b(not|unsupported|only|invalid)\b/i.test(upstreamMessage(text))
  );
}

function llmHttpError(status, text, secrets) {
  const detail = scrub(upstreamMessage(text), secrets);
  if (status === 401 || status === 403) {
    return new ApiError(401, 'auth', 'Kunci API ditolak oleh penyedia LLM. Periksa kunci dan base URL.');
  }
  if (status === 429) {
    return new ApiError(429, 'rate_limited', 'Penyedia LLM membatasi permintaan (rate limit/kuota). Coba lagi sebentar.');
  }
  if (status === 400 || status === 404 || status === 422) {
    return new ApiError(400, 'bad_request', `Permintaan ditolak penyedia LLM (${status})${detail ? ': ' + detail : ''}`);
  }
  return new ApiError(502, 'upstream', `Penyedia LLM bermasalah (${status})${detail ? ': ' + detail : ''}`);
}

function textOfOpenAiContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('');
  }
  return '';
}

async function handleLlm(req, res, body) {
  const prompt = body.prompt;
  if (typeof prompt !== 'string' || !prompt.trim()) {
    throw new ApiError(400, 'bad_request', 'Field "prompt" wajib diisi (string).');
  }
  if (body.system !== undefined && typeof body.system !== 'string') {
    throw new ApiError(400, 'bad_request', 'Field "system" harus berupa string.');
  }
  const system = (body.system || '').trim();
  const tier = ['quick', 'complex'].includes(body.tier) ? body.tier : 'default';
  const stream = body.stream === true;
  const c = resolveLlmConfig(body.config);
  if (!llmReady(c)) {
    throw new ApiError(503, 'tanpa_kunci', 'LLM belum dikonfigurasi: isi model dan kunci API di .env atau di Pengaturan.');
  }
  const model = pickModel(c, tier);
  const secrets = [c.apiKey];

  // Batalkan permintaan upstream bila browser memutus koneksi.
  const ac = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) ac.abort();
  });

  let up;
  for (let role = SYSTEM_ROLE; ; role = 'user') {
    const r = buildLlmRequest(c, model, system, prompt, stream, role);
    try {
      up = await fetch(r.url, {
        method: 'POST',
        headers: r.headers,
        body: JSON.stringify(r.body),
        signal: ac.signal,
      });
    } catch (e) {
      if (ac.signal.aborted) return;
      throw new ApiError(502, 'upstream', 'Tidak bisa menghubungi penyedia LLM. Periksa base URL dan koneksi.');
    }
    if (up.ok) break;
    let text = '';
    try {
      text = await up.text();
    } catch {
      /* abaikan */
    }
    // Ulangi sekali dengan aturan digabung ke pesan pengguna bila model tidak mengenal pesan sistem.
    if (system && role !== 'user' && c.provider !== 'anthropic' && systemRoleRejected(up.status, text)) continue;
    throw llmHttpError(up.status, text, secrets);
  }

  if (!stream) {
    let data;
    try {
      data = await up.json();
    } catch {
      if (ac.signal.aborted) return;
      throw new ApiError(502, 'upstream', 'Balasan penyedia LLM bukan JSON yang valid.');
    }
    let text = '';
    let truncated = false;
    if (c.provider === 'anthropic') {
      if (data.stop_reason === 'refusal') {
        throw new ApiError(422, 'refused', 'Model menolak menjawab permintaan ini.');
      }
      text = (Array.isArray(data.content) ? data.content : [])
        .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('');
      truncated = data.stop_reason === 'max_tokens';
    } else {
      const choice = data && Array.isArray(data.choices) ? data.choices[0] : null;
      if (!choice) throw new ApiError(502, 'upstream', 'Balasan penyedia LLM tidak berisi pilihan jawaban.');
      text = textOfOpenAiContent(choice.message && choice.message.content);
      truncated = choice.finish_reason === 'length';
    }
    sendJson(res, 200, { text, truncated });
    return;
  }

  // --- Streaming: ubah SSE upstream jadi SSE sederhana untuk browser. ---
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const emit = (obj) => {
    if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(obj)}\n\n`);
  };
  const ping = () => {
    if (!res.writableEnded && !res.destroyed) res.write(': ping\n\n');
  };
  ping(); // kirim header dan sebaris komentar segera
  const heartbeat = setInterval(ping, HEARTBEAT_MS);

  let truncated = false;
  try {
    for await (const ev of sseEvents(up.body)) {
      if (ev.data === '[DONE]') break;
      let j;
      try {
        j = JSON.parse(ev.data);
      } catch {
        continue; // abaikan baris yang bukan JSON
      }
      if (c.provider === 'anthropic') {
        const type = j.type || ev.event;
        if (type === 'content_block_delta' && j.delta && j.delta.type === 'text_delta') {
          if (j.delta.text) emit({ t: j.delta.text });
        } else if (type === 'message_delta' && j.delta) {
          if (j.delta.stop_reason === 'max_tokens') truncated = true;
          if (j.delta.stop_reason === 'refusal') {
            throw new ApiError(422, 'refused', 'Model menolak menjawab permintaan ini.');
          }
        } else if (type === 'error') {
          const et = (j.error && j.error.type) || '';
          const code =
            et === 'rate_limit_error' ? 'rate_limited' : et === 'authentication_error' ? 'auth' : 'upstream';
          throw new ApiError(502, code, 'Penyedia LLM mengirim galat: ' + scrub((j.error && j.error.message) || et, secrets));
        } else if (type === 'message_stop') {
          break;
        }
      } else {
        if (j.error) {
          throw new ApiError(502, 'upstream', 'Penyedia LLM mengirim galat: ' + scrub(upstreamMessage(JSON.stringify(j)), secrets));
        }
        const choice = Array.isArray(j.choices) ? j.choices[0] : null;
        if (!choice) continue;
        // Hanya konten jawaban; delta "reasoning"/"reasoning_content" diabaikan.
        const piece = textOfOpenAiContent(choice.delta && choice.delta.content);
        if (piece) emit({ t: piece });
        if (choice.finish_reason === 'length') truncated = true;
      }
    }
    emit({ done: true, truncated });
  } catch (e) {
    if (ac.signal.aborted) return;
    const err =
      e instanceof ApiError ? e : new ApiError(502, 'upstream', 'Aliran jawaban dari penyedia LLM terputus.');
    emit({ error: { code: err.code, message: err.message } });
  } finally {
    clearInterval(heartbeat);
    if (!res.writableEnded) res.end();
  }
}

// ---------------------------------------------------------------------------
// Klien MCP (Streamable HTTP) untuk Pasal.id
// ---------------------------------------------------------------------------
const MCP_PROTOCOL_VERSION = '2025-06-18';
const MCP_TIMEOUT_MS = 60000;
const MCP_MAX_SESSIONS = 50;
const mcpSessions = new Map(); // token -> Promise<{sessionId, protocolVersion}>
let rpcId = 0;

class McpHttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
class McpRpcError extends Error {}

function mcpHeaders(token, session) {
  const h = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json, text/event-stream',
    'Content-Type': 'application/json',
  };
  if (session && session.sessionId) h['Mcp-Session-Id'] = session.sessionId;
  if (session && session.protocolVersion) h['MCP-Protocol-Version'] = session.protocolVersion;
  return h;
}

// Kirim satu pesan JSON-RPC. Untuk request (ada id) kembalikan {message, headers}.
async function mcpSend(token, session, msg) {
  let res;
  try {
    res = await fetch(PASAL_MCP_URL, {
      method: 'POST',
      headers: mcpHeaders(token, session),
      body: JSON.stringify(msg),
      signal: AbortSignal.timeout(MCP_TIMEOUT_MS),
    });
  } catch {
    throw new McpHttpError(0, 'network');
  }
  if (!res.ok) {
    let text = '';
    try {
      text = await res.text();
    } catch {
      /* abaikan */
    }
    throw new McpHttpError(res.status, scrub(upstreamMessage(text), [token]));
  }
  if (msg.id === undefined) {
    // notifikasi: 202 Accepted, isi diabaikan
    try {
      await res.arrayBuffer();
    } catch {
      /* abaikan */
    }
    return { message: null, headers: res.headers };
  }

  const ctype = (res.headers.get('content-type') || '').toLowerCase();
  const matches = (m) => m && typeof m === 'object' && m.id === msg.id && ('result' in m || 'error' in m);
  let found = null;

  if (ctype.includes('text/event-stream')) {
    const iter = sseEvents(res.body);
    try {
      for await (const ev of iter) {
        let j;
        try {
          j = JSON.parse(ev.data);
        } catch {
          continue;
        }
        const list = Array.isArray(j) ? j : [j];
        found = list.find(matches) || null;
        if (found) break;
      }
    } catch {
      throw new McpHttpError(0, 'stream');
    } finally {
      try {
        await iter.return();
      } catch {
        /* abaikan */
      }
      try {
        if (res.body && !res.body.locked) await res.body.cancel();
      } catch {
        /* abaikan */
      }
    }
  } else {
    let j;
    try {
      j = await res.json();
    } catch {
      throw new McpHttpError(502, 'invalid json');
    }
    const list = Array.isArray(j) ? j : [j];
    found = list.find(matches) || null;
  }
  if (!found) throw new McpHttpError(502, 'no response');
  return { message: found, headers: res.headers };
}

async function mcpRequest(token, session, method, params) {
  const { message, headers } = await mcpSend(token, session, { jsonrpc: '2.0', id: ++rpcId, method, params });
  if (message.error) {
    throw new McpRpcError(scrub(message.error.message || 'JSON-RPC error', [token]));
  }
  return { result: message.result, headers };
}

async function mcpInitialize(token) {
  const { result, headers } = await mcpRequest(token, null, 'initialize', {
    protocolVersion: MCP_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: 'paugera', version: '1.0.0' },
  });
  const session = {
    sessionId: headers.get('mcp-session-id') || '',
    protocolVersion: (result && result.protocolVersion) || MCP_PROTOCOL_VERSION,
  };
  await mcpSend(token, session, { jsonrpc: '2.0', method: 'notifications/initialized' });
  return session;
}

// Satu sesi per token; panggilan pertama yang bersamaan berbagi satu initialize.
function mcpSession(token) {
  let p = mcpSessions.get(token);
  if (!p) {
    if (mcpSessions.size >= MCP_MAX_SESSIONS) {
      mcpSessions.delete(mcpSessions.keys().next().value);
    }
    p = mcpInitialize(token);
    mcpSessions.set(token, p);
    // Init yang gagal tidak disimpan.
    p.catch(() => {
      if (mcpSessions.get(token) === p) mcpSessions.delete(token);
    });
  }
  return p;
}

async function mcpCallTool(token, name, args) {
  for (let attempt = 0; ; attempt++) {
    const p = mcpSession(token);
    const session = await p;
    try {
      const { result } = await mcpRequest(token, session, 'tools/call', { name, arguments: args });
      return result;
    } catch (e) {
      const expired = e instanceof McpHttpError && e.status === 404 && session.sessionId;
      const authFail = e instanceof McpHttpError && (e.status === 401 || e.status === 403);
      if ((expired || authFail) && mcpSessions.get(token) === p) mcpSessions.delete(token);
      if (expired && attempt === 0) continue; // sesi kedaluwarsa: init ulang sekali
      throw e;
    }
  }
}

function mcpError(e) {
  if (e instanceof McpRpcError) {
    return new ApiError(502, 'tool_error', `Pasal.id mengembalikan galat: ${e.message}`);
  }
  if (e instanceof McpHttpError) {
    if (e.status === 401 || e.status === 403) {
      return new ApiError(401, 'needs_reauth', 'Token Pasal.id ditolak. Periksa atau perbarui token.');
    }
    if (e.status === 429) {
      return new ApiError(429, 'rate_limited', 'Pasal.id membatasi permintaan. Coba lagi sebentar.');
    }
    const st = e.status ? ` (${e.status})` : '';
    return new ApiError(502, 'server_unavailable', `Server Pasal.id tidak bisa dihubungi${st}.`);
  }
  return new ApiError(502, 'server_unavailable', 'Server Pasal.id tidak bisa dihubungi.');
}

async function handleMcp(req, res, body) {
  const name = body.name;
  if (typeof name !== 'string' || !MCP_TOOLS.has(name)) {
    throw new ApiError(400, 'bad_request', `Tool tidak dikenal. Yang diizinkan: ${[...MCP_TOOLS].join(', ')}.`);
  }
  let args = body.arguments;
  if (args === undefined || args === null) args = {};
  if (typeof args !== 'object' || Array.isArray(args)) {
    throw new ApiError(400, 'bad_request', 'Field "arguments" harus berupa objek.');
  }
  let token = PASAL_TOKEN;
  if (ALLOW_BROWSER_SETTINGS && typeof body.token === 'string' && body.token.trim()) token = body.token.trim();
  if (!token) {
    throw new ApiError(503, 'tanpa_mcp', 'Token Pasal.id belum diisi: isi PASAL_TOKEN di .env atau di Pengaturan.');
  }
  let result;
  try {
    result = await mcpCallTool(token, name, args);
  } catch (e) {
    throw mcpError(e);
  }
  sendJson(res, 200, { result });
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
function serveIndex(res) {
  fs.stat(INDEX_FILE, (err, st) => {
    if (err || !st.isFile()) {
      sendError(res, 404, 'not_found', 'index.html tidak ditemukan di samping server.js.');
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Content-Length': st.size,
      'X-Content-Type-Options': 'nosniff',
    });
    const s = fs.createReadStream(INDEX_FILE);
    s.on('error', () => res.destroy());
    s.pipe(res);
  });
}

// Tolak permintaan lintas situs: Origin (bila ada) harus sama host-nya dengan Host,
// atau tercantum di PUBLIC_ORIGIN, atau (dengan TRUST_PROXY=true) sama dengan X-Forwarded-Host.
function originAllowed(req) {
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  let u;
  try {
    u = new URL(origin);
  } catch {
    return false;
  }
  if (!/^https?:$/.test(u.protocol)) return false;
  if (PUBLIC_ORIGINS.has(u.origin)) return true;
  if (u.host === String(req.headers.host || '')) return true;
  if (TRUST_PROXY) {
    const fwd = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
    if (fwd && u.host === fwd) return true;
  }
  return false;
}

function isJson(req) {
  const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  return ct === 'application/json';
}

async function route(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  if (!originAllowed(req)) {
    sendError(res, 403, 'forbidden_origin', 'Permintaan lintas situs ditolak.');
    return;
  }

  const routes = {
    '/': ['GET', 'HEAD'],
    '/index.html': ['GET', 'HEAD'],
    '/api/status': ['GET'],
    '/api/llm': ['POST'],
    '/api/mcp': ['POST'],
  };
  const allowed = routes[p];
  if (!allowed) {
    sendError(res, 404, 'not_found', 'Tidak ditemukan.');
    return;
  }
  if (!allowed.includes(req.method)) {
    sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Metode tidak diizinkan.' } }, { Allow: allowed.join(', ') });
    return;
  }

  if (p === '/' || p === '/index.html') {
    serveIndex(res);
    return;
  }
  if (p === '/api/status') {
    sendJson(res, 200, {
      llm: llmReady(LLM_ENV),
      pasal: !!PASAL_TOKEN,
      provider: LLM_ENV.provider,
      model: LLM_ENV.model || null,
      browserSettings: ALLOW_BROWSER_SETTINGS,
      system: true, // server ini menerima field "system" di /api/llm
    });
    return;
  }

  // POST /api/*
  if (!isJson(req)) {
    sendError(res, 415, 'unsupported_media_type', 'Content-Type harus application/json.');
    req.resume();
    return;
  }
  const body = await readJsonBody(req);
  if (p === '/api/llm') await handleLlm(req, res, body);
  else await handleMcp(req, res, body);
}

const server = http.createServer((req, res) => {
  route(req, res).catch((e) => {
    if (e instanceof ApiError) {
      sendError(res, e.status, e.code, e.message);
    } else {
      console.error('Galat internal:', e && e.name ? e.name : 'Error');
      if (res.headersSent) res.destroy();
      else sendError(res, 500, 'internal', 'Galat internal server.');
    }
  });
});

server.on('error', (e) => {
  console.error(`Server gagal berjalan: ${e.code || e.message}`);
  process.exit(1);
});

if (require.main === module) server.listen(PORT, HOST, () => {
  const shownHost = HOST.includes(':') ? `[${HOST}]` : HOST;
  const llm = llmReady(LLM_ENV) ? `ya (${LLM_ENV.provider})` : 'belum';
  console.log(
    `Paugera berjalan di http://${shownHost}:${PORT} — LLM: ${llm}, Pasal.id: ${PASAL_TOKEN ? 'ya' : 'belum'}` +
      (PUBLIC_ORIGINS.size ? `, alamat publik: ${[...PUBLIC_ORIGINS].join(', ')}` : '') +
      (TRUST_PROXY ? ', TRUST_PROXY aktif' : '')
  );
});

module.exports = { server, sseEvents, parseBlock, loadEnvFile };
