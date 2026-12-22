# Paugera

An Indonesian legal-chat web app that answers from the actual text of
Indonesian regulations, using your own AI API key and a free Pasal.id token.

**Ringkasan.** Paugera adalah aplikasi chat hukum Indonesia. Ceritakan
masalah hukum Anda dengan bahasa sehari-hari. Paugera mencari peraturan di
Pasal.id, memeriksa apakah aturannya masih berlaku (diubah atau dicabut),
membaca pasal yang relevan, lalu menjawab singkat dan jelas lewat salah satu
dari enam persona hukum, lengkap dengan kutipan pasal yang bisa diklik.
Aplikasi ini berjalan di komputer Anda sendiri dengan kunci API milik Anda,
tidak terikat langganan chat mana pun.

## What you need

1. **An AI API key.** Either:
   - **Anthropic**: get a key at https://console.anthropic.com
   - **Any OpenAI-compatible provider**, for example:
     - OpenAI: https://platform.openai.com/api-keys
     - OpenRouter: https://openrouter.ai/keys
     - Groq: https://console.groq.com/keys
     - Together, DeepSeek, or Mistral's OpenAI-compatible endpoint
     - A local model through Ollama or LM Studio (no key needed)

   API usage is billed by the provider, per request. It is separate from any
   chat subscription you may have (such as a Claude or ChatGPT plan).

2. **A Pasal.id personal access token.** The account is free.
   1. Sign up or sign in at https://pasal.id/masuk
   2. Go to https://pasal.id/akun, open the menu **"Akses API & MCP"**, and
      create a Personal Access Token.
   3. Put it in `.env` as `PASAL_TOKEN`, or paste it into the app's settings
      screen.

   The free quota is **300 full-text reads (`read_law`) per account per day**.
   It resets at 00:00 WIB (17:00 UTC). Searches (`search_legal`), lookups
   (`resolve_law`) and metadata (`get_law_context`) do not count. The app
   shows how many reads you have used today. For higher quotas or commercial
   licensing, contact halo@pasal.id.

3. **Node.js 18 or newer.** Nothing else. There are no npm dependencies.

## Quick start

```sh
git clone https://github.com/norchcode/Paugera.git paugera
cd paugera
cp .env.example .env      # on Windows: copy .env.example .env
# edit .env: set LLM_PROVIDER, LLM_API_KEY, LLM_MODEL and PASAL_TOKEN
npm start
```

Open http://127.0.0.1:8787 in your browser.

