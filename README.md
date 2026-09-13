# RepoSherlock

**AI-powered investigation for GitHub repos, issues and PRs — plus the GitHub
Actions to run it automatically.**

This repository contains two things:

| | |
|---|---|
| [`RepoSherlock/`](RepoSherlock/) | The service: FastAPI + a configurable LLM + optional Qdrant, with a web UI. Investigates issues, reviews pull requests against a configurable checklist, and optionally enhances both with domain documentation. See its [README](RepoSherlock/README.md). |
| [`.github/workflows/`](.github/workflows/) | Automation that triages issues, labels and reviews PRs, and sweeps the backlog on a schedule. |

---

## Use with GitHub Actions

Full instructions: **[.github/SETUP.md](.github/SETUP.md)**

The short version — fork, then:

1. Add one secret: `GEMINI_API_KEY` ([get one free](https://aistudio.google.com))
2. Copy [`.github/maintainers.yml.template`](.github/maintainers.yml.template) to `.github/maintainers.yml` and put your username in it
3. Open an issue and watch it get triaged

Copilot and email notifications are optional. Leave them off and every workflow
still completes — the steps that need them are skipped with a notice rather than
failing.

### The workflows

| Workflow | Trigger | What it does |
|----------|---------|--------------|
| `issue-handler.yml` | issue opened | Triages as bug / enhancement / question, labels, replies to questions, assigns Copilot to code issues |
| `pr-handler.yml` | PR opened or updated | Detects external contributors, labels, requests Copilot review, posts a RepoSherlock checklist review, notifies maintainers |
| `backlog-sweep.yml` | weekdays 08:00 UTC | Triages anything missed, pings stale items, emails a summary |
| `test-automation.yml` | manual | Creates test issues and PRs so you can exercise every path on your own repo |
| `reposherlock-setup.yml` | called by others | Builds and starts RepoSherlock on the runner and indexes `RepoSherlock/docs/` |

---

## Run the service locally

```bash
cd RepoSherlock
cp .env.example .env        # add your GEMINI_API_KEY
docker compose up --build
```

Then open http://localhost:8000 — the UI has two tabs (Investigate and
Settings) and the API is documented at `/docs`.

---

## Repository layout

```text
.
├── .github/
│   ├── workflows/          the five workflows
│   ├── maintainers.yml.template
│   └── SETUP.md            installation guide
├── RepoSherlock/           the service
│   ├── app/                FastAPI routers and services
│   ├── frontend/           UI
│   ├── docs/               domain documentation for the optional Knowledge Base
│   ├── demo/               sample issue, PR and doc for demos
│   ├── docker-compose.yml      local development
│   └── docker-compose.ci.yml   CI runners
└── docs/                   documentation about this repo
```

## License

MIT
