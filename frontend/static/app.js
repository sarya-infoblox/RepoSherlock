const API = "";  // same origin

// ═══════════════════════════════════════════════════════
// Investigate — issues and PRs share one path
//
// /github/investigate dispatches on the URL alone, so the old split tabs
// were a UI fiction over a single endpoint: pasting a PR link into the Issue
// tab silently rendered a code review, and the publish button would then post
// it to the wrong thread. Type is now detected once and drives everything.
// ═══════════════════════════════════════════════════════

let lastReport = "";      // markdown of the last result
let lastURL = "";         // GitHub URL it came from, "" for manual input
let lastKind = "issue";   // "issue" | "pr" — what the result actually is

// Mirrors the server-side parse in github_service.parse_github_url.
// The host is part of the match: without it, gitlab.com/a/b/issues/1 badges as
// a GitHub issue and the server then rejects it with a 400.
function detectKind(url) {
    const clean = url.split("#")[0].split("?")[0];
    if (!/(^|\/\/)(www\.)?github\.com\//.test(clean)) return null;
    if (/\/(issues|issue)\/\d+/.test(clean)) return "issue";
    if (/\/(pull|pulls)\/\d+/.test(clean)) return "pr";
    return null;
}

function setInvMode(mode) {
    document.getElementById("inv-url-mode").style.display = mode === "url" ? "block" : "none";
    document.getElementById("inv-manual-mode").style.display = mode === "manual" ? "block" : "none";
}

function setInvKind(kind) {
    const isPR = kind === "pr";
    document.getElementById("inv-issue-fields").style.display = isPR ? "none" : "block";
    document.getElementById("inv-pr-fields").style.display = isPR ? "block" : "none";
    document.getElementById("inv-title-label").textContent = isPR ? "PR Title" : "Issue Title";
}

// Live feedback as the URL is typed, so the type is visible before submitting.
function updateDetection() {
    const url = document.getElementById("inv-url").value.trim();
    const el = document.getElementById("inv-detect");

    if (!url) {
        el.className = "mb-3 small text-muted";
        el.textContent = "Paste an issue or pull request URL — the type is detected automatically.";
        return;
    }

    const kind = detectKind(url);
    const repo = (url.match(/github\.com\/([^/]+\/[^/]+)/) || [])[1];

    if (kind === "issue") {
        el.className = "mb-3 small";
        el.innerHTML = '<span class="badge bg-warning text-dark">ISSUE</span>' +
                       `<span class="text-muted ms-2">${escapeHTML(repo || "")}</span>`;
    } else if (kind === "pr") {
        el.className = "mb-3 small";
        el.innerHTML = '<span class="badge bg-info text-dark">PULL REQUEST</span>' +
                       `<span class="text-muted ms-2">${escapeHTML(repo || "")}</span>`;
    } else {
        el.className = "mb-3 small text-warning";
        el.textContent = "Not a specific issue or PR URL — needs /issues/42 or /pull/7.";
    }
}

async function runInvestigation() {
    const isURL = document.getElementById("inv-mode-url").checked;
    document.getElementById("inv-postback").style.display = "none";

    if (isURL) {
        await investigateFromURL();
    } else {
        await investigateManual();
    }
}

async function investigateFromURL() {
    const url = document.getElementById("inv-url").value.trim();
    if (!url) { alert("Please enter a GitHub issue or PR URL"); return; }

    const kind = detectKind(url);
    if (!kind) {
        showError("inv", "That does not look like a specific issue or PR URL. " +
                         "It needs to end in /issues/42 or /pull/7.");
        return;
    }

    document.getElementById("inv-loading-text").textContent =
        kind === "pr" ? "Reviewing code changes..." : "Sherlock is investigating...";
    showLoading("inv");
    clearResult("inv");

    try {
        const response = await fetch(`${API}/github/investigate`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url: url })
        });
        const data = await response.json();
        if (!response.ok) { showError("inv", data.detail); return; }

        // Trust the server's classification over the client-side guess.
        lastKind = data.type === "pr" ? "pr" : "issue";
        lastURL = url;
        lastReport = lastKind === "pr"
            ? (data.review && data.review.review)
            : (data.investigation && data.investigation.report);

        if (!lastReport) {
            showError("inv", "The server returned no report for this " + lastKind + ".");
            return;
        }

        showResult("inv", lastReport);
        showPublish(lastKind);
    } catch (e) {
        showError("inv", e.message);
    }
}