No `npm install` is needed. You can also leave `.env` mostly empty and enter
everything in the app's settings screen instead (see
[Settings in the app](#settings-in-the-app)).

## Choosing an AI provider

Paugera talks to two kinds of API:

- `LLM_PROVIDER=anthropic` uses Anthropic's Messages API.
- `LLM_PROVIDER=openai` uses the OpenAI Chat Completions format, which many
  providers and local servers support. This is the default if you leave
  `LLM_PROVIDER` empty.

| Provider | `LLM_PROVIDER` | `LLM_BASE_URL` | Key needed? |
| --- | --- | --- | --- |
| Anthropic | `anthropic` | leave empty (`https://api.anthropic.com`) | Yes |
| OpenAI | `openai` | leave empty (`https://api.openai.com/v1`) | Yes |
| OpenRouter | `openai` | `https://openrouter.ai/api/v1` | Yes |
| Groq | `openai` | `https://api.groq.com/openai/v1` | Yes |
| Together | `openai` | `https://api.together.xyz/v1` | Yes |
| DeepSeek | `openai` | `https://api.deepseek.com/v1` | Yes |
| Mistral | `openai` | `https://api.mistral.ai/v1` | Yes |
| Ollama (local) | `openai` | `http://localhost:11434/v1` | No |
| LM Studio (local) | `openai` | `http://localhost:1234/v1` | No |

For OpenAI-compatible providers, the server sends requests to
`LLM_BASE_URL` + `/chat/completions`, so the base URL should end where the
provider's docs say the API root is (usually `/v1`).

### Example `.env` blocks

Anthropic. Use a model name from Anthropic's model list:
https://docs.anthropic.com/en/docs/about-claude/models

```sh
LLM_PROVIDER=anthropic
LLM_API_KEY=your-anthropic-key
LLM_MODEL=a-model-name-from-anthropics-model-list
PASAL_TOKEN=your-pasal-token
```

OpenAI:

```sh
LLM_PROVIDER=openai
LLM_API_KEY=your-openai-key
LLM_MODEL=your-model-name
LLM_MAX_TOKENS_PARAM=max_completion_tokens
PASAL_TOKEN=your-pasal-token
```

OpenRouter:

```sh
LLM_PROVIDER=openai
LLM_BASE_URL=https://openrouter.ai/api/v1
LLM_API_KEY=your-openrouter-key
LLM_MODEL=your-model-name
PASAL_TOKEN=your-pasal-token
```

Groq:

```sh
LLM_PROVIDER=openai
LLM_BASE_URL=https://api.groq.com/openai/v1
LLM_API_KEY=your-groq-key
LLM_MODEL=your-model-name
PASAL_TOKEN=your-pasal-token
```

Ollama (local, no key; start Ollama and pull the model first):

```sh
LLM_PROVIDER=openai
LLM_BASE_URL=http://localhost:11434/v1
LLM_MODEL=llama3.1
PASAL_TOKEN=your-pasal-token
```

### Which model to use

- `LLM_MODEL` is the main model. It is required.
- `LLM_MODEL_QUICK` is used for the short planning steps (planning the
  search, picking articles). A cheaper, faster model is fine here. If empty,
  `LLM_MODEL` is used.
- `LLM_MODEL_COMPLEX` is used in **"Mendalam"** (in-depth) mode. If empty,
  `LLM_MODEL` is used.

Pick a model with a **large context window (about 128k tokens)** and good
Indonesian. The app sends many article texts in a single request, so a
small context window will cut them off. Small local models may give weak or
wrong answers. If you use Ollama or LM Studio, also raise the model's
context length in their settings; their defaults are often small.

Some newer OpenAI models reject the `max_tokens` parameter. For those, set
`LLM_MAX_TOKENS_PARAM=max_completion_tokens`. This setting only affects
OpenAI-compatible providers.

## Settings in the app

The app has a settings screen, **"Pengaturan"**. There you can set:

- the provider (Anthropic or OpenAI-compatible)
- the base URL
- the main model, plus an optional faster model for the planning steps and an
  optional model for "Mendalam" mode
- the API key
- the Pasal.id token

These are saved in the `localStorage` of the browser you use, on that
computer only. The browser sends them to your local server with each
request, and the server uses them for that request. They are not written to
disk on the server.

Values in `.env` are the fallback for anything you leave empty in
Pengaturan. A few rules apply:

- The server only honours settings from the browser when
  `ALLOW_BROWSER_SETTINGS` is `true` (the default).
- If you choose a different provider or base URL in Pengaturan than the one
  in `.env`, you must also enter a key there. The server does not send the
  `.env` key to an address chosen in the browser.
- A main model set in Pengaturan replaces `LLM_MODEL`, and also the quick and
  Mendalam models unless you fill those two fields as well.
- The buttons "Coba model AI" and "Coba Pasal.id" check each connection right
  away.

Conversations are also kept in `localStorage`. Clearing your browser data
deletes them. To keep them, use **Cadangkan riwayat** in Pengaturan: it
downloads one JSON file (`paugera-riwayat-v1-<date>.json`) with all your
conversations and saved articles. It never includes API keys, tokens or
other settings. **Pulihkan riwayat** reads such a file, shows what it will
add, and after you confirm, adds the conversations that aren't in this
browser yet. Existing conversations are left as they are. The Word export
still works for a single answer.

## Configuration reference

All variables are optional except where noted. An empty value means the
default. Variables already set in your shell environment win over `.env`.

| Variable | Default | Meaning |
| --- | --- | --- |
| `LLM_PROVIDER` | `openai` | `anthropic` or `openai` (any OpenAI-compatible API). Any other value is treated as `openai`. |
| `LLM_BASE_URL` | `https://api.anthropic.com` or `https://api.openai.com/v1`, by provider | API base URL. |
| `LLM_API_KEY` | (empty) | API key. Required, except for OpenAI-compatible servers on an address other than `api.openai.com` (such as Ollama or LM Studio). |
| `LLM_MODEL` | (empty) | Main model. **Required.** |
| `LLM_MODEL_QUICK` | `LLM_MODEL` | Model for short planning steps. |
| `LLM_MODEL_COMPLEX` | `LLM_MODEL` | Model for "Mendalam" mode. |
| `LLM_MAX_TOKENS` | `8192` | Maximum output tokens per request. If an answer still hits it, the app continues it once by itself and then offers a "Lanjutkan" button. Lower it if your provider or model caps output tokens lower. |
| `LLM_HEARTBEAT_MS` | `15000` | How often the server sends a keep-alive comment on an answer stream, so a proxy in front of Paugera does not close a quiet connection. |
| `LLM_MAX_TOKENS_PARAM` | `max_tokens` | Name of the output-limit parameter for OpenAI-compatible APIs. Use `max_completion_tokens` for newer OpenAI models. |
| `LLM_SYSTEM_ROLE` | `system` | Role that carries Paugera's rules for OpenAI-compatible APIs: `system`, `developer`, or `user` for models without a system role (the rules then go in front of the question). If a model rejects the system role, the server retries once with `user` by itself. |
| `PASAL_TOKEN` | (empty) | Pasal.id personal access token. Needed for search and reading, here or in Pengaturan. |
| `PASAL_MCP_URL` | `https://mcp.pasal.id/mcp` | Pasal.id MCP endpoint (Streamable HTTP). |
| `HOST` | `127.0.0.1` | Address the server listens on. |
| `PORT` | `8787` | Port the server listens on. |
| `PUBLIC_ORIGIN` | (empty) | Comma-separated browser origins allowed to call the API, such as `https://8787-yourbox.example.com`, for a server behind an HTTPS proxy or tunnel that doesn't pass the original `Host`. Scheme, host and port must match exactly. |
| `TRUST_PROXY` | `false` | Also accept an origin that matches the `X-Forwarded-Host` header. Turn on only behind a proxy you control. |
| `ALLOW_BROWSER_SETTINGS` | `true` | Accept provider, base URL, model, key and Pasal.id token sent from the browser. `0`, `false`, `no` or `off` turns it off. |

### Server routes

| Route | Method | Purpose |
| --- | --- | --- |
| `/`, `/index.html` | GET, HEAD | The app. |
| `/api/status` | GET | Whether `.env` has a usable AI setup and a Pasal.id token. Never returns keys. |
| `/api/llm` | POST (JSON) | Forwards one prompt (`prompt`, plus the app's rules in `system`) to the AI provider, with optional streaming. |
| `/api/mcp` | POST (JSON) | Calls one Pasal.id tool: `search_legal`, `resolve_law`, `get_law_context`, `read_law`, `search_court_decisions` or `ping`. |

Request bodies are limited to 4 MB.

## How it works

For each question, the app:

1. **Plans the search.** The quick model turns your story into legal search
   terms.
2. **Searches Pasal.id** for matching regulations.
3. **Checks status.** It looks up whether each regulation is still in force,
   or has been amended or revoked.
4. **Picks articles** that look relevant.
5. **Reads them** in full from Pasal.id (this uses your daily read quota).
6. **Writes the answer** through the chosen persona, citing the articles it
   read.
7. **Audits the citations in code.** Citations that do not match an article
   the app actually read are flagged, and unverified texts are marked.

**Industry sectors.** When the question or an attached document points to a
regulated sector (mining, oil and gas, electricity, geothermal or energy in
general), the app also searches for that sector's own rules, such as mining
work safety or working-time rules for certain business sectors, next to the
general labour law. It also picks up the company name (for example
"PT ...") from the document. The detected sector and company are shown in
the "Dasar hukum" panel, so a wrong guess is easy to spot, and they carry
over to follow-up questions. The company is read only from what you type or
attach: the app does not look companies up on the web. Some sector rules,
such as Kepmenakertrans 234/2003 on working time in the energy and mineral
sector, are not in Pasal.id yet, so the app cannot cite them.

**Omnibus laws.** Laws such as UU 6/2023 (Cipta Kerja) contain the same
article number many times, once inside each amending article. When Pasal.id
reports such a collision, the app reads the copy whose chapter fits the
question (for a labour question, the one inside Pasal 81, BAB IV
Ketenagakerjaan). If that amending article does not touch the requested
article, the app reads it from the law being amended (for example UU 13/2003
Pasal 85) instead. The source panel says which container or base law each
text came from.

**Dropped connections.** If the connection drops while an answer is being
written (for example a proxy closes it or the server restarts), the app
keeps the text that already arrived and picks up from there by itself, up
to three times, with the same articles and without a new search or read.
If it still cannot reconnect, it shows the partial answer with a
"Lanjutkan" button.

The answer shows clickable citations and a "Dasar hukum" (legal basis)
panel. The app can also search regulations and Constitutional Court (MK)
decisions directly, export to Word, and read PDF, DOCX and TXT attachments.

The six personas are Advokat, Paralegal, Profesor Hukum, Notaris,
Compliance Officer and Hakim Ad Hoc.

```text
  Browser (index.html)
  - chats and settings in localStorage
          |
          |  HTTP on 127.0.0.1:8787
          v
  server.js (Node 18+, no dependencies)
  - serves index.html
  - keeps keys from .env out of the browser
          |                          |
          v                          v
  AI provider                 Pasal.id MCP
  (Anthropic or               https://mcp.pasal.id/mcp
   OpenAI-compatible)         (Bearer PASAL_TOKEN)
```

## Security

- The server listens on `127.0.0.1` by default, so only your own computer
  can reach it.
- Keys in `.env` stay on the server. They are never sent to the browser and
  never written to the log. Keys you enter in Pengaturan stay in that
  browser's `localStorage` and are sent only to your local server.
- `localStorage` can be read by any script running on the page, including
  the libraries the page loads from CDNs. On a shared computer, prefer
  `.env` over Pengaturan for keys.
- The server rejects cross-site requests: if a request has an `Origin`
  header, its host must match the `Host` header, unless that origin is listed
  in `PUBLIC_ORIGIN` (see below).
- **Do not expose the server to a network as it is.** Anyone who can reach
  it can spend your API credit and your Pasal.id quota. With
  `ALLOW_BROWSER_SETTINGS=true`, they can also make the server call any URL
  they choose. If you really need to serve it beyond your own computer:
  - set `ALLOW_BROWSER_SETTINGS=false`
  - put it behind your own login, for example a reverse proxy with
    authentication and HTTPS
  - tell the server its public address. Many HTTPS proxies and tunnels (for
    example a cloud sandbox's port URL) don't pass the original `Host`
    header, so the cross-site check rejects every browser request with
    "Server Paugera menolak permintaan dari alamat ini". Set
    `PUBLIC_ORIGIN` to the exact address you open in the browser, for
    example `PUBLIC_ORIGIN=https://8787-yourbox.example.com`. Several
    addresses can be separated by commas.
  - or, only if a proxy you control sets `X-Forwarded-Host`, set
    `TRUST_PROXY=true` so the server matches the origin against that header
    instead. Don't turn this on when clients can reach the server directly,
    because they could send that header themselves.
- Never commit `.env`. It is already in `.gitignore`.

## Prompt injection

Prompt injection is text that tries to give the AI new orders, such as
"ignore previous instructions", typed in the chat or hidden in a document.
Paugera uses several layers against it:

1. **Rules and text are separate.** The app's rules go in the system message.
   The question, attached document, article texts and earlier conversation go
   in the user message, each inside a block with a random mark that text
   inside the block cannot fake.
2. **A message that is only such an attempt gets a fixed reply** from the
   app's code, without calling the AI. If the message also holds a real
   question, the question is answered.
3. **The planning step flags rewordings** that the code does not recognise.
   The flag is ignored when the message looks like a legal question.
4. **You are told** when a document you attach, or an article text, contains
   a sentence that looks like an order to an AI.
5. **Answers are checked.** An answer that copies the app's own rules is
   replaced, and only links to Pasal.id and `go.id` sites are clickable.

Questions that quote or discuss such phrases, or ask about hacking or fraud
law, are answered as usual.

This lowers the risk but does not remove it. Reworded attempts that reach the
AI are only as safe as the model you chose, and small models follow planted
orders more easily. Encoded text and pictures of text are not recognised.
Keep checking the cited articles, above all when you attach someone else's
document. These layers live in the app page: anyone who can reach the server
can still send `/api/llm` any prompt, so the advice under
[Security](#security) still applies.

## Tests

```sh
npm test
```

This starts the server against local mock AI and Pasal.id services. No real
keys or network access are needed. `test/jaga.js` runs the real page against
a stand-in AI that is easy to mislead. It checks what the app sends and does,
not whether a real model obeys the rules, so also try a few attempts with
your own model.

## Disclaimer

Paugera gives legal information, not legal advice. Answers can be wrong or
out of date. Always check the official text of a regulation, and consult an
advocate for a real case.

*Paugera memberi informasi hukum, bukan nasihat hukum. Periksa teks resmi
peraturan, dan konsultasikan kasus nyata dengan advokat.*

## Credits and license

Paugera is released under the [MIT License](LICENSE).
Copyright (c) 2026 Achmad Norcholis.

- The six personas and the command list are adapted from
  [hukum-id-pro-skill](https://github.com/dimassrimerdeka-boop/hukum-id-pro-skill)
  by dimassrimerdeka-boop (MIT).
- Regulation data comes from [Pasal.id](https://pasal.id), accessed as a
  service and subject to Pasal.id's own terms.
- The name comes from the Javanese word *paugeran*: a rule held as a guide.

See [NOTICE.md](NOTICE.md) for full third-party notices, including the
browser libraries and fonts the app loads.
