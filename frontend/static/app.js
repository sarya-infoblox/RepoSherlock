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
let lastPayload = null;   // structured object behind it, for the publish editor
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
        showError("inv", "That does not look like a specific issue or PR URL. ");
        return;
    }

    document.getElementById("inv-loading-text").textContent =
        kind === "pr" ? "Sherlock is reviewing..." : "Sherlock is investigating...";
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

        const docsUsed = lastKind === "pr"
            ? (data.review && data.review.docs_used)
            : (data.investigation && data.investigation.docs_used);
        renderReview("inv", payload, docsUsed);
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
        kind === "pr" ? "Sherlock is reviewing..." : "Sherlock is investigating...";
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
        renderReview("inv", kind === "pr" ? data.review : data.report, data.docs_used);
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

async function publishToGitHub(markdown) {
    const body = markdown || lastReport;
    if (!lastURL || !body) {
        alert("Nothing to publish. Investigate via a GitHub URL first.");
        return false;
    }
    try {
        const response = await fetch(`${API}/github/post-back`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url: lastURL, report: body })
        });
        const data = await response.json();
        if (!response.ok) {
            alert("Failed: " + (data.detail || response.status));
            return false;
        }
        alert("Posted to GitHub:\n" + (data.comment_url || "(no URL returned)"));
        return true;
    } catch (e) {
        alert("Error: " + e.message);
        return false;
    }
}


// ═══════════════════════════════════════════════════════
// Publish editor — last stop before a public comment
// ═══════════════════════════════════════════════════════

const SEVERITY_BADGE = {
    critical: "bg-danger",
    high:     "bg-danger",
    medium:   "bg-warning text-dark",
    low:      "bg-secondary"
};

// What the editor was opened with, so confirmPublish can tell an edited
// report from an untouched one and attribute it honestly.
let publishOriginal = null;

function listRow(value) {
    return '<div class="input-group input-group-sm mb-1">' +
           `<input class="form-control pub-item" value="${escapeAttr(value)}">` +
           '<button class="btn btn-outline-danger pub-remove" type="button" ' +
           'title="Remove this item">&times;</button></div>';
}

function listSection(label, key, items) {
    let html = '<div class="mb-3">';
    html += `<label class="form-label fw-bold">${escapeHTML(label)}</label>`;
    html += `<div class="pub-list" data-key="${escapeAttr(key)}">`;
    (items || []).forEach(item => { html += listRow(String(item)); });
    html += "</div>";
    html += '<button class="btn btn-outline-secondary btn-sm pub-add" type="button">' +
            `+ Add ${escapeHTML(label.toLowerCase())}</button>`;
    return html + "</div>";
}

function notesSection() {
    return '<div class="mb-3"><label class="form-label fw-bold">Additional Notes (optional)</label>' +
           '<textarea class="form-control" id="pub-notes" rows="2" ' +
           'placeholder="Add any context before publishing..."></textarea></div>';
}

function buildIssueEditor(report) {
    // Summary is the first sentence of the root cause on screen; here it is a
    // field of its own, so an edit publishes verbatim instead of being
    // re-derived from text the user did not touch.
    const { summary } = splitRootCause(report.root_cause || "");

    let html = '<div class="mb-3"><label class="form-label fw-bold">Summary</label>' +
               '<textarea class="form-control" id="pub-summary-issue" rows="2">' +
               escapeHTML(summary) + "</textarea></div>";
    html += '<div class="mb-3"><label class="form-label fw-bold">Root Cause</label>' +
            '<textarea class="form-control" id="pub-root-cause" rows="4">' +
            escapeHTML(report.root_cause || "") + "</textarea></div>";
    html += listSection("Evidence", "evidence", report.evidence);
    html += listSection("Suggested Fix", "suggested_fix", report.suggested_fix);
    html += listSection("Prevention", "prevention", report.prevention);
    html += notesSection();
    return html;
}

function buildTwoPassEditor(review) {
    let html = '<div class="mb-3"><label class="form-label fw-bold">Summary</label>' +
               '<textarea class="form-control" id="pub-summary" rows="2">' +
               escapeHTML(review.summary || "") + "</textarea></div>";
    html += '<div class="mb-3"><label class="form-label fw-bold">Assessment</label>' +
            '<textarea class="form-control" id="pub-assessment" rows="6">' +
            escapeHTML(review.assessment || "") + "</textarea></div>";

    const findings = Array.isArray(review.findings) ? review.findings : [];
    html += '<h6 class="mt-3">Findings</h6>';
    if (!findings.length) html += '<p class="text-muted small">No findings to publish.</p>';
    findings.forEach((f, i) => {
        const style = f.severity === "positive" ? SUBTLE_GREEN
                    : (SEVERITY_STYLE[f.severity] || SUBTLE_GREY);
        html += '<div class="card mb-2 bg-dark border-secondary pub-finding"' +
                ` data-index="${i}" data-severity="${escapeAttr(f.severity || "")}">` +
                '<div class="card-body p-2"><div class="form-check">' +
                `<input class="form-check-input pub-include" type="checkbox" checked id="pub-f-${i}">` +
                `<label class="form-check-label" for="pub-f-${i}">` +
                `<span class="severity-badge" style="${style}">${escapeHTML(f.severity || "")}</span> ` +
                `<strong>${escapeHTML(f.title || "")}</strong></label></div>` +
                `<textarea class="form-control mt-1 pub-message" rows="2">${escapeHTML(f.detail || "")}</textarea>` +
                '<label class="form-label small text-muted mt-2 mb-1">Suggested fix</label>' +
                `<textarea class="form-control pub-fix" rows="2">${escapeHTML(f.suggested_fix || "")}</textarea>` +
                "</div></div>";
    });

    html += '<div class="mb-3 mt-3"><label class="form-label fw-bold">Merge recommendation</label>' +
            '<textarea class="form-control" id="pub-merge" rows="2">' +
            escapeHTML(review.merge_recommendation || "") + "</textarea></div>";
    // The checklist is systematic rather than opinion, so it is published
    // as-is and not offered for editing.
    html += '<p class="text-muted small">The detailed checklist is published unchanged.</p>';
    html += notesSection();
    return html;
}

