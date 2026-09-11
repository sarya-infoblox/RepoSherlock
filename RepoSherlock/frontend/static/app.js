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
    document.getElementById("inv-notice").innerHTML = "";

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
    const startedAt = Date.now();

    try {
        const response = await fetch(`${API}/github/investigate`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url: url })
        }).then(noteServerTiming);
        const data = await response.json();
        if (!response.ok) { showError("inv", data.detail); return; }

        // Trust the server's classification over the client-side guess.
        lastKind = data.type === "pr" ? "pr" : "issue";
        lastURL = url;
        const payload = lastKind === "pr"
            ? (data.review && data.review.review)
            : (data.investigation && data.investigation.report);

        if (!payload) {
            showError("inv", "The server returned no report for this " + lastKind + ".");
            return;
        }

        renderReview("inv", payload);
        appendElapsed("inv", startedAt);
        showPublish(lastKind);
        showAutoPostNotice(data);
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
    const startedAt = Date.now();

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
        }).then(noteServerTiming);
        const data = await response.json();
        if (!response.ok) { showError("inv", data.detail); return; }

        lastKind = kind;
        lastURL = "";   // manual input has no thread to publish to
        renderReview("inv", kind === "pr" ? data.review : data.report);
        appendElapsed("inv", startedAt);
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
    const startedAt = Date.now();

    try {
        const response = await fetch(`${API}/docs/ask`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ question })
        }).then(noteServerTiming);
        const data = await response.json();

        if (!response.ok) { showError("docs", data.detail); return; }

        let html = isStructuredAnswer(data.answer)
            ? renderStructuredAnswer(data.answer)
            : renderMarkdown(data.answer || "No answer generated");

        // Sources come from Qdrant, never from the model. A model-authored
        // citation list can name a document that was never retrieved.
        html += renderRetrievedSources(data.sources);

        document.getElementById("docs-result").innerHTML = html;
        hideLoading("docs");
        appendElapsed("docs", startedAt);

    } catch (e) {
        showError("docs", e.message);
    }
}

const COVERAGE_META = {
    fully_covered:     ["bg-success", "Fully covered"],
    partially_covered: ["bg-warning text-dark", "Partially covered"],
    not_covered:       ["bg-secondary", "Not covered"]
};

function isStructuredAnswer(answer) {
    return answer && typeof answer === "object" && typeof answer.answer === "string";
}

function renderStructuredAnswer(a) {
    const coverage = COVERAGE_META[a.coverage] || ["bg-secondary", String(a.coverage || "unknown")];
    const strength = STRENGTH_META[a.evidence_strength] ||
                     ["bg-secondary", `Evidence: ${a.evidence_strength || "unknown"}`];

    let html = '<div class="d-flex flex-wrap align-items-center gap-2 mb-2">';
    html += `<span class="badge ${coverage[0]}">${escapeHTML(coverage[1])}</span>`;
    html += `<span class="badge ${strength[0]}">${escapeHTML(strength[1])}</span>`;
    html += "</div>";

    const notes = [a.coverage_detail, a.evidence_reason].filter(Boolean);
    if (notes.length) {
        html += `<p class="text-muted small mb-3">${escapeHTML(notes.join(" · "))}</p>`;
    }

    // The answer may contain markdown, so it goes through the renderer.
    html += renderMarkdown(a.answer || "");
    return html;
}

function renderRetrievedSources(sources) {
    if (!Array.isArray(sources) || !sources.length) return "";
    // Top 2 only: five near-identical scores are noise, and the answer rests
    // on the best couple.
    let html = '<div class="mt-3"><strong class="text-muted small">Retrieved from:</strong><br>';
    sources.slice(0, 2).forEach(s => {
        html += `<span class="source-chip">${escapeHTML(s.source)} <span class="score">${s.score}</span></span>`;
    });
    if (sources.length > 2) {
        html += `<span class="text-muted small ms-2">+${sources.length - 2} more</span>`;
    }
    return html + "</div>";
}