async function investigateManual() {
    const kind = document.getElementById("inv-kind-pr").checked ? "pr" : "issue";
    const title = document.getElementById("inv-title").value.trim();
    const desc = document.getElementById("inv-desc").value.trim();

    if (!title || !desc) { alert("Title and description are required"); return; }

    document.getElementById("inv-loading-text").textContent =
        kind === "pr" ? "Reviewing code changes..." : "Sherlock is investigating...";
    showLoading("inv");
    clearResult("inv");

    const endpoint = kind === "pr" ? "/analyse/pr" : "/investigate/issue";
    const payload = kind === "pr"
        ? {
              title,
              description: desc,
              diff: document.getElementById("inv-diff").value.trim(),
              files_changed: document.getElementById("inv-files").value.trim()
          }
        : {
              title,
              description: desc,
              logs: document.getElementById("inv-logs").value.trim()
          };

    try {
        const response = await fetch(`${API}${endpoint}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        });
        const data = await response.json();
        if (!response.ok) { showError("inv", data.detail); return; }

        lastKind = kind;
        lastURL = "";   // manual input has no thread to publish to
        lastReport = kind === "pr" ? data.review : data.report;
        showResult("inv", lastReport);
        showPublish(kind);
    } catch (e) {
        showError("inv", e.message);
    }
}

// Publishing needs a GitHub URL, so it stays hidden for manual input.
function showPublish(kind) {
    if (!lastURL) return;
    document.getElementById("inv-postback-label").textContent =
        kind === "pr" ? "Publish Review to GitHub PR" : "Publish Report to GitHub Issue";
    document.getElementById("inv-postback").style.display = "block";
}

async function publishToGitHub() {
    if (!lastURL || !lastReport) {
        alert("Nothing to publish. Investigate via a GitHub URL first.");
        return;
    }

    const target = lastKind === "pr" ? "pull request" : "issue";
    if (!confirm(`Post this ${lastKind === "pr" ? "review" : "report"} to the GitHub ${target}?\n\n${lastURL}`)) return;

    try {
        const response = await fetch(`${API}/github/post-back`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url: lastURL, report: lastReport })
        });
        const data = await response.json();

        if (response.ok) {
            alert("Posted to GitHub:\n" + (data.comment_url || "(no URL returned)"));
        } else {
            alert("Failed: " + data.detail);
        }
    } catch (e) {
        alert("Error: " + e.message);
    }
}


// ═══════════════════════════════════════════════════════
// Doc Assistant
// ═══════════════════════════════════════════════════════

async function uploadDoc() {
    const fileInput = document.getElementById("doc-file");
    const resultDiv = document.getElementById("upload-result");

    if (!fileInput.files.length) { alert("Please select a file"); return; }

    const formData = new FormData();
    formData.append("file", fileInput.files[0]);

    resultDiv.innerHTML = '<div class="text-warning small">Uploading &amp; indexing...</div>';

    try {
        const response = await fetch(`${API}/docs/upload`, {
            method: "POST",
            body: formData
        });
        const data = await response.json();

        if (response.ok) {
            resultDiv.innerHTML = `
                <div class="alert alert-dark small mt-2 mb-0">
                    <strong>Indexed:</strong> ${escapeHTML(data.filename)}<br>
                    <strong>Chunks:</strong> ${data.chunks_created} &nbsp;|&nbsp;
                    <strong>Words:</strong> ${data.total_words}
                </div>`;
            fileInput.value = "";
            loadDocStatus();
        } else {
            resultDiv.innerHTML = `<div class="text-danger small">${escapeHTML(data.detail)}</div>`;
        }
    } catch (e) {
        resultDiv.innerHTML = `<div class="text-danger small">${escapeHTML(e.message)}</div>`;
    }
}

async function askDocs() {
    const question = document.getElementById("doc-question").value.trim();
    if (!question) { alert("Please enter a question"); return; }

    showLoading("docs");
    clearResult("docs");

    try {
        const response = await fetch(`${API}/docs/ask`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ question })
        });
        const data = await response.json();

        if (!response.ok) { showError("docs", data.detail); return; }

        // Coverage badge — makes the three outcomes visible at a glance rather
        // than only implied by the prose.
        const badges = {
            answered:         ['bg-success',   'Fully covered'],
            partial_match:    ['bg-warning text-dark', 'Partially covered'],
            no_relevant_docs: ['bg-secondary', 'Not covered'],
            no_docs:          ['bg-secondary', 'No documents uploaded']
        };
        let html = "";
        const badge = badges[data.status];
        if (badge) {
            html += `<div class="mb-3"><span class="badge ${badge[0]}">${badge[1]}</span></div>`;
        }

        // Show answer
        html += renderMarkdown(data.answer || "No answer generated");

        // Show sources
        if (data.sources && data.sources.length > 0) {
            html += '<div class="mt-3"><strong class="text-muted">Sources used:</strong><br>';
            data.sources.forEach(s => {
                html += `<span class="source-chip">${escapeHTML(s.source)} <span class="score">${s.score}</span></span>`;
            });
            html += '</div>';
        }

        document.getElementById("docs-result").innerHTML = html;
        hideLoading("docs");

    } catch (e) {
        showError("docs", e.message);
    }
}

async function loadDocStatus() {
    try {
        const response = await fetch(`${API}/docs/status`);
        const data = await response.json();

        // A dead vector DB must not read as "no documents" — that looks like
        // an empty index rather than an outage.
        if (data.vector_db && data.vector_db.reachable === false) {
            document.getElementById("doc-status").innerHTML =
                '<p class="text-danger small mb-0">' +
                '<i class="bi bi-exclamation-octagon"></i> Vector database unreachable — ' +
                'nothing can be searched.</p>' +
                `<p class="text-muted small mt-1 mb-0">${escapeHTML(data.vector_db.error || "")}</p>`;
            return;
        }

        const indexed = data.indexed_documents || [];
        const notIndexed = data.not_indexed || [];
        let html = "";

        // Only documents with vectors behind them are listed as searchable.
        if (indexed.length > 0) {
            html += '<ul class="list-unstyled mb-0">';
            indexed.forEach(d => {
                html += '<li class="small">' +
                        '<i class="bi bi-file-earmark-check text-success"></i> ' +
                        `${escapeHTML(d.source)} ` +
                        `<span class="text-muted">(${d.chunks} chunk${d.chunks === 1 ? "" : "s"})</span>` +
                        '</li>';
            });
            html += '</ul>';
            html += `<p class="small text-muted mt-2 mb-0">Total chunks: ${data.vector_db?.total_chunks || 0}</p>`;
        } else {
            html = '<p class="text-muted small mb-0">Nothing indexed yet — upload a document to make it searchable</p>';
        }

        // Files present but unsearchable, called out rather than listed above.
        if (notIndexed.length > 0) {
            html += '<hr class="my-2">';
            html += '<p class="small text-warning mb-1">' +
                    '<i class="bi bi-exclamation-triangle"></i> On disk but not indexed ' +
                    '(re-upload to search):</p>';
            html += '<ul class="list-unstyled mb-0">';
            notIndexed.forEach(f => {
                html += `<li class="small text-muted"><i class="bi bi-file-earmark-x"></i> ${escapeHTML(f)}</li>`;
            });
            html += '</ul>';
        }

        document.getElementById("doc-status").innerHTML = html;
    } catch (e) {
        document.getElementById("doc-status").innerHTML = `<p class="text-danger small mb-0">${escapeHTML(e.message)}</p>`;
    }
}


// ═══════════════════════════════════════════════════════
// Settings
// ═══════════════════════════════════════════════════════

async function updateAutoPost() {
    const checked = document.getElementById("auto-post-toggle").checked;

    try {
        await fetch(`${API}/github/settings`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ auto_post: checked })
        });
    } catch (e) {
        console.error("Settings update failed:", e);
    }
}

// Reflect the server's actual state on load, rather than showing the
// switch's default-off position regardless of what the backend holds.
async function loadSettings() {
    const statusDiv = document.getElementById("token-status");
    try {
        const response = await fetch(`${API}/github/settings`);
        const data = await response.json();

        document.getElementById("auto-post-toggle").checked = Boolean(data.auto_post);

        if (data.github_token_configured) {
            statusDiv.innerHTML =
                '<span class="badge bg-success">Token configured</span>' +
                '<span class="text-muted small ms-2">Publishing to GitHub is available</span>';
        } else {
            statusDiv.innerHTML =
                '<span class="badge bg-secondary">No token</span>' +
                '<span class="text-muted small ms-2">Add GITHUB_TOKEN to .env to enable publishing</span>';
        }
    } catch (e) {
        statusDiv.innerHTML = `<span class="text-danger small">${escapeHTML(e.message)}</span>`;
    }
}

async function checkHealth() {
    const div = document.getElementById("system-status");
    try {
        const health = await fetch(`${API}/health`);
        const docs = await fetch(`${API}/docs/status`);
        const hData = await health.json();
        const dData = await docs.json();

        div.innerHTML = `
            <div class="alert alert-dark small">
                <strong>API:</strong> <span class="text-success">${escapeHTML(hData.status || "unknown")}</span><br>
                <strong>Vector DB:</strong> ${dData.vector_db?.total_chunks || 0} chunks indexed<br>
                <strong>Indexed docs:</strong> ${dData.indexed_documents?.length || 0} searchable / ${dData.files_on_disk?.length || 0} on disk
            </div>`;
    } catch (e) {
        div.innerHTML = `<div class="alert alert-danger small">System error: ${escapeHTML(e.message)}</div>`;
    }
}


// ═══════════════════════════════════════════════════════
// Shared helpers
// ═══════════════════════════════════════════════════════

function escapeHTML(value) {
    const div = document.createElement("div");
    div.textContent = value === undefined || value === null ? "" : String(value);
    return div.innerHTML;
}

// Reports quote GitHub issue bodies and code diffs written by third parties.
// marked emits raw HTML by default, so a crafted issue body could inject
// script into this page. Strip tags before rendering the markdown.
function renderMarkdown(markdown) {
    return marked.parse(escapeHTML(markdown));
}

function showLoading(section) {
    document.getElementById(`${section}-loading`).style.display = "block";
}
function hideLoading(section) {
    document.getElementById(`${section}-loading`).style.display = "none";
}
function clearResult(section) {
    document.getElementById(`${section}-result`).innerHTML = "";
}

function showResult(section, markdown) {
    hideLoading(section);
    document.getElementById(`${section}-result`).innerHTML = renderMarkdown(markdown);
}

function showError(section, message) {
    hideLoading(section);
    document.getElementById(`${section}-result`).innerHTML = `
        <div class="alert alert-danger">
            <i class="bi bi-exclamation-triangle"></i> <strong>Error:</strong> ${escapeHTML(message)}
        </div>`;
}

document.addEventListener("DOMContentLoaded", () => {
    loadSettings();
    loadDocStatus();
});