function buildPrEditor(review) {
    let html = '<div class="mb-3"><label class="form-label fw-bold">Summary</label>' +
               '<textarea class="form-control" id="pub-summary" rows="2">' +
               escapeHTML(review.summary || "") + "</textarea></div>";

    html += '<div class="mb-3"><label class="form-label fw-bold">Overall Result</label>' +
            '<select class="form-select" id="pub-overall">';
    Object.keys(RESULT_META).forEach(value => {
        const selected = value === review.overall_result ? " selected" : "";
        html += `<option value="${escapeAttr(value)}"${selected}>${escapeHTML(RESULT_META[value][1])}</option>`;
    });
    html += "</select></div>";

    // Passing checks are not findings; publishing 23 rows of "no issue found"
    // buries the handful that matter.
    const findings = (review.checks || []).filter(
        c => c.status === "fail" || c.status === "warning"
    );
    html += '<h6 class="mt-3">Findings</h6>';
    if (!findings.length) {
        html += '<p class="text-muted small">No findings to publish.</p>';
    }
    findings.forEach(check => {
        const badge = SEVERITY_BADGE[check.severity] || "bg-secondary";
        const meta = STATUS_META[check.status] || ["·", String(check.status || "")];
        html += '<div class="card mb-2 bg-dark border-secondary pub-finding"' +
                ` data-id="${escapeAttr(check.id)}" data-name="${escapeAttr(check.name)}"` +
                ` data-severity="${escapeAttr(check.severity || "")}"` +
                ` data-status="${escapeAttr(meta[1])}"` +
                ` data-evidence="${escapeAttr(check.evidence || "")}">` +
                '<div class="card-body p-2">' +
                '<div class="form-check">' +
                `<input class="form-check-input pub-include" type="checkbox" checked id="pub-check-${escapeAttr(check.id)}">` +
                `<label class="form-check-label" for="pub-check-${escapeAttr(check.id)}">` +
                `<span class="badge ${badge}">${escapeHTML(check.severity || "")}</span> ` +
                `<strong>${escapeHTML(check.name)}</strong> ` +
                `<span class="text-muted small">${meta[0]} ${escapeHTML(meta[1])}</span>` +
                "</label></div>" +
                `<textarea class="form-control mt-1 pub-message" rows="1">${escapeHTML(check.message || "")}</textarea>`;
        if (check.evidence) {
            html += `<small class="text-muted d-block mt-1">${escapeHTML(check.evidence)}</small>`;
        }
        html += '<label class="form-label small text-muted mt-2 mb-1">Suggested fix</label>';
        html += '<textarea class="form-control pub-fix" rows="2">' +
                escapeHTML(check.suggested_fix || "") + "</textarea>";
        html += "</div></div>";
    });

    const recs = review.recommendations || review.suggestions || [];
    html += listSection("Recommendations", "recommendations", recs);

    html += '<div class="mb-3"><label class="form-label fw-bold">Merge recommendation</label>' +
            '<textarea class="form-control" id="pub-merge" rows="2">' +
            escapeHTML(review.merge_recommendation || "") + "</textarea></div>";

    html += notesSection();
    return html;
}

function openPublishEditor() {
    if (!lastURL) {
        alert("Nothing to publish. Investigate via a GitHub URL first.");
        return;
    }
    const editor = document.getElementById("publish-editor");

    if (isTwoPassReview(lastPayload)) {
        publishOriginal = { kind: "two_pass", data: lastPayload };
        editor.innerHTML = buildTwoPassEditor(lastPayload);
    } else if (isStructuredReview(lastPayload)) {
        publishOriginal = { kind: "pr", data: lastPayload };
        editor.innerHTML = buildPrEditor(lastPayload);
    } else if (isStructuredInvestigation(lastPayload)) {
        publishOriginal = { kind: "issue", data: lastPayload };
        editor.innerHTML = buildIssueEditor(lastPayload);
    } else {
        // Markdown fallback result: there are no fields to lay out, so the
        // whole body is offered as one editable block rather than refusing.
        publishOriginal = { kind: "markdown", data: lastReport };
        editor.innerHTML = '<div class="mb-3"><label class="form-label fw-bold">Report</label>' +
                           '<textarea class="form-control" id="pub-raw" rows="16">' +
                           escapeHTML(lastReport || "") + "</textarea></div>" + notesSection();
    }

    document.getElementById("publish-target").textContent =
        `Posting to ${lastURL}`;
    new bootstrap.Modal(document.getElementById("publishModal")).show();
}

function readList(key) {
    const container = document.querySelector(`#publish-editor .pub-list[data-key="${key}"]`);
    if (!container) return [];
    return Array.from(container.querySelectorAll(".pub-item"))
        .map(input => input.value.trim())
        .filter(Boolean);
}

function sameList(a, b) {
    const left = (a || []).map(String);
    return left.length === b.length && left.every((v, i) => v === b[i]);
}

