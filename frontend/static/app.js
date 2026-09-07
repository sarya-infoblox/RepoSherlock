const API = "";  // same origin

// ═══════════════════════════════════════════════════════
// Issue Investigator
// ═══════════════════════════════════════════════════════

let lastIssueReport = "";
let lastIssueURL = "";

function toggleIssueMode(mode) {
    document.getElementById("issue-url-mode").style.display = mode === "url" ? "block" : "none";
    document.getElementById("issue-manual-mode").style.display = mode === "manual" ? "block" : "none";
}

async function investigateIssue() {
    const isURL = document.getElementById("issue-mode-url").checked;

    showLoading("issue");
    clearResult("issue");

    try {
        let data;

        if (isURL) {
            const url = document.getElementById("issue-url").value.trim();
            if (!url) { alert("Please enter a GitHub issue URL"); hideLoading("issue"); return; }

            lastIssueURL = url;
            const response = await fetch(`${API}/github/investigate`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ url: url })
            });
            data = await response.json();

            if (!response.ok) { showError("issue", data.detail); return; }

            const report = data.investigation?.report || data.review?.review || "No report generated";
            lastIssueReport = report;
            showResult("issue", report);
            document.getElementById("issue-postback").style.display = "block";

        } else {
            const title = document.getElementById("issue-title").value.trim();
            const desc = document.getElementById("issue-desc").value.trim();
            const logs = document.getElementById("issue-logs").value.trim();

            if (!title || !desc) { alert("Title and description are required"); hideLoading("issue"); return; }

            const response = await fetch(`${API}/investigate/issue`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ title, description: desc, logs })
            });
            data = await response.json();

            if (!response.ok) { showError("issue", data.detail); return; }

            lastIssueReport = data.report;
            showResult("issue", data.report);
        }
    } catch (e) {
        showError("issue", e.message);
    }
}

async function postBackIssue() {
    if (!lastIssueURL || !lastIssueReport) {
        alert("No URL or report available. Investigate via GitHub URL first.");
        return;
    }
    if (!confirm("Post this investigation report to the GitHub issue?")) return;

    try {
        const response = await fetch(`${API}/github/post-back`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url: lastIssueURL, report: lastIssueReport })
        });
        const data = await response.json();

        if (response.ok) {
            alert("Report posted to GitHub successfully!");
        } else {
            alert("Failed: " + data.detail);
        }
    } catch (e) {
        alert("Error: " + e.message);
    }
}


// ═══════════════════════════════════════════════════════
// PR Analyser
// ═══════════════════════════════════════════════════════

let lastPRReview = "";
let lastPRURL = "";

function togglePRMode(mode) {
    document.getElementById("pr-url-mode").style.display = mode === "url" ? "block" : "none";
    document.getElementById("pr-manual-mode").style.display = mode === "manual" ? "block" : "none";
}

async function analysePR() {
    const isURL = document.getElementById("pr-mode-url").checked;

    showLoading("pr");
    clearResult("pr");

    try {
        let data;

        if (isURL) {
            const url = document.getElementById("pr-url").value.trim();
            if (!url) { alert("Please enter a GitHub PR URL"); hideLoading("pr"); return; }

            lastPRURL = url;
            const response = await fetch(`${API}/github/investigate`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ url: url })
            });
            data = await response.json();

            if (!response.ok) { showError("pr", data.detail); return; }

            const review = data.review?.review || "No review generated";
            lastPRReview = review;
            showResult("pr", review);
            document.getElementById("pr-postback").style.display = "block";

        } else {
            const title = document.getElementById("pr-title").value.trim();
            const desc = document.getElementById("pr-desc").value.trim();
            const diff = document.getElementById("pr-diff").value.trim();
            const files = document.getElementById("pr-files").value.trim();

            if (!title || !desc) { alert("Title and description are required"); hideLoading("pr"); return; }

            const response = await fetch(`${API}/analyse/pr`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ title, description: desc, diff, files_changed: files })
            });
            data = await response.json();

            if (!response.ok) { showError("pr", data.detail); return; }

            lastPRReview = data.review;
            showResult("pr", data.review);
        }
    } catch (e) {
        showError("pr", e.message);
    }
}

async function postBackPR() {
    if (!lastPRURL || !lastPRReview) {
        alert("No URL or review available. Analyse via GitHub URL first.");
        return;
    }
    if (!confirm("Post this review to the GitHub PR?")) return;

    try {
        const response = await fetch(`${API}/github/post-back`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url: lastPRURL, report: lastPRReview })
        });
        const data = await response.json();

        if (response.ok) {
            alert("Review posted to GitHub successfully!");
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

        // Show answer
        let html = renderMarkdown(data.answer || "No answer generated");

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
