# 🔍 RepoSherlock

**AI-Powered Investigation for GitHub Repos, Issues & PRs**

RepoSherlock is an AI engineering assistant that investigates GitHub issues, reviews pull requests, and answers questions about your documentation — powered by Google Gemini and RAG (Retrieval-Augmented Generation).

---

## Features

### 🔍 Investigate (issues and PRs in one tab)
Paste any GitHub issue or PR URL — the type is detected from the URL and the
right analysis runs automatically. For manual input, an Issue / Pull Request
toggle picks the form. The publish button is labelled for whichever type came
back, so a review can never be posted to an issue thread by mistake.

### 🐛 Issue Investigator
Paste a GitHub issue URL or describe a problem manually. RepoSherlock analyses
logs, stacktraces and context and returns structured JSON: root cause,
evidence, suggested fix steps and prevention measures.

Reports **evidence strength**, not a confidence percentage — a figure like
"85%" reads as a calibrated probability when it is really a guess about how
well the supplied data supports the conclusion.

| Strength | Meaning |
|----------|---------|
| `strong` | Logs, stacktrace and description all point to the same cause |
| `moderate` | Description plus partial supporting data; logs incomplete |
| `weak` | Inference only — no direct evidence in what was provided |

With no logs supplied the strength cannot be `strong`.

### 📝 PR Analyser
Paste a GitHub PR URL or provide a diff manually. Every check in
[`app/config/pr_checklist.yml`](app/config/pr_checklist.yml) is evaluated and
returned as structured JSON — grouped by category, with severity, status,
evidence and a one-line message per check.

**The checklist is config, not code.** Add, remove or reword a check in that
file and `docker compose restart app`; nothing in Python changes. The file is
bind-mounted into the container for exactly this reason. Invalid config is
rejected at load with a specific error (unknown severity, duplicate id, missing
description, empty category).

Checks marked `needs_full_repo: true` cannot be settled from a diff alone
(unused imports, cross-file duplication, resource leaks, missing returns, test
existence). These are listed in the prompt as known limitations and come back
with status `needs_full_repo` rather than a guess.

Statuses: `pass` · `fail` · `warning` · `needs_full_repo` · `not_applicable` ·
`not_reported` (the model skipped it — surfaced rather than assumed to pass).

### 📚 Doc Assistant (RAG)
Upload your documentation (PDF, Markdown, text files). Ask questions in natural language. RepoSherlock finds the most relevant sections and answers grounded in your actual docs — no hallucination.

Documents are chunked at 150 words on paragraph boundaries (`chunk_text` in
`document_service.py`). Larger chunks average away the detail: at 500 words a
whole reference page became one embedding, and questions the document
genuinely answered scored below the relevance floor. Chunk size is a
retrieval-quality knob, not a constant — measure before changing it, because
smaller is not uniformly better (broad questions can match a wide passage
better than a narrow one).

**Re-chunking requires re-uploading.** Existing vectors keep whatever size
they were built with; the upload response reports the change, e.g.
`Re-indexed with updated chunking (was: 22 chunks, now: 82 chunks)`.

Answers report coverage and evidence strength, and cite **only** the documents
Qdrant actually retrieved — the model is never asked for a source list, because
a model-authored citation can name a document that was never retrieved and
there is no way to tell that apart from a real one.

| Evidence strength | Basis |
|-------------------|-------|
| `strong` | 3+ passages retrieved, top similarity >= 0.30 |
| `moderate` | 1-2 passages, or lower similarity above the floor |
| `weak` | Passages only tangentially related |

Retrieval counts and scores are passed into the prompt, since the model cannot
see similarity scores and would otherwise be guessing at a rule defined in
terms of them.

Coverage distinguishes three outcomes instead of a binary found/not-found, and
the UI badges which one applied:

| Badge | Meaning |
|-------|---------|
| Fully covered | The docs answer the question |
| Partially covered | The docs cover the subject but not this question — the reply states what *is* covered and what is missing |
| Not covered | Nothing retrieved clears `RAG_RELEVANCE_FLOOR` (default `0.15`), so Gemini is not called at all |

### 🔗 GitHub Integration
- Fetch issues and PRs directly from any GitHub repo
- Publish investigation reports back to GitHub as comments
- User-controlled: manual publish button (no auto-posting without consent)

---

## Tech Stack