function confirmPublish() {
    const notesField = document.getElementById("pub-notes");
    const notes = notesField ? notesField.value.trim() : "";
    let markdown = "";
    let edited = Boolean(notes);

    if (publishOriginal.kind === "issue") {
        const report = publishOriginal.data;
        const summaryText = document.getElementById("pub-summary-issue").value.trim();
        const rootCause = document.getElementById("pub-root-cause").value.trim();
        const evidence = readList("evidence");
        const fix = readList("suggested_fix");
        const prevention = readList("prevention");
        const original = splitRootCause(report.root_cause || "");

        edited = edited
            || summaryText !== original.summary.trim()
            || rootCause !== String(report.root_cause || "").trim()
            || !sameList(report.evidence, evidence)
            || !sameList(report.suggested_fix, fix)
            || !sameList(report.prevention, prevention);

        const lines = [];
        if (summaryText) lines.push("## Summary", "", summaryText, "");
        // Only when it adds something beyond the summary already shown.
        if (rootCause && rootCause !== summaryText) {
            lines.push("## Root Cause", "", rootCause, "");
        }
        if (evidence.length) {
            lines.push("## Evidence", "");
            evidence.forEach(e => lines.push(`- ${e}`));
            lines.push("");
        }
        if (fix.length) {
            lines.push("## Suggested Fix", "");
            fix.forEach((f, i) => lines.push(`${i + 1}. ${f}`));
            lines.push("");
        }
        if (prevention.length) {
            lines.push("## Prevention", "");
            prevention.forEach(p => lines.push(`- ${p}`));
            lines.push("");
        }
        markdown = lines.join("\n");

    } else if (publishOriginal.kind === "two_pass") {
        const review = publishOriginal.data;
        const summary = document.getElementById("pub-summary").value.trim();
        const assessment = document.getElementById("pub-assessment").value.trim();
        const mergeRec = document.getElementById("pub-merge").value.trim();

        const kept = [];
        let changed = false;
        document.querySelectorAll("#publish-editor .pub-finding").forEach(card => {
            const original = (review.findings || [])[Number(card.dataset.index)] || {};
            const detail = card.querySelector(".pub-message").value.trim();
            const fix = card.querySelector(".pub-fix").value.trim();
            if (!card.querySelector(".pub-include").checked) { changed = true; return; }
            if (detail !== String(original.detail || "").trim()) changed = true;
            if (fix !== String(original.suggested_fix || "").trim()) changed = true;
            kept.push({ severity: card.dataset.severity, title: original.title, detail, suggested_fix: fix });
        });

        edited = edited || changed
            || summary !== String(review.summary || "").trim()
            || assessment !== String(review.assessment || "").trim()
            || mergeRec !== String(review.merge_recommendation || "").trim();

        markdown = twoPassReviewToMarkdown({
            ...review, summary, assessment,
            findings: kept, merge_recommendation: mergeRec
        });

    } else if (publishOriginal.kind === "pr") {
        const review = publishOriginal.data;
        const summary = document.getElementById("pub-summary").value.trim();
        const overall = document.getElementById("pub-overall").value;

        const kept = [];
        let anyDropped = false;
        let anyMessageChanged = false;
        document.querySelectorAll("#publish-editor .pub-finding").forEach(card => {
            const include = card.querySelector(".pub-include").checked;
            const message = card.querySelector(".pub-message").value.trim();
            const original = (review.checks || []).find(c => c.id === card.dataset.id);
            if (!include) { anyDropped = true; return; }
            if (original && message !== String(original.message || "").trim()) {
                anyMessageChanged = true;
            }
            const fixField = card.querySelector(".pub-fix");
            const fix = fixField ? fixField.value.trim() : "";
            if (original && fix !== String(original.suggested_fix || "").trim()) {
                anyMessageChanged = true;
            }
            kept.push({
                name: card.dataset.name,
                severity: card.dataset.severity,
                status: card.dataset.status,
                evidence: card.dataset.evidence,
                message,
                suggested_fix: fix
            });
        });

        edited = edited || anyDropped || anyMessageChanged
            || summary !== String(review.summary || "").trim()
            || overall !== review.overall_result;

        const recs = readList("recommendations");
        const mergeRec = document.getElementById("pub-merge").value.trim();
        const originalRecs = review.recommendations || review.suggestions || [];
        edited = edited || !sameList(originalRecs, recs)
            || mergeRec !== String(review.merge_recommendation || "").trim();

        const lines = ["## Overall Recommendation", "", overall.replace(/_/g, " "), ""];
        if (summary) lines.push("## Summary", "", summary, "");
        if (kept.length) {
            lines.push("## Findings", "");
            kept.forEach(f => {
                lines.push("- **" + f.name + "** (" + f.severity + ") \u2014 " + f.status +
                           (f.message ? ": " + f.message : "") +
                           (f.evidence ? " `" + f.evidence.replace(/\|/g, "\\|") + "`" : ""));
                if (f.suggested_fix) lines.push("  > Suggested fix: " + f.suggested_fix);
            });
            lines.push("");
        }
        lines.push("## Recommendations", "");
        if (recs.length) recs.forEach(rec => lines.push("- " + rec));
        else lines.push("No changes required.");
        lines.push("");
        if (mergeRec) lines.push("## Merge Recommendation", "", mergeRec, "");
        markdown = lines.join("\n");

    } else {
        const raw = document.getElementById("pub-raw").value;
        edited = edited || raw.trim() !== String(publishOriginal.data || "").trim();
        markdown = raw;
    }

    if (notes) markdown += `\n## Notes\n\n${notes}\n`;

    // No leading --- here: the backend's comment envelope already appends its
    // own rule and "Generated by RepoSherlock" line.
    markdown += edited
        ? "\n*Reviewed by RepoSherlock | Edited before publication*\n"
        : "\n*Generated by RepoSherlock*\n";

    const modal = bootstrap.Modal.getInstance(document.getElementById("publishModal"));
    const button = document.getElementById("publish-confirm");
    const original = button.innerHTML;
    button.disabled = true;
    button.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Publishing to GitHub...';

    publishToGitHub(markdown).then(ok => {
        // Restored either way: on failure the modal stays open with the
        // edits intact so they are not retyped.
        button.disabled = false;
        button.innerHTML = original;
        if (ok && modal) modal.hide();
    });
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

    resultDiv.innerHTML = '<div class="text-warning small">Indexing document...</div>';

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
                        ` data-source="${escapeAttr(d.source)}">` +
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
    const toggle = document.getElementById("auto-post-toggle");
    const checked = toggle.checked;
    try {
        const response = await fetch(`${API}/github/settings`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ auto_post: checked })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.detail || response.status);
        // Render from what the server reports, not from the click: the switch
        // must never claim a state the backend did not accept.
        toggle.checked = Boolean(data.auto_post);
        renderTokenStatus(data.github_token_configured, data.auto_post);
    } catch (e) {
        toggle.checked = !checked;
        alert("Could not change the auto-publish setting: " + e.message);
    }
}

