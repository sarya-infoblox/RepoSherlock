# RepoSherlock GitHub Actions — Setup Guide

Four workflows that triage issues, review pull requests and sweep your backlog,
plus a reusable workflow that runs RepoSherlock itself on the runner so it can
answer questions from your own documentation.

**Minimum to get running:** one secret (`GEMINI_API_KEY`) and a copy of the
`maintainers.yml` template. Copilot and email are optional extras you can turn
on later.

---

## Prerequisites

- A GitHub repository
- Docker — used by the GitHub runners, nothing to install locally
- A Google Gemini API key — free, no card: https://aistudio.google.com
- *Optional:* GitHub Copilot access, for AI code review and issue assignment
- *Optional:* SMTP credentials, for email notifications

---

## Step 1 — Add secrets to your repository

**Your repo → Settings → Secrets and variables → Actions → New repository secret**

### Required

| Secret | Description | How to get it |
|--------|-------------|---------------|
| `GEMINI_API_KEY` | Google Gemini API key | https://aistudio.google.com → **Get API Key** → **Create API key** |

`GITHUB_TOKEN` is **not** in this list — Actions provides it automatically and
the workflows use it for all labelling and commenting.

### Optional

| Secret | Description | When you need it |
|--------|-------------|------------------|
| `COPILOT_PAT` | GitHub PAT with Issues (R/W) and Pull Requests (R/W) | Only for Copilot issue assignment and PR review. **If absent, those steps are skipped and the rest still runs.** |
| `MAIL_USERNAME` | SMTP username | Only when `email_enabled: true` |
| `MAIL_PASSWORD` | SMTP password (an app password for Gmail) | Only when `email_enabled: true` |

Creating a PAT: **Settings → Developer settings → Personal access tokens →
Tokens (classic) → Generate new token**, scope `repo`.

---

## Step 2 — Create the maintainers config

Copy [`maintainers.yml.template`](maintainers.yml.template) to
`.github/maintainers.yml` and edit it:

```yaml
test_mode: false          # true = treat every PR as external, for testing
copilot_enabled: true     # false if you have no Copilot access
email_enabled: false      # true to send email summaries
email_smtp_server: smtp.office365.com
email_smtp_port: 587
stale_days: 14            # days of inactivity before pinging maintainers

maintainers:
  - github: your-username
    email: your-email@example.com
    role: lead
```

The file is optional. Omit it and the workflows fall back to: Copilot on
(if a PAT exists), email off, 14-day stale threshold, and maintainers read
from repository collaborators with push access.

---

## Step 3 — Copy the workflow files

Copy the whole `.github/workflows/` folder into your repository:

```
.github/workflows/
├── issue-handler.yml         triage new issues
├── pr-handler.yml            label and review new PRs
├── backlog-sweep.yml         scheduled catch-up, weekdays 08:00 UTC
├── test-automation.yml       manual trigger to exercise every path
└── reposherlock-setup.yml    reusable: runs RepoSherlock on the runner
```

Workflows must live at `.github/workflows/` in the **repository root** — GitHub
does not look anywhere else.

---

## Step 4 — Copy RepoSherlock

Copy the `RepoSherlock/` folder to your repository root. The workflows expect it
at `./RepoSherlock/` and build from `RepoSherlock/docker-compose.ci.yml`.

Not needed if you only want issue and PR triage; it is required for anything
that answers questions from your documentation.

---

## Step 5 — Add your documentation

Put documents in `RepoSherlock/docs/`. Every `.pdf`, `.md`, `.txt` and `.log`
file there is uploaded and indexed when RepoSherlock starts in a workflow, so
question issues can be answered from them. `README.md` is skipped.

**This folder ships empty, and that matters.** With nothing indexed, every
question issue comes back `not_covered` and gets escalated to a maintainer —
the automation works, but it never answers anything. Add at least one document
before expecting answers. `RepoSherlock/demo/sample_wapi_doc.md` is a usable
example to try it with.

---

## Step 6 — Test it

**Without touching real issues:** Actions tab → **🧪 Test Automation** → *Run
workflow* → pick a scenario. It creates a labelled test issue or PR and you can
watch the other workflows react.

**For real:** open an issue titled *"How do I configure the API client?"* — the
issue handler labels it `question`, starts RepoSherlock, asks it the question,
and then routes on how well your documentation covered it:

| Coverage | What happens |
|----------|--------------|
| Fully covered | Answer posted, labelled `ai-answered`, closed as **completed** |
| Partially covered | Answer posted (it states what is missing), labelled `partial-answer` + `needs-review`, left **open**, maintainers @mentioned |
| Not covered | Escalation comment, labelled `needs-human`, left **open**, maintainers @mentioned |
| RepoSherlock unreachable | The old generic documentation-links reply, labelled `fallback-reply` | Then open one
titled *"Crash: ConnectionError in DNS lookup"* — it should be labelled `bug`
and, with Copilot enabled, assigned.

---

## What a pull request gets

With both enabled, a PR receives **two independent reviews**:

| Reviewer | Sees | Reports |
|----------|------|---------|
| Copilot | The repository | General code quality |
| RepoSherlock | The diff only | Every check in `RepoSherlock/app/config/pr_checklist.yml`, grouped by category, with a pass/fail/needs-full-repo verdict each |

They do not depend on each other. Disable Copilot and you still get the
checklist; if RepoSherlock cannot start, Copilot's review and all the existing
labelling and notification still happen.

Labels added: `sherlock-reviewed`, plus `sherlock-findings` when any check
fails.

---

## Troubleshooting

**Workflows do not appear in the Actions tab**
They are not at `.github/workflows/` in the repository root. A `.github` folder
inside a subdirectory is ignored.

**"Resource not accessible by integration"**
The job lacks a permission. Each workflow declares what it needs at the top
(`issues: write`, `pull-requests: write`). For a forked PR, `GITHUB_TOKEN` is
read-only by design — use `COPILOT_PAT`, or accept that labelling is skipped.

**Copilot steps are skipped**
By design when `copilot_enabled: false` **or** `COPILOT_PAT` is unset. The run
logs a notice saying which. Everything else still completes.

**No email arrives**
Check `email_enabled: true` *and* both `MAIL_USERNAME` and `MAIL_PASSWORD` are
set. Missing credentials downgrade email to off with a warning rather than
failing the run. For Gmail use an app password, not your account password.

**`RepoSherlock did not become healthy within 120s`**
The container failed to start. The run dumps the last 200 log lines on failure —
usually a missing or invalid `GEMINI_API_KEY`.

**Everything is triaged as `bug`**
Keyword scoring defaults to `bug` when nothing matches, and `bugKeywords`
includes generic words like *issue* and *problem*. Tune the keyword lists in
`issue-handler.yml`, or switch triage to RepoSherlock's classifier.

**A scheduled sweep never runs**
`schedule:` only fires on the repository's default branch, and GitHub disables
scheduled workflows in repositories with no activity for 60 days.
