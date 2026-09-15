# 🔍 RepoSherlock

**Independent AI-powered engineering review and investigation engine
for GitHub repositories.**

RepoSherlock reviews pull requests against a configurable checklist,
investigates issues with root-cause analysis, and optionally enhances
both with domain documentation — all with structured, evidence-based
output.

---

## Features

### PR Review Engine
Reviews pull requests using a combination of deterministic pattern
checks (instant, no AI needed) and AI-powered analysis. Every finding
includes file, line, evidence, severity, and a suggested fix.

The review checklist is a YAML config file (`app/config/pr_checklist.yml`) —
edit it and restart, no code changes needed.

Checks cover: Security, Bugs, Error Handling, Testing, Code Quality,
and PR Hygiene.

### Issue Investigator
Paste a GitHub issue URL or describe a problem manually. Returns
structured analysis: root cause, evidence strength, suggested fix,
and prevention steps.

### Knowledge Base (optional)
Upload engineering documentation. When enabled, PR reviews and issue
investigations are enhanced with domain-specific context via RAG.
Disabled by default — everything works without it.

### GitHub Integration
- Fetch issues and PRs directly from any GitHub repo (public or private)
- Publish review reports back to GitHub as comments
- User-controlled publishing with an editable preview
- Works with GitHub Actions for full automation

---

## Tech Stack

| Component | Technology | Cost |
|-----------|-----------|------|
| Backend | FastAPI (Python 3.11) | Free |
| LLM | Configurable — Gemini (default), Claude, OpenAI | Gemini free tier |
| Vector DB | Qdrant (optional, for Knowledge Base) | Free (local Docker) |
| Embeddings | all-MiniLM-L6-v2 (local) | Free |
| Frontend | HTML + Bootstrap + JavaScript | Free |
| Automation | GitHub Actions | Free |
| Deployment | Docker Compose | Free |

## Installation

### For GitHub Actions only (recommended)

Copy the `.github/` folder into your repo and add one secret.
See [.github/SETUP.md](.github/SETUP.md).

### For local use

```bash
cp .env.example .env
# Add your GEMINI_API_KEY
docker compose up --build
# Open http://localhost:8000
```

## Quick Start

```bash
cp .env.example .env
# Edit .env — add your GEMINI_API_KEY
docker compose up --build
# Open http://localhost:8000
```

## GitHub Actions

The workflows in `.github/workflows/` run this automatically on your repo:
issues get triaged, labelled and answered from your documentation; pull
requests get a checklist review posted as a comment.

Add one secret (`GEMINI_API_KEY`), copy `.github/maintainers.yml.template` to
`.github/maintainers.yml`, and open an issue. Everything else is optional and
degrades to a skipped step.

Full instructions: **[.github/SETUP.md](.github/SETUP.md)**

| Workflow | Trigger | What it does |
|----------|---------|--------------|
| `reposherlock.yml` | issue opened, PR opened/updated | Triage, label, answer, review, notify |
| `reposherlock-backlog.yml` | weekdays 08:00 UTC, or manual | Marks inactive issues and PRs stale |
| `reposherlock-setup.yml` | called by other workflows | Builds and starts the service on the runner |

## Configuration

| Variable | Description | Required |
|----------|------------|----------|
| LLM_PROVIDER | gemini, anthropic, or openai | Yes (default: gemini) |
| GEMINI_API_KEY | Google Gemini API key | Yes (when using Gemini) |
| GITHUB_TOKEN | GitHub PAT with repo scope | Optional (needed for publishing) |
| KNOWLEDGE_ENABLED | on/off — enable domain documentation | Optional (default: off) |
| REPOSHERLOCK_TLS | auto/off — corporate TLS proxy support | Optional (default: auto) |

## PR Checklist

The review checklist lives in `app/config/pr_checklist.yml`.
Add, remove, or edit checks and restart — no code changes needed.

## LLM Provider

RepoSherlock uses a configurable LLM through a provider abstraction.
Change `LLM_PROVIDER` in `.env` to switch. Currently supported:
Gemini (default). Claude and OpenAI are architecturally supported
with stubs ready for implementation.

## Does RepoSherlock require GitHub Copilot?

No. RepoSherlock performs its own PR review and issue analysis.
Copilot and Claude can be used alongside it but are not required.

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | /investigate/issue | Investigate an issue (manual input) |
| POST | /analyse/pr | Review a PR (manual input) |
| POST | /github/investigate | Investigate from GitHub URL |
| POST | /github/post-back | Publish report to GitHub |
| POST | /github/review-pr | Formatted PR review for GitHub comment |
| POST | /github/answer-question | RAG answer for GitHub issue |
| POST | /github/triage | AI-based issue classification |
| POST | /docs/upload | Upload documentation |
| GET | /docs/status | Check indexed documents |
| DELETE | /docs/document | Remove a document |
| GET/POST | /settings/knowledge | Read or toggle the knowledge base |
| POST | /cache/clear | Drop cached model responses |
| GET | /health | Health check |
| GET | /diagnostics | System layer diagnostics |

## Repository layout

```text
.
├── .github/            workflows, composite action, setup guide
├── app/                FastAPI routers and services
│   ├── config/         pr_checklist.yml — the review checklist
│   ├── llm/            provider abstraction (Gemini, Anthropic, OpenAI)
│   ├── routers/        HTTP endpoints
│   └── services/       review, retrieval, deterministic checks
├── frontend/           templates and static assets
├── certs/              optional corporate CA bundle
├── data/               uploads and vector store (runtime, gitignored)
├── demo/               sample issue, PR and document
├── docs/               your documentation, indexed for the Knowledge Base
├── docker-compose.yml      local development
└── docker-compose.ci.yml   CI runners
```

## License

MIT