// A switch that causes public writes should say so when it cannot work.
function renderTokenStatus(configured, autoPost) {
    const statusDiv = document.getElementById("token-status");
    const warnDiv = document.getElementById("auto-post-warning");

    // One sentence, not two adjacent spans: with no text node between them the
    // status read as "Token configuredPublishing to GitHub is available"
    // wherever the margin did not apply — copied text, and screen readers.
    statusDiv.innerHTML = configured
        ? '<i class="bi bi-check-circle-fill text-success"></i> ' +
          '<span class="small">Token configured — publishing available</span>'
        : '<i class="bi bi-slash-circle text-secondary"></i> ' +
          '<span class="small">No token — add GITHUB_TOKEN to .env to publish</span>';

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
        // Token state lives with the GitHub settings, not /health — that
        // endpoint answers "is the service up", nothing about integrations.
        const [health, docs, settings] = await Promise.all([
            fetch(`${API}/health`),
            fetch(`${API}/docs/status`),
            fetch(`${API}/github/settings`)
        ]);
        const hData = await health.json();
        const dData = await docs.json();
        const sData = await settings.json();

        div.innerHTML = `
            <div class="alert alert-dark small">
                <strong>API:</strong> <span class="text-success">${escapeHTML(hData.status || "unknown")}</span><br>
                <strong>Vector DB:</strong> ${dData.vector_db?.total_chunks || 0} chunks indexed<br>
                <strong>Indexed docs:</strong> ${dData.indexed_documents?.length || 0} searchable / ${dData.files_on_disk?.length || 0} on disk<br>
                <strong>Response cache:</strong> ${hData.response_cache?.entries ?? 0} cached
                    ${hData.response_cache?.enabled ? "" : "(disabled)"}
                    <button class="btn btn-sm btn-outline-secondary py-0 ms-1" onclick="clearCache()">Clear</button><br>
                <strong>GitHub:</strong> ${sData.github_token_configured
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

// Glyphs, not emoji: a wall of coloured squares reads as noise, and "N/A"
// next to "no issue found" made a skipped check look like a passing one.
const STATUS_META = {
    pass:           ["\u2713", "Pass",           "check-pass"],
    fail:           ["\u2715", "Fail",           "check-fail"],
    warning:        ["\u26a0", "Warning",        "check-warning"],
    not_applicable: ["\u2014", "Not applicable", "check-na"],
    not_assessed:   ["\u25cb", "Not assessed",   "check-not-assessed"]
};

const RESULT_META = {
    APPROVE:                  ["bg-success", "APPROVE"],
    APPROVE_WITH_SUGGESTIONS: ["bg-warning text-dark", "APPROVE WITH SUGGESTIONS"],
    REQUEST_CHANGES:          ["bg-danger", "REQUEST CHANGES"]
};

// Low-alpha fills rather than Bootstrap's saturated badges: in a dark report
// bg-warning reads as highlighter. Shared by review and investigation so the
// two never disagree about what "moderate" looks like.
const SUBTLE_GREEN  = "background: rgba(63,185,80,0.15); color: #3fb950; border: 1px solid rgba(63,185,80,0.3)";
const SUBTLE_AMBER  = "background: rgba(210,153,34,0.15); color: #d29922; border: 1px solid rgba(210,153,34,0.3)";
const SUBTLE_RED    = "background: rgba(248,81,73,0.15); color: #f85149; border: 1px solid rgba(248,81,73,0.3)";
const SUBTLE_GREY   = "background: rgba(139,148,158,0.15); color: #8b949e; border: 1px solid rgba(139,148,158,0.3)";
const SUBTLE_BLUE   = "background: rgba(121,192,255,0.15); color: #79c0ff; border: 1px solid rgba(121,192,255,0.3)";

const EVIDENCE_STYLE = { strong: SUBTLE_GREEN, moderate: SUBTLE_AMBER, weak: SUBTLE_RED };
const SEVERITY_STYLE = {
    critical: SUBTLE_RED, high: SUBTLE_RED,
    medium: SUBTLE_AMBER, low: SUBTLE_AMBER
};

function titleCase(value) {
    const text = String(value || "unknown");
    return text.charAt(0).toUpperCase() + text.slice(1);
}

function renderEvidenceBadge(strength) {
    const style = EVIDENCE_STYLE[strength] || SUBTLE_GREY;
    return `<span class="evidence-badge" style="${style}">${escapeHTML(titleCase(strength))}</span>`;
}

function isStructuredReview(review) {
    return review && typeof review === "object" && Array.isArray(review.checks);
}

const VERDICT_BANNER = {
    APPROVE:                  ["verdict-approve",     "\ud83d\udfe2", "APPROVE"],
    APPROVE_WITH_SUGGESTIONS: ["verdict-suggestions", "\ud83d\udfe1", "APPROVE WITH SUGGESTIONS"],
    REQUEST_CHANGES:          ["verdict-changes",     "\ud83d\udd34", "REQUEST CHANGES"]
};

function plural(n, word) {
    return `${n} ${word}${n === 1 ? "" : "s"}`;
}

// Only non-zero counts appear, and the total is never among them: how many
// boxes were ticked is an implementation detail, not a review finding.
function verdictSubtitle(checks) {
    const blocking = checks.filter(c => c.status === "fail").length;
    const warnings = checks.filter(c => c.status === "warning").length;
    const unassessed = checks.filter(c => c.status === "not_assessed").length;
    const parts = [];
    if (blocking) parts.push(plural(blocking, "blocking issue"));
    if (warnings) parts.push(plural(warnings, "warning"));
    if (unassessed) parts.push(`${unassessed} not assessed`);
    return parts.join(" \u00b7 ");
}

function renderFindingCard(check) {
    const severity = check.severity || "low";
    const icon = check.status === "warning" ? "\u26a0" : "\u2715";
    const severityStyle = SEVERITY_STYLE[severity] || SUBTLE_GREY;

    const iconClass = check.status === "fail" ? "text-danger" : "text-warning";

    let html = `<div class="finding-card finding-${escapeAttr(severity)}">`;
    html += '<div class="finding-header">';
    html += `<span class="finding-icon ${iconClass}">${icon}</span>`;
    html += `<strong>${escapeHTML(check.name)}</strong>`;
    html += `<span class="severity-badge" style="${severityStyle}">${escapeHTML(severity)}</span>`;
    // Only on findings, never on check rows: it marks a result proved by
    // pattern matching rather than judged by a model.
    if (check.source === "deterministic") {
        html += ` <span class="severity-badge" style="${SUBTLE_GREY}" title="Static analysis">\u26a1</span>`;
    }
    html += "</div>";
    if (check.evidence) {
        html += `<div class="finding-evidence">${escapeHTML(check.evidence)}</div>`;
    }
    if (check.message) {
        html += `<div class="finding-message">${escapeHTML(check.message)}</div>`;
    }
    if (check.suggested_fix) {
        html += '<div class="suggested-fix">';
        html += '<div class="d-flex justify-content-between align-items-start">';
        html += '<small class="text-muted">Suggested fix:</small>';
        // The text travels in a data attribute, never interpolated into an
        // onclick: a fix string is model output and routinely contains quotes,
        // and escapeAttr's &#39; is decoded back to ' before JS parses it.
        html += '<button class="btn btn-sm p-0 copy-fix copy-icon" type="button" ' +
                `title="Copy fix" data-fix="${escapeAttr(check.suggested_fix)}">` +
                '<i class="bi bi-clipboard"></i></button>';
        html += "</div>";
        html += `<pre>${escapeHTML(check.suggested_fix)}</pre>`;
        html += "</div>";
    }
    return html + "</div>";
}

function groupByCategory(checks) {
    const groups = [];
    const index = {};
    checks.forEach(c => {
        const key = c.category || "Other";
        if (!(key in index)) { index[key] = groups.length; groups.push([key, []]); }
        groups[index[key]][1].push(c);
    });
    return groups;
}

function categoryStatus(checks) {
    const count = status => checks.filter(c => c.status === status).length;
    const fails = count("fail"), warnings = count("warning");
    if (fails) return ["cat-fail", `\ud83d\udd34 ${plural(fails, "finding")}`];
    if (warnings) return ["cat-warning", `\ud83d\udfe0 ${plural(warnings, "warning")}`];
    if (checks.every(c => c.status === "not_applicable")) return ["cat-na", "\u2014 Not applicable"];
    const unassessed = count("not_assessed");
    if (unassessed) return ["cat-not-assessed", `\u25cb ${unassessed} not assessed`];
    return ["cat-pass", "\ud83d\udfe2 Passed"];
}

function renderCategorySummary(checks) {
    let html = "";
    groupByCategory(checks).forEach(([category, items]) => {
        const [cls, label] = categoryStatus(items);
        html += '<div class="category-summary">';
        html += `<span class="category-name">${escapeHTML(category)}</span>`;
        html += `<span class="category-status ${cls}">${label}</span>`;
        html += "</div>";
    });
    return html;
}

function renderCheckDetails(checks) {
    let html = "";
    groupByCategory(checks).forEach(([category, items]) => {
        const [cls, label] = categoryStatus(items);
        html += '<div class="check-detail-group">';
        html += '<div class="category-summary">';
        html += `<span class="category-name">${escapeHTML(category)}</span>`;
        html += `<span class="category-status ${cls}">${label}</span>`;
        html += "</div>";
        items.forEach(c => {
            const meta = STATUS_META[c.status] || ["\u25cb", "", "check-not-assessed"];
            html += `<div class="check-detail-row ${meta[2]}">`;
            html += `<span class="check-icon">${meta[0]}</span> `;
            html += escapeHTML(c.name);
            if (c.status === "not_applicable") {
                html += ' <span class="text-muted">(not applicable to these changes)</span>';
            } else if (c.status === "not_assessed") {
                html += ' <span class="text-muted">(not assessed from the diff)</span>';
            }
            html += "</div>";
        });
        html += "</div>";
    });
    return html;
}

function toggleCheckDetails(button) {
    const panel = document.getElementById("check-details");
    const open = panel.style.display === "block";
    panel.style.display = open ? "none" : "block";
    button.textContent = open ? "\u25bc View all checks" : "\u25b2 Collapse";
}

function copyFix(button, text) {
    const icon = button.querySelector("i");
    navigator.clipboard.writeText(text).then(() => {
        icon.className = "bi bi-clipboard-check text-success";
        setTimeout(() => { icon.className = "bi bi-clipboard"; }, 2000);
    }).catch(() => {
        icon.className = "bi bi-clipboard-x text-danger";
        setTimeout(() => { icon.className = "bi bi-clipboard"; }, 2000);
    });
}

const ENGINEER_VERDICT = {
    approve:                  ["verdict-approve",     "\ud83d\udfe2", "APPROVE"],
    approve_with_suggestions: ["verdict-suggestions", "\ud83d\udfe1", "APPROVE WITH SUGGESTIONS"],
    request_changes:          ["verdict-changes",     "\ud83d\udd34", "REQUEST CHANGES"]
};

const FEEDBACK_META = {
    addressed:           ["feedback-addressed",     "Addressed"],
    partially_addressed: ["feedback-partial",       "Partially addressed"],
    not_addressed:       ["feedback-not-addressed", "Not addressed"]
};

function isTwoPassReview(review) {
    return review && typeof review === "object" && typeof review.assessment === "string";
}

// Pass-1 findings carry {severity, title, detail} — a different shape from a
// checklist row, and "positive" is praise rather than a problem.
function renderEngineerFinding(f) {
    const severity = f.severity || "medium";
    const positive = severity === "positive";
    const icon = positive ? "\u2713" : severity === "low" || severity === "medium" ? "\u26a0" : "\u2715";
    const iconClass = positive ? "text-success"
                    : severity === "critical" || severity === "high" ? "text-danger" : "text-warning";
    const style = positive ? SUBTLE_GREEN : (SEVERITY_STYLE[severity] || SUBTLE_GREY);

    let html = `<div class="finding-card finding-${escapeAttr(severity)}">`;
    html += '<div class="finding-header">';
    html += `<span class="finding-icon ${iconClass}">${icon}</span>`;
    html += `<strong>${escapeHTML(f.title || "")}</strong>`;
    html += `<span class="severity-badge" style="${style}">${escapeHTML(severity)}</span>`;
    html += "</div>";
    if (f.detail) html += `<div class="finding-message">${escapeHTML(f.detail)}</div>`;
    if (f.suggested_fix) {
        html += '<div class="suggested-fix">';
        html += '<div class="d-flex justify-content-between align-items-start">';
        html += '<small class="text-muted">Suggested fix:</small>';
        html += '<button class="btn btn-sm p-0 copy-fix copy-icon" type="button" ' +
                `title="Copy fix" data-fix="${escapeAttr(f.suggested_fix)}">` +
                '<i class="bi bi-clipboard"></i></button>';
        html += "</div>";
        html += `<pre>${escapeHTML(f.suggested_fix)}</pre>`;
        html += "</div>";
    }
    return html + "</div>";
}

// Defence in depth for a field that arrived holding raw JSON — a cached
// response from before the parser was fixed, or a provider that ignores
// json_mode. Renders the inner value if it can be recovered, never a brace.
function plainText(value, key) {
    const text = String(value || "");
    if (!text.trimStart().startsWith("{")) return text;
    try {
        const inner = JSON.parse(text);
        const recovered = inner && typeof inner === "object" ? inner[key] : null;
        return typeof recovered === "string" ? recovered : "";
    } catch (e) {
        return "";
    }
}

function renderTwoPassReview(r) {
    const [cls, icon, label] = ENGINEER_VERDICT[r.verdict] || ENGINEER_VERDICT.approve_with_suggestions;
    const summary = plainText(r.summary, "summary");
    const assessment = plainText(r.assessment, "assessment");
    const mergeRec = plainText(r.merge_recommendation, "merge_recommendation");

    let html = `<div class="verdict-banner ${cls}">`;
    html += `<div class="review-title">RepoSherlock Review</div>`;
    html += `<h4>${icon} ${escapeHTML(label)}</h4>`;
    if (r.verdict_reason) {
        html += `<div class="verdict-subtitle">${escapeHTML(r.verdict_reason)}</div>`;
    }
    html += "</div>";

    if (summary) {
        html += '<div class="review-section"><div class="section-label">Summary</div>';
        html += `<p class="section-body">${escapeHTML(summary)}</p></div>`;
    }

    // The point of pass 1: a paragraph of judgement, not a filled-in form.
    if (assessment) {
        html += '<div class="review-section"><div class="section-label">Assessment</div>';
        html += `<div class="assessment-text">${escapeHTML(assessment)}</div></div>`;
    }

    if (r.reviewer_feedback_status && r.reviewer_feedback_status !== "no_feedback") {
        const [fCls, fLabel] = FEEDBACK_META[r.reviewer_feedback_status] || ["", r.reviewer_feedback_status];
        html += '<div class="review-section"><div class="section-label">Reviewer feedback</div>';
        html += '<div class="reviewer-feedback">';
        html += `<div class="feedback-status ${fCls}">${escapeHTML(fLabel)}</div>`;
        if (r.reviewer_feedback_detail) {
            html += `<div class="mt-1 small">${escapeHTML(r.reviewer_feedback_detail)}</div>`;
        }
        html += "</div></div>";
    }

    const findings = Array.isArray(r.findings) ? r.findings.slice() : [];
    const order = { critical: 0, high: 1, medium: 2, low: 3, positive: 4 };
    findings.sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9));
    html += '<div class="review-section"><div class="section-label">Findings</div>';
    if (findings.length) {
        findings.forEach(f => { html += renderEngineerFinding(f); });
    } else {
        html += '<p class="section-body text-success mb-0">\u2713 No issues found.</p>';
    }
    html += "</div>";

    if (mergeRec) {
        html += '<div class="review-section"><div class="section-label">Merge recommendation</div>';
        html += `<div class="merge-rec">${escapeHTML(mergeRec)}</div></div>`;
    }

    // Pass 2 in full, behind one toggle. It is the audit trail, not the review.
    const checks = r.checks || [];
    if (checks.length) {
        html += '<div class="review-section">';
        html += '<div class="section-label">Detailed checks</div>';
        html += '<button class="toggle-details" type="button" id="toggle-details-btn">' +
                '\u25bc View detailed checks</button>';
        html += '<div id="check-details" style="display:none;">';
        html += '<div class="category-summary-list mb-3">' + renderCategorySummary(checks) + "</div>";
        html += renderCheckDetails(checks);
        html += "</div></div>";
    }

    html += '<div class="review-section"><div class="section-label">Evidence</div>';
    html += renderEvidenceBadge(r.evidence_strength);
    if (r.evidence_reason) {
        html += ` <span class="text-muted small">${escapeHTML(r.evidence_reason)}</span>`;
    }
    html += "</div>";

    return html;
}

function twoPassReviewToMarkdown(r) {
    const [, icon, label] = ENGINEER_VERDICT[r.verdict] || ENGINEER_VERDICT.approve_with_suggestions;
    const summary = plainText(r.summary, "summary");
    const assessment = plainText(r.assessment, "assessment");
    const mergeRec = plainText(r.merge_recommendation, "merge_recommendation");
    const lines = [`**${icon} ${label}**`];
    if (r.verdict_reason) lines.push("", r.verdict_reason);
    if (summary) lines.push("", "### Summary", "", summary);
    if (assessment) lines.push("", "### Assessment", "", assessment);
    if (r.reviewer_feedback_status && r.reviewer_feedback_status !== "no_feedback") {
        const [, fLabel] = FEEDBACK_META[r.reviewer_feedback_status] || ["", r.reviewer_feedback_status];
        lines.push("", "### Reviewer Feedback", "", `**Status:** ${fLabel}`);
        if (r.reviewer_feedback_detail) lines.push("", r.reviewer_feedback_detail);
    }
    const findings = Array.isArray(r.findings) ? r.findings : [];
    if (findings.length) {
        lines.push("", "### Findings", "");
        findings.forEach(f => {
            const fIcon = f.severity === "positive" ? "\u2705" : "\ud83d\udd34";
            lines.push(`**${fIcon} ${f.title}** (${f.severity})`);
            if (f.detail) lines.push("", f.detail);
            if (f.suggested_fix) lines.push("", `> **Suggested fix:** ${f.suggested_fix}`);
            lines.push("");
        });
    }
    if (mergeRec) {
        lines.push("", "### Merge Recommendation", "", mergeRec);
    }
    return lines.join("\n");
}

function renderStructuredReview(r) {
    const checks = r.checks || [];
    const banner = VERDICT_BANNER[r.overall_result] ||
                   ["verdict-suggestions", "\u26aa", String(r.overall_result || "UNKNOWN")];
    const subtitle = verdictSubtitle(checks);

    let html = `<div class="verdict-banner ${banner[0]}">`;
    html += `<h4>${banner[1]} ${escapeHTML(banner[2])}</h4>`;
    if (subtitle) html += `<div class="verdict-subtitle">${subtitle}</div>`;
    html += "</div>";

    if (r.summary) {
        html += '<div class="review-section">';
        html += '<div class="section-label">Summary</div>';
        html += `<p class="section-body">${escapeHTML(r.summary)}</p>`;
        html += "</div>";
    }

    html += '<div class="review-section">';
    html += '<div class="section-label">Evidence</div>';
    html += renderEvidenceBadge(r.evidence_strength);
    if (r.evidence_reason) {
        html += ` <span class="text-muted small">${escapeHTML(r.evidence_reason)}</span>`;
    }
    html += "</div>";

    // ── Findings ───────────────────────────────────────────────────────
    // Stated either way: silence about blocking issues is indistinguishable
    // from a reviewer that never looked.
    const findings = checks.filter(c => c.status === "fail" || c.status === "warning");
    html += '<div class="review-section">';
    html += '<div class="section-label">Findings</div>';
    if (findings.length) {
        const order = { critical: 0, high: 1, medium: 2, low: 3 };
        findings.sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9));
        findings.forEach(c => { html += renderFindingCard(c); });
    } else {
        html += '<p class="section-body text-success mb-0">\u2713 No blocking issues found.</p>';
    }
    html += "</div>";

    // ── Checks (unchanged) ─────────────────────────────────────────────
    html += '<div class="review-section">';
    html += '<div class="section-label">Checks</div>';
    html += '<div class="category-summary-list">' + renderCategorySummary(checks) + "</div>";
    html += '<button class="toggle-details" type="button" id="toggle-details-btn">\u25bc View all checks</button>';
    html += '<div id="check-details" style="display:none;">' + renderCheckDetails(checks) + "</div>";
    html += "</div>";

    // ── Recommendations ────────────────────────────────────────────────
    // "suggestions" is the pre-rename key; a cached reply still renders.
    const recs = r.recommendations || r.suggestions || [];
    html += '<div class="review-section">';
    html += '<div class="section-label">Recommendations</div>';
    if (recs.length) {
        recs.forEach(rec => {
            html += `<div class="rec-item">\u2022 ${escapeHTML(rec)}</div>`;
        });
    } else {
        html += '<p class="section-body mb-0">No changes required.</p>';
    }
    html += "</div>";

    // ── Merge recommendation ───────────────────────────────────────────
    const verdict = String(r.overall_result || "");
    const verdictIcon = verdict === "APPROVE" ? "\ud83d\udfe2"
                      : verdict === "REQUEST_CHANGES" ? "\ud83d\udd34" : "\ud83d\udfe0";
    html += '<div class="review-section">';
    html += '<div class="section-label">Merge recommendation</div>';
    html += '<div class="merge-rec">';
    html += `<strong>${verdictIcon} ${escapeHTML(verdict.replace(/_/g, " "))}</strong>`;
    if (r.merge_recommendation) {
        html += `<div class="mt-1">${escapeHTML(r.merge_recommendation)}</div>`;
    }
    html += "</div></div>";

    return html;
}

// Same hierarchy as the on-screen review: verdict, findings, then a category
// roll-up. Individual passing checks are not worth a reviewer's scroll.
function structuredReviewToMarkdown(r) {
    const checks = r.checks || [];
    const banner = VERDICT_BANNER[r.overall_result] ||
                   ["", "\u26aa", String(r.overall_result || "UNKNOWN")];
    const lines = ["**" + banner[1] + " " + banner[2] + "**", ""];
    if (r.summary) lines.push(r.summary, "");

    const findings = checks.filter(c => c.status === "fail" || c.status === "warning");
    if (findings.length) {
        lines.push("### Findings", "");
        findings.forEach(c => {
            const icon = c.status === "warning" ? "\ud83d\udfe0" : "\ud83d\udd34";
            lines.push("**" + icon + " " + c.name + "** (" + c.severity + ")");
            if (c.evidence) lines.push("", "`" + c.evidence.replace(/`/g, "'") + "`");
            if (c.message) lines.push("", c.message);
            if (c.suggested_fix) {
                lines.push("", "> **Suggested fix:**");
                c.suggested_fix.split("\n").forEach(line => lines.push("> " + line));
            }
            lines.push("");
        });
    }

    lines.push("### Checks", "", "| Category | Status |", "|----------|--------|");
    groupByCategory(checks).forEach(([category, items]) => {
        lines.push("| " + category + " | " + categoryStatus(items)[1] + " |");
    });

    const recs = r.recommendations || r.suggestions || [];
    lines.push("", "### Recommendations", "");
    if (recs.length) recs.forEach(rec => lines.push("- " + rec));
    else lines.push("No changes required.");

    lines.push("", "### Merge Recommendation", "",
               "**" + banner[1] + " " + banner[2] + "**");
    if (r.merge_recommendation) lines.push("", r.merge_recommendation);

    lines.push("", "**Evidence Strength:** " + (r.evidence_strength || "unknown"));
    if (r.evidence_reason) lines.push("", r.evidence_reason);
    return lines.join("\n");
}