// Deletes the vectors and the file together; leaving either behind produces
// a document that is listed but unsearchable, or searchable but invisible.
async function removeDocument(source) {
    if (!confirm(`Remove "${source}"?\n\nIts indexed chunks and the uploaded file are both deleted.`)) return;
    try {
        const response = await fetch(`${API}/docs/document`, {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ source })
        });
        const data = await response.json();
        if (!response.ok) { alert("Failed: " + (data.detail || response.status)); return; }
        loadDocStatus();
    } catch (e) {
        alert("Error: " + e.message);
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
                const safe = escapeHTML(d.source);
                html += '<li class="small d-flex align-items-start gap-1 doc-row">' +
                        '<i class="bi bi-file-earmark-check text-success mt-1"></i> ' +
                        `<span class="flex-grow-1">${safe} ` +
                        `<span class="text-muted">(${d.chunks} chunk${d.chunks === 1 ? "" : "s"})</span></span>` +
                        `<button class="btn btn-sm doc-remove" title="Remove this document"` +
                        ` onclick="removeDocument('${safe.replace(/'/g, "&#39;")}')">` +
                        '<i class="bi bi-trash"></i></button>' +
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
        const response = await fetch(`${API}/github/settings`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ auto_post: checked })
        });
        const data = await response.json();
        renderTokenStatus(data.github_token_configured, data.auto_post);
    } catch (e) {
        console.error("Settings update failed:", e);
    }
}

// A switch that causes public writes should say so when it cannot work.
function renderTokenStatus(configured, autoPost) {
    const statusDiv = document.getElementById("token-status");
    const warnDiv = document.getElementById("auto-post-warning");

    statusDiv.innerHTML = configured
        ? '<span class="badge bg-success">Token configured</span>' +
          '<span class="text-muted small ms-2">Publishing to GitHub is available</span>'
        : '<span class="badge bg-secondary">No token</span>' +
          '<span class="text-muted small ms-2">Add GITHUB_TOKEN to .env to enable publishing</span>';

    warnDiv.innerHTML = (autoPost && !configured)
        ? '<div class="alert alert-warning small py-2 mb-0">' +
          '<i class="bi bi-exclamation-triangle"></i> Auto-publish is on but no token is ' +
          'configured — nothing will be posted.</div>'
        : "";
}

async function loadSettings() {
    try {
        const response = await fetch(`${API}/github/settings`);
        const data = await response.json();
        document.getElementById("auto-post-toggle").checked = Boolean(data.auto_post);
        renderTokenStatus(data.github_token_configured, data.auto_post);
    } catch (e) {
        document.getElementById("token-status").innerHTML =
            `<span class="text-danger small">${escapeHTML(e.message)}</span>`;
    }
}

// Auto-post happens server-side, so the only signal the user gets is this.
function showAutoPostNotice(data) {
    const div = document.getElementById("inv-notice");
    if (data.auto_posted) {
        const link = data.auto_post_url
            ? ` <a href="${escapeHTML(data.auto_post_url)}" target="_blank" class="alert-link">View comment</a>`
            : "";
        div.innerHTML = '<div class="alert alert-success small py-2">' +
                        'Report auto-published to GitHub ✅' + link + "</div>";
    } else if (data.auto_post_warning) {
        div.innerHTML = '<div class="alert alert-warning small py-2">' +
                        `<i class="bi bi-exclamation-triangle"></i> ${escapeHTML(data.auto_post_warning)}</div>`;
    } else {
        div.innerHTML = "";
    }
}

