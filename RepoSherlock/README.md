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

## Quick Start

```bash
cp .env.example .env
# Edit .env — add your GEMINI_API_KEY
docker compose up --build
# Open http://localhost:8000
```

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

## License

MIT