// ═══════════════════════════════════════════════════════
// Structured issue investigation rendering
// ═══════════════════════════════════════════════════════

function isStructuredInvestigation(report) {
    return report && typeof report === "object" && typeof report.root_cause === "string";
}

// Evidence strength is the verdict of an investigation: it says how much of
// the conclusion rests on the data supplied rather than on inference.
const STRENGTH_BANNER = {
    strong:   ["verdict-approve",     "\ud83d\udfe2", "Strong"],
    moderate: ["verdict-suggestions", "\ud83d\udfe0", "Moderate"],
    weak:     ["verdict-changes",     "\ud83d\udd34", "Weak"]
};

// Lead with the first sentence, then the full text — but only when there is
// more to say, so a one-sentence cause is not printed twice.
//
// A sentence ends at ". " followed by a capital. Version numbers look the
// same from the left — "NIOS 9.0. The job..." would otherwise be cut to
// "NIOS 9." — so a candidate whose preceding text ends in a version is
// skipped and the next one is tried. Written without lookbehind: Python's
// `re` cannot express it at all, and in Safari before 16.4 an unsupported
// lookbehind is a parse error that takes the whole script down.
const SENTENCE_END = /\.\s+(?=[A-Z])/g;
const VERSION_TAIL = /\bv?\d+\.\d+$/;

