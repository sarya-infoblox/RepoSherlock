import hashlib
import json
import os
import re
import time
from contextvars import ContextVar
from collections import OrderedDict

from dotenv import load_dotenv

import google.generativeai as genai

from app.config import load_pr_checklist
from app.services.vector_service import search_similar

load_dotenv()

# Configure Gemini.
# transport="rest" because the bundled grpc CA store cannot verify the
# Google API chain on this network — grpc retries the failed TLS handshake
# forever and the request never returns.
genai.configure(
    api_key=os.getenv("GEMINI_API_KEY"),
    transport="rest",
)

# Fast and free tier friendly. Override with GEMINI_MODEL in .env.
MODEL_NAME = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
REQUEST_TIMEOUT = int(os.getenv("GEMINI_TIMEOUT", "120"))

model = genai.GenerativeModel(MODEL_NAME)

# Identical prompts return the cached reply. The dominant cost is the API round
# trip, and its latency is wildly variable: the same one-token prompt measured
# 1.2s and 30s minutes apart on the free tier. Caching removes that entirely
# for a repeated question, which is most of what a demo does. Set
# GEMINI_CACHE=0 to disable.
CACHE_ENABLED = os.getenv("GEMINI_CACHE", "1") != "0"
CACHE_MAX_ENTRIES = int(os.getenv("GEMINI_CACHE_SIZE", "128"))
_response_cache: "OrderedDict[str, str]" = OrderedDict()


# Per-request timing. The dominant cost is the model call and its latency
# swings by more than an order of magnitude, so "it was slow" is only useful
# alongside which part was slow.
#
# A ContextVar holding a mutable dict, not threading.local: middleware runs on
# the event loop while a sync endpoint runs in a threadpool thread, so a
# thread-local set in the middleware is invisible to the handler. The context
# is copied into the worker thread, and because the value is the same dict
# object, what the handler records is visible to the middleware afterwards.
_timing: ContextVar[dict] = ContextVar("gemini_timing")


def timing_reset() -> dict:
    bucket = {"model_ms": 0.0, "calls": 0, "cache_hits": 0}
    _timing.set(bucket)
    return bucket


def timing_snapshot(bucket: dict | None = None) -> dict:
    data = bucket if bucket is not None else _timing.get(None) or {}
    return {
        "model_ms": round(data.get("model_ms", 0.0), 1),
        "model_calls": data.get("calls", 0),
        "cache_hits": data.get("cache_hits", 0),
    }


def _record(elapsed_s: float, cached: bool) -> None:
    data = _timing.get(None)
    if data is None:
        return
    data["model_ms"] = data.get("model_ms", 0.0) + elapsed_s * 1000
    data["calls"] = data.get("calls", 0) + 1
    if cached:
        data["cache_hits"] = data.get("cache_hits", 0) + 1


def cache_stats() -> dict:
    return {
        "enabled": CACHE_ENABLED,
        "entries": len(_response_cache),
        "max_entries": CACHE_MAX_ENTRIES,
    }


def clear_cache() -> int:
    count = len(_response_cache)
    _response_cache.clear()
    return count