| Component | Technology |
|-----------|-----------|
| Backend | FastAPI (Python 3.11) |
| LLM | Google Gemini 3.5 Flash (configurable via `GEMINI_MODEL`) |
| Vector DB | Qdrant |
| Embeddings | Sentence Transformers (all-MiniLM-L6-v2, 384-dim) |
| Frontend | HTML, Bootstrap 5, JavaScript |
| Containerisation | Docker Compose |

---

## Architecture

```text
GitHub Issue/PR URL
        │
        ▼
┌───────────────────┐      ┌──────────────┐
│  FastAPI Backend  │─────▶│  Gemini API  │
│                   │      └──────────────┘
│  /investigate     │
│  /analyse         │      ┌──────────────┐
│  /docs            │─────▶│    Qdrant    │
│  /github          │      │  Vector DB   │
└───────────────────┘      └──────────────┘
        │
        ▼
 Investigation Report
        │
        ▼
 Published to GitHub (user-controlled)
```

---

## Quick Start

```bash
# Clone
git clone https://github.com/YOUR_USERNAME/RepoSherlock.git
cd RepoSherlock

# Set environment variables
cp .env.example .env
# Edit .env with your GEMINI_API_KEY (and GITHUB_TOKEN if you want to publish)

# Run with Docker (recommended)
docker compose up --build

# Open
http://localhost:8000
```

The Swagger UI for every endpoint is at http://localhost:8000/docs.

---

## Setup for New Users

1. **Get a Gemini API key** (free, no credit card)
   - Go to https://aistudio.google.com
   - Click "Get API Key" → "Create API key"

2. **Get a GitHub token** — optional
   - Only needed to *publish* reports back to GitHub. Fetching public issues
     and PRs works without one (rate limited to 60 requests/hour).
   - Go to https://github.com/settings/tokens
   - Generate new token (classic)
   - Select scope: `repo`, `read:user`

3. **Run**

```bash
cp .env.example .env
# Paste your keys in .env
docker compose up --build
# Open http://localhost:8000
```

Everything the project depends on has a free tier: the Gemini API key, the
GitHub token, Qdrant and Docker. Embeddings run locally on CPU, so there is no
per-query cost beyond the Gemini calls.

### Behind a TLS-inspecting proxy

Docker needs nothing extra — containers were verified to reach PyPI,
HuggingFace, GitHub and the Gemini API with the stock system roots.

Running **locally without Docker** on a corporate network is where this bites:
the host may re-sign outbound HTTPS with an internal root CA that certifi does
not trust, and calls then fail with `CERTIFICATE_VERIFY_FAILED` (on gRPC they
hang indefinitely instead). If that happens, generate a CA bundle — see
[certs/README.md](certs/README.md). `app/tls.py` picks it up automatically and
no-ops when it is absent.

### Running without Docker

```bash
python3.11 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
docker run -p 6333:6333 qdrant/qdrant      # Qdrant must be reachable
uvicorn app.main:app --reload
```

---

## Environment Variables