function splitRootCause(text) {
    const source = text || "";
    SENTENCE_END.lastIndex = 0;
    let match;
    while ((match = SENTENCE_END.exec(source)) !== null) {
        if (VERSION_TAIL.test(source.slice(0, match.index))) continue;
        // Too close to the end to be worth a second section.
        if (match.index >= source.length - 20) break;
        return { summary: source.slice(0, match.index + 1), hasMore: true };
    }
    return { summary: source, hasMore: false };
}

// What kind of issue this is, which decides whether the fix is code, docs,
// configuration, or a feature request.
const CLASSIFICATION_META = {
    bug:                 ["Bug",                SUBTLE_RED],
    feature_gap:         ["Feature Gap",        SUBTLE_AMBER],
    expected_behavior:   ["Expected Behavior",  SUBTLE_GREEN],
    configuration_error: ["Configuration",      SUBTLE_BLUE]
};

function renderStructuredInvestigation(r) {
    const rootCause = r.root_cause || "";
    const { summary, hasMore } = splitRootCause(rootCause);
    const strength = r.evidence_strength || "moderate";
    const [cls, icon, label] = STRENGTH_BANNER[strength] || STRENGTH_BANNER.moderate;

    let html = `<div class="verdict-banner ${cls}">`;
    html += '<div class="review-title">RepoSherlock Investigation</div>';
    html += `<h4>${icon} ${escapeHTML(label)} Evidence</h4>`;
    if (r.evidence_reason) {
        html += `<div class="verdict-subtitle">${escapeHTML(r.evidence_reason)}</div>`;
    }
    html += "</div>";

    const [classLabel, classStyle] =
        CLASSIFICATION_META[r.classification] || CLASSIFICATION_META.bug;
    html += '<div class="mb-3">';
    html += `<span class="evidence-badge" style="${classStyle}">${escapeHTML(classLabel)}</span>`;
    if (r.classification_reason) {
        html += ` <span class="text-muted" style="font-size:0.82rem">${escapeHTML(r.classification_reason)}</span>`;
    }
    html += "</div>";

    if (summary) {
        html += '<div class="review-section">';
        html += '<div class="section-label">Summary</div>';
        html += `<p class="section-body">${escapeHTML(summary)}</p>`;
        html += "</div>";
    }

    if (hasMore) {
        html += '<div class="review-section">';
        html += '<div class="section-label">Root cause</div>';
        html += '<div class="finding-card finding-high">';
        html += `<div class="finding-message">${escapeHTML(rootCause)}</div>`;
        html += "</div></div>";
    }

    const section = (label, items, tag, cssClass) => {
        if (!Array.isArray(items) || !items.length) return "";
        let out = '<div class="review-section">';
        out += `<div class="section-label">${escapeHTML(label)}</div>`;
        out += `<${tag} class="${cssClass}">`;
        items.forEach(i => { out += `<li>${escapeHTML(i)}</li>`; });
        return out + `</${tag}></div>`;
    };

    html += section("Evidence", r.evidence, "ul", "evidence-list");
    html += section("Suggested fix", r.suggested_fix, "ol", "fix-steps");
    html += section("Prevention", r.prevention, "ul", "prevention-list");
    return html;
}