def ask_gemini(prompt: str, json_mode: bool = False) -> str:
    """
    Send a prompt to Gemini and get a response back.
    This is the core function everything else will use.

    Raises rather than returning the error as text. Returning
    "Gemini error: ..." made an outage indistinguishable from a real answer:
    the caller wrapped it in {"status": "reviewed"} and the UI rendered it as
    a report, complete with headings. Raising surfaces it as a 500 that the
    frontend shows as an error.
    """
    key = None
    if CACHE_ENABLED:
        key = hashlib.sha256(
            f"{MODEL_NAME}|{json_mode}|{prompt}".encode()
        ).hexdigest()
        hit = _response_cache.get(key)
        if hit is not None:
            _response_cache.move_to_end(key)
            _record(0.0, cached=True)
            return hit

    started = time.perf_counter()
    try:
        # response_mime_type makes the API itself enforce JSON, which is far
        # more reliable than asking the prompt nicely and parsing the result.
        config = {"response_mime_type": "application/json"} if json_mode else None
        response = model.generate_content(
            prompt,
            generation_config=config,
            request_options={"timeout": REQUEST_TIMEOUT},
        )
        text = response.text
        _record(time.perf_counter() - started, cached=False)
    except Exception as e:
        _record(time.perf_counter() - started, cached=False)
        # Failures are never cached: a transient outage must not become a
        # permanent wrong answer for that prompt.
        raise RuntimeError(f"Gemini API failed: {str(e)}")

    if key is not None:
        _response_cache[key] = text
        while len(_response_cache) > CACHE_MAX_ENTRIES:
            _response_cache.popitem(last=False)
    return text


def investigate_issue(title: str, description: str, logs: str = "") -> dict:
    """
    Takes a GitHub issue and returns an investigation report.
    This powers Feature 1 — Issue Investigator.

    Reports evidence strength rather than a confidence percentage. A number
    like "85%" invites false precision: it reads as a calibrated probability
    when it is really a guess about how much the supplied logs support the
    conclusion. Three named levels say the same thing honestly.
    """
    prompt = f"""
    You are RepoSherlock — an expert AI engineering investigator.

    Analyse the following GitHub issue and produce an investigation report.

    ISSUE TITLE: {title}

    ISSUE DESCRIPTION: {description}

    LOGS / STACKTRACE:
    {logs if logs else "No logs provided"}

    ═══════════════════════════════════════════════
    EVIDENCE STRENGTH — choose one, by these rules
    ═══════════════════════════════════════════════

    strong    Logs, stacktrace and description all point to the same root
              cause. The conclusion is supported by direct evidence in the
              data provided.
    moderate  The description plus some supporting data point to the cause,
              but the logs are incomplete or only partly corroborate it.
    weak      Inference only. There is no direct evidence in the provided
              data; the conclusion rests on general knowledge of such systems.

    Judge only what you were given. If no logs were provided, the strength
    cannot be "strong".

    ═══════════════════════════════════════════════
    RESPONSE FORMAT
    ═══════════════════════════════════════════════

    Return ONLY a JSON object. No markdown, no backticks, no preamble.

    {{
      "root_cause": "detailed analysis of what is causing this issue",
      "evidence_strength": "strong | moderate | weak",
      "evidence_reason": "one line on why this strength level",
      "evidence": ["what in the logs or description supports the conclusion"],
      "suggested_fix": ["step 1", "step 2"],
      "prevention": ["how to stop this recurring"]
    }}

    "evidence", "suggested_fix" and "prevention" must each be an array of
    strings. "suggested_fix" should read as ordered, specific steps.
    """

    raw = ask_gemini(prompt, json_mode=True)
    parsed = _parse_review_json(raw)

    if parsed is None:
        # Backward-compatible shape: the UI renders a string as markdown.
        return {
            "title": title,
            "report": raw,
            "status": "investigated",
            "format": "markdown",
        }

    # Coerce the list fields: a single string here would render as one
    # character per bullet in the frontend.
    for field in ("evidence", "suggested_fix", "prevention"):
        value = parsed.get(field)
        if isinstance(value, str):
            parsed[field] = [value] if value.strip() else []
        elif not isinstance(value, list):
            parsed[field] = []
        else:
            parsed[field] = [str(v) for v in value if str(v).strip()]

    if parsed.get("evidence_strength") not in ("strong", "moderate", "weak"):
        parsed["evidence_strength"] = "weak"

    return {
        "title": title,
        "report": parsed,
        "status": "investigated",
        "format": "json",
    }


# Caps what reaches the model; both fetched and hand-pasted diffs pass here.
MAX_DIFF_CHARS = int(os.getenv("PR_MAX_DIFF_CHARS", "15000"))