| Variable | Description | Required | Default |
|----------|-------------|----------|---------|
| `GEMINI_API_KEY` | Google Gemini API key ([aistudio.google.com](https://aistudio.google.com)) | Yes | — |
| `GITHUB_TOKEN` | GitHub Personal Access Token, `repo` scope | No — reads work unauthenticated at 60 req/hr; **required to publish comments** | — |
| `GEMINI_MODEL` | Gemini model id | No | `gemini-3.5-flash` |
| `GEMINI_TIMEOUT` | Seconds before a Gemini call is abandoned | No | `120` |
| `GITHUB_TIMEOUT` | Seconds before a GitHub call is abandoned | No | `30` |
| `GITHUB_MAX_DIFF_CHARS` | Diff truncation limit sent to the model | No | `60000` |
| `QDRANT_HOST` | Qdrant hostname (`qdrant` under Compose) | No | `localhost` |
| `QDRANT_PORT` | Qdrant port | No | `6333` |
| `RAG_RELEVANCE_FLOOR` | Cosine score below which a retrieved chunk counts as unrelated | No | `0.15` |
| `GEMINI_CACHE` | Cache identical prompts in memory (`0` disables) | No | `1` |
| `GEMINI_CACHE_SIZE` | Cached responses kept before the oldest is dropped | No | `128` |

---

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/investigate/issue` | Investigate an issue (manual input) |
| POST | `/analyse/pr` | Analyse a PR (manual input) |
| POST | `/github/investigate` | Investigate an issue or PR from a GitHub URL |
| POST | `/github/post-back` | Publish report to GitHub (requires `GITHUB_TOKEN`) |
| POST | `/github/triage` | Classify an issue as question / bug / enhancement |
| POST | `/github/answer-question` | Answer a question issue from the docs; returns a GitHub-ready comment plus coverage |
| POST | `/github/review-pr` | Fetch a PR and return its checklist review as a GitHub-ready comment |
| POST | `/docs/upload` | Upload documentation (PDF, MD, TXT, LOG) |
| DELETE | `/docs/document` | Remove a document: its chunks and its file |
| POST | `/docs/ask` | Ask questions (RAG) |
| GET | `/docs/status` | Indexed documents, unindexed files, vector DB health |
| GET/POST | `/github/settings` | Read/toggle auto-publish; reports token state |
| GET | `/health` | Health check, and whether `GITHUB_TOKEN` is configured |

---

## Performance

RepoSherlock's own work is negligible: embedding a question takes ~9 ms and
searching 149 chunks in Qdrant ~8 ms. Effectively all of the wait is the Gemini
API call.

That call's latency is highly variable on the free tier. The same one-token
prompt, measured minutes apart with raw HTTP and none of this code involved:

```
1.16s   ...   28.43s   ...   1.21s   ...   30.36s
```

So a slow response is usually the API, not the app — and you no longer have to
take that on trust:

- **Every response carries a `Server-Timing` header** splitting total, model and
  app time. The UI prints it under each result: `Completed in 3.4s · model 3.1s,
  app <0.1s`. Measured across endpoints, the app's own share is 2-37 ms.
- **`GET /diagnostics`** probes each layer — embedding, vector search, and a
  one-token model round trip — and says which is at fault. A one-token reply has
  no generation cost, so whatever it takes is pure round-trip latency.

```
$ curl -s localhost:8000/diagnostics | jq '{embed_ms, vector_search_ms, model_roundtrip_ms, verdict}'
{
  "embed_ms": 72.9,
  "vector_search_ms": 37.0,
  "model_roundtrip_ms": 1838.9,
  "verdict": "all layers healthy (model round trip 1839 ms)."
}
```

Ruled out by measurement, so they need not be re-investigated: the
TLS-inspecting proxy (host 1.4 s, container 1.4 s to the same endpoint), SDK
overhead or hidden retries (SDK 3.78 s vs raw REST 3.87 s on an identical
prompt), thinking tokens (`thoughtsTokenCount` absent), local CPU (embedding 93
chunks takes 1.9 s), Qdrant (8 ms), chunking (under 10 ms), and rate limiting
(12 rapid calls, all ~1.3 s, no 429s).

What helps:

- **Identical prompts are cached in memory** (`GEMINI_CACHE`, default on), so a
  repeated question returns in ~0.04 s instead of waiting again. Clear it from
  the Settings tab or `POST /cache/clear`.
- **Model choice matters and changes.** `gemini-3.5-flash-lite` is the default;
  when it is congested, `gemini-flash-lite-latest` or `gemini-3.6-flash` may be
  faster. Switch with `GEMINI_MODEL` — no rebuild needed for a local run.
- **Passing checks carry no model-written message**, which trims about a third
  off the review output.

What does *not* help: splitting the checklist into parallel per-category calls.
Measured slower (62s vs 27s in the same window) because the concurrent requests
are throttled.

## Notes

- **Local Python on Intel macOS** requires the pinned ML stack in `requirements.txt`
  (`torch==2.2.2`, `numpy<2`, `transformers<5`). PyTorch ships no macOS x86_64
  wheels past 2.2.2, so newer `sentence-transformers` cannot import there. The
  Docker image is Linux and installs a CPU-only torch build.
- **Auto-publish is off by default and resets to off on restart.** With it on,
  investigating a GitHub URL posts the report straight to that issue or PR —
  including a repository you do not own, since the target comes from the URL you
  paste. The manual Publish button is always available regardless of the toggle.
  Auto-publish failures never fail the investigation; they come back as
  `auto_post_warning` in the response.
- Uploaded files live in `data/uploads/`; their vectors live in Qdrant. A file on
  disk with no vectors is not searchable, and `/docs/status` reports that
  explicitly under `not_indexed`.

---

## License

MIT