// Repeated identical prompts are served from cache, which is what makes a
// second demo run instant. Clearing forces a fresh answer.
async function clearCache() {
    try {
        const r = await fetch(`${API}/cache/clear`, { method: "POST" });
        const d = await r.json();
        alert(`Cleared ${d.cleared} cached response(s).`);
        checkHealth();
    } catch (e) {
        alert("Error: " + e.message);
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
                <strong>Indexed docs:</strong> ${dData.indexed_documents?.length || 0} searchable / ${dData.files_on_disk?.length || 0} on disk<br>
                <strong>Response cache:</strong> ${hData.response_cache?.entries ?? 0} cached
                    ${hData.response_cache?.enabled ? "" : "(disabled)"}
                    <button class="btn btn-sm btn-outline-secondary py-0 ms-1" onclick="clearCache()">Clear</button><br>
                <strong>GitHub:</strong> ${hData.github_token_configured
                    ? '<span class="badge bg-success">Token configured</span>'
                    : '<span class="badge bg-secondary">No token</span>' +
                      '<span class="text-muted"> — add GITHUB_TOKEN to .env to publish</span>'}
            </div>`;
    } catch (e) {
        div.innerHTML = `<div class="alert alert-danger small">System error: ${escapeHTML(e.message)}</div>`;
    }
}


// ═══════════════════════════════════════════════════════
// Structured PR review rendering
//
// analyse_pr returns JSON when the model complied and a markdown string when
// it did not, so both shapes must render. Grouping by category happens here
// rather than in the prompt, which keeps ordering stable across runs.
// ═══════════════════════════════════════════════════════

const STATUS_META = {
    pass:            ["✅", "Pass",            "check-pass"],
    fail:            ["❌", "Fail",            "check-fail"],
    warning:         ["🟡", "Warning",         "check-warning"],
    needs_full_repo: ["⚠️", "Needs full repo", "check-needs-repo"],
    not_applicable:  ["➖", "N/A",             "check-na"],
    not_reported:    ["⚠️", "Not reported",    "check-warning"]
};

const RESULT_META = {
    APPROVE:                  ["bg-success", "APPROVE"],
    APPROVE_WITH_SUGGESTIONS: ["bg-warning text-dark", "APPROVE WITH SUGGESTIONS"],
    REQUEST_CHANGES:          ["bg-danger", "REQUEST CHANGES"]
};

const STRENGTH_META = {
    strong:   ["bg-success", "Evidence: strong"],
    moderate: ["bg-warning text-dark", "Evidence: moderate"],
    weak:     ["bg-danger", "Evidence: weak"]
};

function isStructuredReview(review) {
    return review && typeof review === "object" && Array.isArray(review.checks);
}

function renderStructuredReview(r) {
    const result = RESULT_META[r.overall_result] || ["bg-secondary", String(r.overall_result || "UNKNOWN")];
    const strength = STRENGTH_META[r.evidence_strength] || ["bg-secondary", `Evidence: ${r.evidence_strength || "unknown"}`];

    let html = '<div class="d-flex flex-wrap align-items-center gap-2 mb-3">';
    html += `<span class="badge ${result[0]} fs-6">${escapeHTML(result[1])}</span>`;
    html += `<span class="badge ${strength[0]}">${escapeHTML(strength[1])}</span>`;
    html += "</div>";

    if (r.evidence_reason) {
        html += `<p class="text-muted small mb-3">${escapeHTML(r.evidence_reason)}</p>`;
    }
    if (r.summary) {
        html += `<p class="mb-4">${escapeHTML(r.summary)}</p>`;
    }

    // Failure counts up front — the reason someone reads a review at all.
    const fails = r.checks.filter(c => c.status === "fail");
    if (fails.length) {
        html += `<p class="small mb-3"><span class="check-fail fw-bold">${fails.length} failing check${fails.length === 1 ? "" : "s"}</span>`;
        html += `<span class="text-muted"> of ${r.checks.length}</span></p>`;
    }

    // Critical issues and suggestions come first: the reader wants the verdict
    // and what to do about it, not 23 mostly-passing rows to scroll past.
    if (Array.isArray(r.critical_issues) && r.critical_issues.length) {
        html += '<div class="critical-issues mb-4"><h3 class="check-category-title">Critical Issues</h3><ul class="mb-0">';
        r.critical_issues.forEach(i => { html += `<li>${escapeHTML(i)}</li>`; });
        html += "</ul></div>";
    }
    if (Array.isArray(r.suggestions) && r.suggestions.length) {
        html += '<div class="mb-4"><h3 class="check-category-title">Suggestions</h3><ul class="mb-0">';
        r.suggestions.forEach(i => { html += `<li>${escapeHTML(i)}</li>`; });
        html += "</ul></div>";
    }

    // Group by category, preserving the order the server sent (config order).
    const groups = [];
    const index = {};
    r.checks.forEach(c => {
        const key = c.category || "Other";
        if (!(key in index)) { index[key] = groups.length; groups.push([key, []]); }
        groups[index[key]][1].push(c);
    });

    groups.forEach(([category, checks]) => {
        const failed = checks.filter(c => c.status === "fail").length;
        html += '<div class="check-category">';
        html += `<h3 class="check-category-title">${escapeHTML(category)}`;
        if (failed) html += `<span class="badge bg-danger ms-2">${failed} failed</span>`;
        html += "</h3>";
        html += '<table class="table table-sm check-table mb-0"><thead><tr>';
        html += "<th>Check</th><th>Status</th><th>Details</th></tr></thead><tbody>";

        checks.forEach(c => {
            const meta = STATUS_META[c.status] || ["·", String(c.status || ""), "check-na"];
            // Security and Bugs failures are the ones that block a merge.
            const critical = c.status === "fail" && (category === "Security" || category === "Bugs");
            html += `<tr class="${critical ? "check-row-critical" : ""}">`;
            html += `<td>${escapeHTML(c.name)}<div class="check-severity">${escapeHTML(c.severity || "")}</div></td>`;
            html += `<td class="${meta[2]} text-nowrap">${meta[0]} ${escapeHTML(meta[1])}</td>`;
            html += "<td>" + escapeHTML(c.message || "");
            if (c.evidence) {
                html += `<div class="check-evidence"><code>${escapeHTML(c.evidence)}</code></div>`;
            }
            html += "</td></tr>";
        });
        html += "</tbody></table></div>";
    });

    return html;
}

// GitHub post-back takes markdown, so a structured review has to be flattened
// before publishing — otherwise the comment would be a raw JSON dump.
function structuredReviewToMarkdown(r) {
    const lines = [`## Overall Recommendation`, "", String(r.overall_result || "").replace(/_/g, " "), ""];
    if (r.summary) lines.push("## Summary", "", r.summary, "");
    lines.push(`## Evidence Strength`, "", `${r.evidence_strength || "unknown"} — ${r.evidence_reason || ""}`, "");
    lines.push("## Checklist Results", "");
    let current = null;
    r.checks.forEach(c => {
        if (c.category !== current) { current = c.category; lines.push("", `**${current}**`, ""); }
        const meta = STATUS_META[c.status] || ["·", c.status];
        lines.push(`- ${meta[0]} **${c.name}** (${c.severity}) — ${c.message || ""}` +
                   (c.evidence ? ` \`${c.evidence}\`` : ""));
    });
    if (Array.isArray(r.critical_issues) && r.critical_issues.length) {
        lines.push("", "## Critical Issues", "");
        r.critical_issues.forEach(i => lines.push(`- ${i}`));
    }
    if (Array.isArray(r.suggestions) && r.suggestions.length) {
        lines.push("", "## Suggestions", "");
        r.suggestions.forEach(i => lines.push(`- ${i}`));
    }
    return lines.join("\n");
}


// ═══════════════════════════════════════════════════════
// Structured issue investigation rendering
// ═══════════════════════════════════════════════════════

function isStructuredInvestigation(report) {
    return report && typeof report === "object" && typeof report.root_cause === "string";
}

function renderStructuredInvestigation(r) {
    const strength = STRENGTH_META[r.evidence_strength] ||
                     ["bg-secondary", `Evidence: ${r.evidence_strength || "unknown"}`];

    let html = '<div class="d-flex flex-wrap align-items-center gap-2 mb-3">';
    html += `<span class="badge ${strength[0]} fs-6">${escapeHTML(strength[1])}</span>`;
    html += "</div>";

    if (r.evidence_reason) {
        html += `<p class="text-muted small mb-4">${escapeHTML(r.evidence_reason)}</p>`;
    }

    html += '<div class="check-category"><h3 class="check-category-title">Root Cause</h3>';
    html += `<p class="mb-0">${escapeHTML(r.root_cause || "")}</p></div>`;

    const list = (title, items, ordered) => {
        if (!Array.isArray(items) || !items.length) return "";
        let out = `<div class="check-category"><h3 class="check-category-title">${escapeHTML(title)}</h3>`;
        out += ordered ? '<ol class="fix-steps mb-0">' : '<ul class="mb-0">';
        items.forEach(i => { out += `<li>${escapeHTML(i)}</li>`; });
        out += ordered ? "</ol>" : "</ul>";
        return out + "</div>";
    };

    html += list("Evidence", r.evidence, false);
    html += list("Suggested Fix", r.suggested_fix, true);
    html += list("Prevention", r.prevention, false);
    return html;
}

// GitHub post-back takes markdown, so flatten before publishing.
function structuredInvestigationToMarkdown(r) {
    const lines = ["## Root Cause", "", r.root_cause || "", ""];
    lines.push("## Evidence Strength", "",
               `${r.evidence_strength || "unknown"} — ${r.evidence_reason || ""}`, "");
    const section = (title, items, ordered) => {
        if (!Array.isArray(items) || !items.length) return;
        lines.push(`## ${title}`, "");
        items.forEach((i, n) => lines.push(ordered ? `${n + 1}. ${i}` : `- ${i}`));
        lines.push("");
    };
    section("Evidence", r.evidence, false);
    section("Suggested Fix", r.suggested_fix, true);
    section("Prevention", r.prevention, false);
    return lines.join("\n");
}

// ═══════════════════════════════════════════════════════
// Shared helpers
// ═══════════════════════════════════════════════════════

function escapeHTML(value) {
    const div = document.createElement("div");
    div.textContent = value === undefined || value === null ? "" : String(value);
    return div.innerHTML;
}

// Reports quote GitHub issue bodies, diffs and documentation written by third
// parties, and marked emits raw HTML, so a crafted body could inject script.
//
// Sanitise AFTER parsing, not before. Escaping the markdown first turned
// legitimate text like <grid-master> into a literal &lt;grid-master&gt; in the
// output, because marked escapes the ampersand of an existing entity again.
const ALLOWED_TAGS = new Set([
    "P","BR","HR","EM","STRONG","DEL","CODE","PRE","BLOCKQUOTE",
    "UL","OL","LI","H1","H2","H3","H4","H5","H6",
    "TABLE","THEAD","TBODY","TR","TH","TD","SPAN","DIV","A"
]);

function sanitizeNode(node) {
    for (const child of Array.from(node.children)) {
        if (!ALLOWED_TAGS.has(child.tagName)) {
            // Re-serialise as literal text so <grid-master> in prose survives
            // as visible text instead of vanishing as an unknown element.
            const inner = child.textContent || "";
            const tag = child.tagName.toLowerCase();
            child.replaceWith(document.createTextNode(`<${tag}>${inner}`));
            continue;
        }
        for (const attr of Array.from(child.attributes)) {
            const name = attr.name.toLowerCase();
            const value = (attr.value || "").trim().toLowerCase();
            const unsafeHref = (name === "href" || name === "src") &&
                               !/^(https?:|mailto:|#|\/)/.test(value);
            if (name.startsWith("on") || unsafeHref) {
                child.removeAttribute(attr.name);
            }
        }
        sanitizeNode(child);
    }
}

function renderMarkdown(markdown) {
    const html = marked.parse(markdown === undefined || markdown === null
        ? "" : String(markdown));
    // DOMParser builds an inert document: no scripts run, no resources load,
    // so an <img onerror> never fires. Assigning this HTML to a live
    // element's innerHTML first would execute the handler before sanitising.
    const doc = new DOMParser().parseFromString(html, "text/html");
    sanitizeNode(doc.body);
    return doc.body.innerHTML;
}

// The server reports how its own time split via Server-Timing. Showing it
// next to the wall clock answers "is this slow because of the app or the
// model?" without anyone having to reproduce the problem.
let lastServerTiming = null;

function noteServerTiming(response) {
    lastServerTiming = response.headers.get("Server-Timing");
    return response;
}

function formatServerTiming() {
    if (!lastServerTiming) return "";
    const model = /model;dur=([\d.]+)/.exec(lastServerTiming);
    const appTime = /app;dur=([\d.]+)/.exec(lastServerTiming);
    if (!model) return "";
    const modelS = Number(model[1]) / 1000;
    const appS = appTime ? Number(appTime[1]) / 1000 : null;
    if (modelS < 0.05) return " · served from cache";
    let out = ` · model ${modelS.toFixed(1)}s`;
    if (appS !== null) out += `, app ${appS < 0.1 ? "<0.1" : appS.toFixed(1)}s`;
    return out;
}

// Measures what the user actually waited for: click through to rendered
// output, not just the network call.
function appendElapsed(section, startedAt) {
    const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
    const target = document.getElementById(`${section}-result`);
    if (!target) return;
    target.insertAdjacentHTML(
        "beforeend",
        `<div class="elapsed-time">Completed in ${seconds}s${formatServerTiming()}</div>`
    );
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

// Accepts either the structured JSON review or a markdown string, and keeps
// lastReport as markdown so publishing to GitHub works for both shapes.
function renderReview(section, payload) {
    hideLoading(section);
    const target = document.getElementById(`${section}-result`);

    if (isStructuredReview(payload)) {
        lastReport = structuredReviewToMarkdown(payload);
        target.innerHTML = renderStructuredReview(payload);
    } else if (isStructuredInvestigation(payload)) {
        lastReport = structuredInvestigationToMarkdown(payload);
        target.innerHTML = renderStructuredInvestigation(payload);
    } else {
        lastReport = payload;
        target.innerHTML = renderMarkdown(payload);
    }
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