def _render_checklist(checklist: dict) -> str:
    """Render the configured categories and checks as prompt text."""
    lines = []
    for category in checklist["categories"]:
        lines.append(f"    {category['name']}")
        for check in category["checks"]:
            note = ""
            if check.get("needs_full_repo"):
                note = (" (NOTE: may need full repo to verify — mark"
                        " NEEDS_FULL_REPO if you cannot confirm from diff alone)")
            lines.append(
                f"      - id: {check['id']}\n"
                f"        {check['name']} — {check['description']}{note}"
            )
        lines.append("")
    return "\n".join(lines)


def _render_limitations(checklist: dict) -> str:
    """List the checks a diff alone cannot settle, taken from the config."""
    limited = [
        f"    - {check['name']} ({check['description']})"
        for category in checklist["categories"]
        for check in category["checks"]
        if check.get("needs_full_repo")
    ]
    return "\n".join(limited) if limited else "    (none configured)"


def _parse_review_json(raw: str) -> dict | None:
    """
    Parse the model's reply as JSON, tolerating fenced output.

    Returns None when the reply is not usable JSON, so the caller can fall
    back to returning the raw text rather than failing the request.
    """
    text = raw.strip()
    if text.startswith("```"):
        text = re.sub(r"^```[a-zA-Z]*\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    # Some replies wrap the object in prose; take the outermost braces.
    if not text.startswith("{"):
        first, last = text.find("{"), text.rfind("}")
        if first == -1 or last <= first:
            return None
        text = text[first:last + 1]
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        return None
    return parsed if isinstance(parsed, dict) else None


VALID_CHECK_STATUSES = {
    "pass", "fail", "warning", "needs_full_repo", "not_applicable", "not_reported"
}


def _normalise_checks(parsed: dict, checklist: dict) -> list[dict]:
    """
    Rebuild the checks list from the config, keyed by id.

    The model occasionally shifts fields between keys — one reply came back
    with status=None and category="pass" — which would render as a garbage row.
    Identity fields (name, category, severity) come from the config, which is
    authoritative; only the model's judgement (status, evidence, message) is
    taken from the reply. A check the model skipped is reported as
    "not_reported" rather than quietly dropped or assumed to pass.
    """
    by_id = {}
    for entry in parsed.get("checks") or []:
        if isinstance(entry, dict) and entry.get("id"):
            by_id[entry["id"]] = entry

    normalised = []
    for category in checklist["categories"]:
        for check in category["checks"]:
            reply = by_id.get(check["id"], {})
            status = reply.get("status")
            if status not in VALID_CHECK_STATUSES:
                status = "not_reported"
            normalised.append({
                "id": check["id"],
                "name": check["name"],
                "category": category["name"],
                "severity": check["severity"],
                "status": status,
                "evidence": str(reply.get("evidence") or ""),
                # The model is told to leave a passing check's message empty;
                # fill in a stable phrase so the UI and comment do not show a
                # blank cell.
                "message": str(reply.get("message") or "").strip() or (
                    "No issue found" if status in ("pass", "not_applicable") else ""
                ),
            })
    return normalised


def analyse_pr(title: str, description: str, diff: str = "", files_changed: str = "") -> dict:
    """
    Takes a GitHub PR and returns a structured code review.
    This powers Feature 2 — PR Analyser.

    The checks come from app/config/pr_checklist.yml, not from this prompt, so
    adding or removing one is a config edit plus a restart. The reply is JSON
    rather than markdown so the UI can group, sort and highlight by severity
    instead of re-parsing prose.
    """
    if len(diff) > MAX_DIFF_CHARS:
        diff = diff[:MAX_DIFF_CHARS] + "\n\n... [TRUNCATED — diff too large for full review] ..."

    checklist = load_pr_checklist()

    prompt = f"""
    You are RepoSherlock — an expert AI code reviewer.

    Review the following Pull Request against the checklist below.
    Evaluate EVERY check. If a check fails, quote the specific line or pattern
    that triggered it in the "evidence" field.

    PR TITLE: {title}
    PR DESCRIPTION: {description}
    FILES CHANGED: {files_changed if files_changed else "Not provided"}
    CODE DIFF:
    {diff if diff else "No diff provided"}

    ═══════════════════════════════════════════════
    CHECKLIST — evaluate every item
    ═══════════════════════════════════════════════

{_render_checklist(checklist)}
    ═══════════════════════════════════════════════
    IMPORTANT LIMITATIONS — be honest about these
    ═══════════════════════════════════════════════

    You are reviewing ONLY the diff, not the full codebase. For these checks,
    if you cannot verify from the diff alone, use status "needs_full_repo":

{_render_limitations(checklist)}

    Do NOT guess or bluff on these. Say what you can see and what you cannot.

    ═══════════════════════════════════════════════
    RESPONSE FORMAT
    ═══════════════════════════════════════════════

    Return ONLY a JSON object. No markdown, no backticks, no preamble.

    {{
      "summary": "2-3 sentence summary of what this PR does and what needs attention",
      "overall_result": "APPROVE | APPROVE_WITH_SUGGESTIONS | REQUEST_CHANGES",
      "checks": [
        {{
          "id": "the id given in the checklist above",
          "status": "pass | fail | warning | needs_full_repo | not_applicable",
          "evidence": "specific line or pattern, or empty string",
          "message": "one line explanation"
        }}
      ],
      "critical_issues": ["detailed description of each failing Security or Bugs check"],
      "suggestions": ["specific improvement, with a code example where possible"],
      "evidence_strength": "strong | moderate | weak",
      "evidence_reason": "one line on how much of the change you could actually see"
    }}

    Include one entry in "checks" for every check in the checklist, using the
    exact id given.

    Do NOT repeat the check name, category or severity — the application fills
    those in from its own configuration, so echoing them only makes the reply
    longer and the review slower.

    For a check whose status is "pass" or "not_applicable", set both "message"
    and "evidence" to the empty string. Explaining that nothing was found adds
    output for no information; only a non-passing check needs a message.
    """

    raw = ask_gemini(prompt, json_mode=True)
    parsed = _parse_review_json(raw)

    if parsed is None:
        # Backward-compatible shape: the UI renders a string as markdown.
        return {
            "title": title,
            "review": raw,
            "status": "reviewed",
            "format": "markdown",
        }

    parsed["checks"] = _normalise_checks(parsed, checklist)

    return {
        "title": title,
        "review": parsed,
        "status": "reviewed",
        "format": "json",
    }


# Cosine score below which a chunk counts as unrelated, not merely unhelpful.
RELEVANCE_FLOOR = float(os.getenv("RAG_RELEVANCE_FLOOR", "0.15"))


COVERAGE_TO_STATUS = {
    "fully_covered": "answered",
    "partially_covered": "partial_match",
    "not_covered": "no_relevant_docs",
}


def _suggest_evidence_strength(chunks: list[dict]) -> str:
    """
    Strength implied by retrieval alone: how many usable passages there are
    and how well they scored.

    The model cannot see similarity scores, so left to itself it would be
    guessing at a rule stated in terms of them. This computes the mechanical
    part and passes it in; the model may still downgrade it after reading the
    passages, since "tangentially related" is a judgement about content.
    """
    if not chunks:
        return "weak"
    top = max(c["score"] for c in chunks)
    if len(chunks) >= 3 and top >= 0.30:
        return "strong"
    if len(chunks) >= 1 and top >= RELEVANCE_FLOOR:
        return "moderate"
    return "weak"


def ask_docs(question: str) -> dict:
    """
    This is RAG in action.

    Step 1: Find relevant chunks from uploaded docs
    Step 2: Send those chunks + question to Gemini
    Step 3: Gemini answers using YOUR docs as evidence

    Three outcomes, deliberately kept distinct, because collapsing them makes
    the tool look blind:

    - answered           the docs answer the question
    - partial_match      the docs cover the subject but not this question;
                         the reply says what IS covered and what is missing
    - no_relevant_docs   nothing retrieved clears RELEVANCE_FLOOR, so there is
                         nothing to reason over and Gemini is not called

    Sources are reported from Qdrant only. The model is not asked to cite,
    because a model-authored source list can name a document that was never
    retrieved, and there is no way to tell that apart from a real citation.
    """
    # Step 1 — Retrieve relevant chunks
    relevant_chunks = search_similar(question, top_k=5)

    if not relevant_chunks:
        return {
            "question": question,
            "answer": {
                "answer": "No documents uploaded yet. Please upload documents first.",
                "coverage": "not_covered",
                "coverage_detail": "The index is empty.",
                "evidence_strength": "weak",
                "evidence_reason": "No documents have been indexed.",
            },
            "sources": [],
            "status": "no_docs",
            "format": "json",
        }

    # Drop chunks that are not about the subject at all. Retrieval always
    # returns its top_k, so without this floor an unrelated question still
    # arrives with five confident-looking citations attached.
    usable = [c for c in relevant_chunks if c["score"] >= RELEVANCE_FLOOR]

    if not usable:
        best = max(c["score"] for c in relevant_chunks)
        return {
            "question": question,
            "answer": {
                "answer": (
                    "Nothing in the uploaded documents is related to this "
                    f"question. The closest passage scored {best:.2f} "
                    f"similarity, below the relevance floor of "
                    f"{RELEVANCE_FLOOR:.2f}, so there is no basis for an "
                    "answer here."
                ),
                "coverage": "not_covered",
                "coverage_detail": "The indexed documents do not cover this subject.",
                "evidence_strength": "weak",
                "evidence_reason": (
                    f"Best similarity {best:.2f} is below the floor of "
                    f"{RELEVANCE_FLOOR:.2f}."
                ),
            },
            "sources": relevant_chunks,
            "status": "no_relevant_docs",
            "format": "json",
        }

    # Step 2 — Build context from chunks
    context = "\n\n---\n\n".join([
        f"[Source: {chunk['source']}]\n{chunk['text']}"
        for chunk in usable
    ])

    # Retrieval facts, so the strength rule is applied to real numbers.
    scores = ", ".join(f"{c['source']} at {c['score']:.2f}" for c in usable)
    suggested = _suggest_evidence_strength(usable)

    # Step 3 — Ask Gemini with context
    prompt = f"""
    You are RepoSherlock — an AI documentation assistant.

    Answer the user's question using ONLY the documentation provided below.
    Do NOT make up information.

    Judge how well the documentation covers the question:

    fully_covered      the documentation answers the question
    partially_covered  the documentation covers this subject area but does
                       not contain enough detail to fully answer the question.
                       Do NOT say you found nothing. Structure the answer as:

                       **What the documentation establishes:**
                       - [specific facts the docs DO contain about this topic]

                       **What is missing from the documentation:**
                       - [the specific details needed but not found]

                       **What additional documentation would help:**
                       - [what source or document would fill the gap]

                       Be specific about what you found. "The documentation
                       describes record:a with the fields name and ipv4addr,
                       but contains no record:aaaa object and no ipv6addr
                       field" is far more useful than "the documentation lacks
                       specific examples".
    not_covered        the documentation is unrelated to the question

    Never describe a partially covered question as not covered. Finding
    related material and identifying the specific gap is the useful answer.

    ═══════════════════════════════════════════════
    EVIDENCE STRENGTH
    ═══════════════════════════════════════════════

    {len(usable)} passage(s) were retrieved: {scores}

    strong    3 or more relevant passages with high similarity
    moderate  1 to 2 relevant passages
    weak      the passages are only tangentially related to the question

    On those retrieval numbers the strength is "{suggested}". Use that unless
    the passages are only tangentially related to what was asked, in which
    case say "weak" and explain why in evidence_reason.

    DOCUMENTATION:
    {context}

    USER QUESTION: {question}

    ═══════════════════════════════════════════════
    RESPONSE FORMAT
    ═══════════════════════════════════════════════

    Return ONLY a JSON object. No backticks, no preamble.

    {{
      "answer": "the answer text; markdown formatting is allowed here",
      "coverage": "fully_covered | partially_covered | not_covered",
      "coverage_detail": "one line on what is present and what is missing",
      "evidence_strength": "strong | moderate | weak",
      "evidence_reason": "one line on why this strength level"
    }}

    Do NOT include a list of sources. The application reports the retrieved
    documents itself, from the search index.
    """

    raw = ask_gemini(prompt, json_mode=True)
    parsed = _parse_review_json(raw)

    if parsed is None:
        # Backward-compatible shape: the UI renders a string as markdown.
        return {
            "question": question,
            "answer": raw,
            "sources": usable,
            "status": "answered",
            "format": "markdown",
        }

    coverage = parsed.get("coverage")
    if coverage not in COVERAGE_TO_STATUS:
        coverage = "fully_covered"
        parsed["coverage"] = coverage
    if parsed.get("evidence_strength") not in ("strong", "moderate", "weak"):
        parsed["evidence_strength"] = suggested
    parsed["answer"] = str(parsed.get("answer") or "")

    return {
        "question": question,
        "answer": parsed,
        "sources": usable,
        "status": COVERAGE_TO_STATUS[coverage],
        "format": "json",
    }

TRIAGE_CATEGORIES = ("question", "bug", "enhancement")


def triage_issue(title: str, body: str) -> dict:
    """
    Classify an issue as question / bug / enhancement.

    An alternative to the workflows' keyword scoring, which is easy to fool:
    its bug list contains generic words like "issue" and "problem" that appear
    in almost every report, a question mark in the title outweighs a
    stacktrace, and anything unmatched defaults to bug.

    Optional by design — a caller that cannot reach this endpoint should fall
    back to keyword triage rather than fail.
    """
    prompt = f"""
    You are RepoSherlock — an engineering triage assistant.

    Classify the GitHub issue below into exactly one category:

    question     the author wants to know how to do something, or wants an
                 explanation. Nothing is broken.
    bug          something behaves incorrectly: an error, a crash, a wrong
                 result, a regression.
    enhancement  a request for behaviour that does not exist yet.

    Judge what the author wants, not the words they happened to use. A title
    ending in "?" can still be a bug report, and a report containing the word
    "issue" is not automatically a bug.

    ISSUE TITLE: {title}

    ISSUE BODY: {body if body else "(empty)"}

    Return ONLY a JSON object. No backticks, no preamble.

    {{
      "category": "question | bug | enhancement",
      "evidence": "one line quoting or describing what decided it",
      "evidence_strength": "strong | moderate | weak"
    }}

    evidence_strength describes how clear-cut the classification is:
    strong when the issue plainly states what it wants, weak when the text is
    too short or ambiguous to be sure.
    """

    raw = ask_gemini(prompt, json_mode=True)
    parsed = _parse_review_json(raw)

    if parsed is None:
        # Caller decides what to do; "weak" signals the classification is not
        # trustworthy rather than pretending to a category.
        return {
            "category": "bug",
            "evidence": "Could not parse the model response; defaulted to bug.",
            "evidence_strength": "weak",
            "format": "fallback",
        }

    if parsed.get("category") not in TRIAGE_CATEGORIES:
        parsed["category"] = "bug"
        parsed["evidence_strength"] = "weak"
    if parsed.get("evidence_strength") not in ("strong", "moderate", "weak"):
        parsed["evidence_strength"] = "weak"
    parsed["evidence"] = str(parsed.get("evidence") or "")
    parsed["format"] = "json"
    return parsed