// GitHub post-back takes markdown, so flatten before publishing.
function structuredInvestigationToMarkdown(r) {
    const rootCause = r.root_cause || "";
    const { summary, hasMore } = splitRootCause(rootCause);
    const strength = r.evidence_strength || "moderate";
    const [, icon, label] = STRENGTH_BANNER[strength] || STRENGTH_BANNER.moderate;

    const lines = [`**${icon} ${label} Evidence**`];
    if (r.evidence_reason) lines.push("", r.evidence_reason);
    const [classLabel] = CLASSIFICATION_META[r.classification] || CLASSIFICATION_META.bug;
    lines.push("", `**Classification:** ${classLabel}`);
    if (r.classification_reason) lines.push("", r.classification_reason);
    if (summary) lines.push("", "### Summary", "", summary);
    if (hasMore) lines.push("", "### Root Cause", "", rootCause);

    const section = (title, items, ordered) => {
        if (!Array.isArray(items) || !items.length) return;
        lines.push("", `### ${title}`, "");
        items.forEach((i, n) => lines.push(ordered ? `${n + 1}. ${i}` : `- ${i}`));
    };
    section("Evidence", r.evidence, false);
    section("Suggested Fix", r.suggested_fix, true);
    section("Prevention", r.prevention, false);
    return lines.join("\n");
}

// ═══════════════════════════════════════════════════════
// Shared helpers
// ═══════════════════════════════════════════════════════

// escapeHTML is for text between tags. Inside an attribute the quotes have
// to go too, or a crafted filename closes the attribute and opens another.
function escapeAttr(value) {
    return escapeHTML(value).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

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
// Which indexed documents fed into this result. Nothing is shown when the
// knowledge base is off, unreachable, or simply had no relevant match —
// those cases are indistinguishable to the reader and all mean "model only".
function renderDocsUsed(docsUsed) {
    if (!Array.isArray(docsUsed) || !docsUsed.length) return "";
    const chips = docsUsed
        .map(d => `<span class="source-chip">${escapeHTML(d.source)} ` +
                  `<span class="score">${escapeHTML(String(d.score))}</span></span>`)
        .join(" ");
    return '<div class="docs-used mt-2 small text-muted">' +
           '<i class="bi bi-book"></i> Domain docs referenced: ' + chips + "</div>";
}

function renderReview(section, payload, docsUsed) {
    hideLoading(section);
    const target = document.getElementById(`${section}-result`);

    lastPayload = payload;
    if (isTwoPassReview(payload)) {
        lastReport = twoPassReviewToMarkdown(payload);
        target.innerHTML = renderTwoPassReview(payload);
    } else if (isStructuredReview(payload)) {
        lastReport = structuredReviewToMarkdown(payload);
        target.innerHTML = renderStructuredReview(payload);
    } else if (isStructuredInvestigation(payload)) {
        lastReport = structuredInvestigationToMarkdown(payload);
        target.innerHTML = renderStructuredInvestigation(payload);
    } else {
        lastReport = payload;
        target.innerHTML = renderMarkdown(payload);
    }
    target.insertAdjacentHTML("beforeend", renderDocsUsed(docsUsed));
}

function showError(section, message) {
    hideLoading(section);
    document.getElementById(`${section}-result`).innerHTML = `
        <div class="alert alert-danger">
            <i class="bi bi-exclamation-triangle"></i> <strong>Error:</strong> ${escapeHTML(message)}
        </div>`;
}

// Turning the knowledge base on or off only affects this process — a restart
// falls back to KNOWLEDGE_ENABLED in .env.
async function toggleKnowledge() {
    const enabled = document.getElementById("knowledge-toggle").checked;
    applyKnowledgeVisibility(enabled);
    try {
        const response = await fetch(`${API}/settings/knowledge`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ enabled })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.detail || response.status);
        if (data.enabled) loadDocStatus();
    } catch (e) {
        // Leave the switch where the server actually is, not where the click
        // put it, or the UI claims a state the backend never accepted.
        document.getElementById("knowledge-toggle").checked = !enabled;
        applyKnowledgeVisibility(!enabled);
        alert("Could not change the knowledge base setting: " + e.message);
    }
}

function applyKnowledgeVisibility(enabled) {
    document.getElementById("knowledge-panel").style.display = enabled ? "block" : "none";
    document.getElementById("knowledge-off-note").style.display = enabled ? "none" : "block";
}

async function loadKnowledgeSettings() {
    try {
        const response = await fetch(`${API}/settings/knowledge`);
        const data = await response.json();
        document.getElementById("knowledge-toggle").checked = Boolean(data.enabled);
        applyKnowledgeVisibility(Boolean(data.enabled));
        // Only reach for the document list once the feature is actually on;
        // otherwise Settings would hit Qdrant just by being opened.
        if (data.enabled) loadDocStatus();
    } catch (e) {
        applyKnowledgeVisibility(false);
    }
}

document.addEventListener("DOMContentLoaded", () => {
    loadSettings();
    loadKnowledgeSettings();

    // The review panel is rebuilt on every result, so its controls are bound
    // once here rather than per render.
    const invResult = document.getElementById("inv-result");
    if (invResult) {
        invResult.addEventListener("click", (event) => {
            const toggle = event.target.closest("#toggle-details-btn");
            if (toggle) { toggleCheckDetails(toggle); return; }
            const copy = event.target.closest(".copy-fix");
            if (copy) copyFix(copy, copy.dataset.fix || "");
        });
    }

    // Delegated for the same reason as the document list, and because the
    // editor's rows are built fresh every time the modal opens.
    const editor = document.getElementById("publish-editor");
    if (editor) {
        editor.addEventListener("click", (event) => {
            const remove = event.target.closest(".pub-remove");
            if (remove) { remove.closest(".input-group").remove(); return; }
            const add = event.target.closest(".pub-add");
            if (add) {
                const list = add.previousElementSibling;
                list.insertAdjacentHTML("beforeend", listRow(""));
                const inputs = list.querySelectorAll(".pub-item");
                inputs[inputs.length - 1].focus();
            }
        });
    }

    // Delegated: the document list is re-rendered on every refresh, so a
    // listener bound per button would be lost each time.
    const docStatus = document.getElementById("doc-status");
    if (docStatus) {
        docStatus.addEventListener("click", (event) => {
            const button = event.target.closest(".doc-remove");
            if (button) removeDocument(button.dataset.source);
        });
    }
});
