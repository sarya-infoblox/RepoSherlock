"""Deterministic PR checks.

A regex cannot judge whether a function does too much, but it can prove a
`ghp_` token is on line 42. Where a rule is decidable, running it here is
instant, free and not subject to the model's mood — and the result carries a
file and line number the model routinely gets wrong.

These rules only ever report what they *find*. Absence of a finding is not
evidence of absence, so a rule that fires nothing leaves its check to the AI.
"""

import re

from app.config import load_pr_checklist
from app.services.diff_parser import get_added_lines

# ─────────────────────────── shared filters ───────────────────────────

# A credential in a fixture is the point of the fixture.
_TEST_PATH_RE = re.compile(r"(?i)(^|[/_.-])(tests?|specs?|__tests__|fixtures?|mocks?)([/_.-]|$)")

# Sample config is meant to carry fake values.
_SAMPLE_FILE_RE = re.compile(r"(?i)\.(example|sample|template|dist)$|\.env\.(example|sample|template)")

_PLACEHOLDER_RE = re.compile(
    r"(?i)(placeholder|example|changeme|change_me|your[_-]?\w*|dummy|sample|redacted"
    r"|todo|fixme|xxx+|\*{3,}|<[^>]+>|\$\{|\{\{|(?<![\w])f['\"]|%s|\.\.\.)"
)

# A value read from the environment is the correct pattern, not a leak.
_ENV_LOOKUP_RE = re.compile(
    r"(?i)\b(os\.getenv|os\.environ|process\.env|System\.getenv|dotenv|config\[|settings\.)"
)

_CONFIG_EXT_RE = re.compile(
    r"(?i)\.(env|ya?ml|json|ini|cfg|conf|toml|properties|xml|tfvars)$|(^|/)\.env"
)


def _is_test_file(filename: str) -> bool:
    return bool(_TEST_PATH_RE.search(filename)) or "spec" in filename.lower()


def _is_sample_file(filename: str) -> bool:
    return bool(_SAMPLE_FILE_RE.search(filename))


def _is_config_file(filename: str) -> bool:
    return bool(_CONFIG_EXT_RE.search(filename))


def _mask(value: str) -> str:
    """Show enough to locate the secret, not enough to use it."""
    value = value.strip()
    return f"{value[:4]}****" if len(value) > 4 else "****"


def _comment_body(line: str) -> str | None:
    """Text after a leading # or // marker, or None if not a comment line."""
    stripped = line.strip()
    if stripped.startswith("#"):
        return stripped.lstrip("#").strip()
    if stripped.startswith("//"):
        return stripped.lstrip("/").strip()
    return None


# ─────────────────────────── secrets ───────────────────────────

_SECRET_ASSIGN_RE = re.compile(
    r"""(?ix)
    (?P<key>[A-Za-z0-9_.]*
       (?:passwords?|passwd|pwd|api[_-]?keys?|access[_-]?key|secret[_-]?key
         |auth[_-]?token|client[_-]?secret|private[_-]?key|tokens?|secrets?)
       [A-Za-z0-9_]*)
    ["']?\s*[:=]>?\s*
    (?P<q>['"])(?P<value>[^'"]{4,})(?P=q)
    """
)

_VENDOR_TOKEN_RES = (
    ("GitHub token", re.compile(r"\b(?:ghp_|github_pat_|gho_|ghs_|ghu_)[A-Za-z0-9_]{8,}")),
    ("AWS access key", re.compile(r"\bAKIA[0-9A-Z]{12,}\b")),
    ("Slack token", re.compile(r"\bxox[abprs]-[A-Za-z0-9-]{10,}")),
)

_PRIVATE_KEY_RE = re.compile(
    r"-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----"
)

_BEARER_RE = re.compile(
    r"""(?ix) (?P<q>['"]) \s* (?:Bearer|Basic) \s+
        (?P<value>[A-Za-z0-9\-._~+/]{8,}={0,2}) \s* (?P=q)"""
)


def check_hardcoded_secrets(diff: str) -> list[dict]:
    """Credentials embedded in added lines, with the value masked."""
    findings = []
    for filename, number, content in get_added_lines(diff):
        if _is_test_file(filename) or _is_sample_file(filename):
            continue
        if _PLACEHOLDER_RE.search(content) or _ENV_LOOKUP_RE.search(content):
            continue

        hit = None
        if _PRIVATE_KEY_RE.search(content):
            hit = ("Private key block", "-----BEGIN PRIVATE KEY-----")
        if hit is None:
            for label, pattern in _VENDOR_TOKEN_RES:
                match = pattern.search(content)
                if match:
                    hit = (label, _mask(match.group(0)))
                    break
        if hit is None:
            match = _BEARER_RE.search(content)
            if match:
                hit = ("Authorization header", _mask(match.group("value")))
        if hit is None:
            match = _SECRET_ASSIGN_RE.search(content)
            if match:
                hit = (match.group("key"), _mask(match.group("value")))

        if hit:
            label, masked = hit
            findings.append({
                "filename": filename,
                "line_number": number,
                "evidence": f"{filename}:{number} — {label} = {masked}",
                "message": f"Hardcoded {label} committed in source. Move it to an environment variable.",
                "suggested_fix": "Move credential to environment variable or secrets manager",
                "config_file": _is_config_file(filename),
            })
    return findings


# ─────────────────────────── debug statements ───────────────────────────

_DEBUG_RES = (
    (re.compile(r"(?<!logger\.)(?<!log\.)\bprint\s*\("), "print()"),
    (re.compile(r"\bconsole\.(log|debug|warn|error)\s*\("), "console statement"),
    (re.compile(r"^\s*debugger\s*;?\s*$"), "debugger"),
    (re.compile(r"\bpdb\.set_trace\s*\(|\bbreakpoint\s*\(\s*\)"), "breakpoint"),
    (re.compile(r"\bSystem\.out\.print(ln)?\s*\("), "System.out.println"),
)


def check_debug_statements(diff: str) -> list[dict]:
    findings = []
    for filename, number, content in get_added_lines(diff):
        if _is_test_file(filename):
            continue
        if _comment_body(content) is not None:
            continue  # a commented-out print is commented-out code, not a debug statement
        for pattern, label in _DEBUG_RES:
            if pattern.search(content):
                findings.append({
                    "filename": filename,
                    "line_number": number,
                    "evidence": f"{filename}:{number} — {content.strip()[:120]}",
                    "message": f"Debug statement ({label}) left in production code.",
                    "suggested_fix": "Remove debug statement before merging",
                })
                break
    return findings


# ─────────────────────────── missing timeout ───────────────────────────

_HTTP_CALL_RE = re.compile(
    r"\brequests\.(get|post|put|delete|patch|request|head|options)\s*\("
)

# A call split across lines puts the timeout below the opening paren, so a
# same-line-only test would flag every well-written multi-line call.
_TIMEOUT_LOOKAHEAD = 3


def check_missing_timeout(diff: str) -> list[dict]:
    findings = []
    added = get_added_lines(diff)
    for index, (filename, number, content) in enumerate(added):
        if _is_test_file(filename):
            continue
        match = _HTTP_CALL_RE.search(content)
        if not match:
            continue
        window = [content]
        for follower in added[index + 1: index + 1 + _TIMEOUT_LOOKAHEAD]:
            if follower[0] != filename:
                break
            window.append(follower[2])
        if any("timeout" in line.lower() for line in window):
            continue
        findings.append({
            "filename": filename,
            "line_number": number,
            "evidence": f"{filename}:{number} — requests.{match.group(1)}(...)",
            "message": (
                f"requests.{match.group(1)}() has no timeout — a hung server "
                f"blocks the caller indefinitely."
            ),
            "suggested_fix": (
                f"Add a timeout, e.g. requests.{match.group(1)}(url, timeout=30)"
            ),
        })
    return findings


# ─────────────────────────── PR size ───────────────────────────

def check_pr_size(additions: int, deletions: int, files_count: int) -> dict | None:
    total = additions + deletions
    if total > 1000:
        return {"status": "fail",
                "message": f"Very large PR — {total} changed lines across {files_count} file(s). Split it up."}
    if files_count > 40:
        return {"status": "fail",
                "message": f"Very large PR — {files_count} files changed. Split it up."}
    if total > 500:
        return {"status": "warning",
                "message": f"Large PR — {total} changed lines across {files_count} file(s). Consider splitting."}
    if files_count > 20:
        return {"status": "warning",
                "message": f"Large PR — {files_count} files changed. Consider splitting."}
    return None


# ─────────────────────────── commented-out code ───────────────────────────

_CODE_KEYWORD_RE = re.compile(
    r"^(def|class|if|elif|else|for|while|return|import|from|try|except|finally"
    r"|with|function|const|let|var|public|private|async|await|switch|case)\b"
)
_ASSIGNMENT_RE = re.compile(r"^[A-Za-z_$][\w.$\[\]'\"]*\s*(=|\+=|-=|:=)\s*\S")
_CALL_RE = re.compile(r"^[A-Za-z_$][\w.$]*\s*\(.*\)\s*;?$")


def _looks_like_code(text: str) -> bool:
    """Tell `# return the parsed value` (prose) from `# return value` (code).

    A comment that merely starts with a keyword is usually English, so a
    keyword alone is not enough — it has to carry syntax too.
    """
    if not text:
        return False
    if _ASSIGNMENT_RE.match(text) or _CALL_RE.match(text):
        return True
    if not _CODE_KEYWORD_RE.match(text):
        return False
    return (
        text.endswith((":", ";", "{", "}", ")", ","))
        or "(" in text
        or re.search(r"(==|!=|<=|>=|=>|->|\bimport\b)", text) is not None
    )


def check_commented_code(diff: str) -> list[dict]:
    findings = []
    for filename, number, content in get_added_lines(diff):
        body = _comment_body(content)
        if body is None or not _looks_like_code(body):
            continue
        findings.append({
            "filename": filename,
            "line_number": number,
            "evidence": f"{filename}:{number} — {content.strip()[:120]}",
            "message": "Commented-out code added. Delete it; version control remembers.",
            "suggested_fix": "Remove commented-out code or convert to a TODO with ticket reference",
        })
    return findings


# ─────────────────────────── aggregation ───────────────────────────

# Which checklist id each rule reports against. Secrets split by file type:
# the checklist distinguishes credentials in source from credentials in
# committed config, and reporting both for one finding double-counts it.
SECRET_ID_CODE = "security_hardcoded_secrets"
SECRET_ID_CONFIG = "hygiene_committed_secrets"
DEBUG_ID = "quality_debug_statements"
TIMEOUT_ID = "errors_missing_timeout"
SIZE_ID = "hygiene_pr_too_large"
COMMENTED_ID = "hygiene_commented_code"


def _checklist_index() -> dict[str, dict]:
    """id -> {name, category, severity} from the config."""
    index = {}
    for category in load_pr_checklist()["categories"]:
        for check in category["checks"]:
            index[check["id"]] = {
                "name": check["name"],
                "category": category["name"],
                "severity": check["severity"],
            }
    return index


def _to_check(check_id: str, status: str, findings: list[dict], index: dict) -> dict | None:
    meta = index.get(check_id)
    if meta is None:
        # The rule targets an id that has been renamed or removed from the
        # config. Dropping it is better than inventing a row the UI cannot
        # group; the AI still evaluates whatever the config does contain.
        return None
    return {
        "id": check_id,
        "name": meta["name"],
        "category": meta["category"],
        "severity": meta["severity"],
        "status": status,
        "evidence": "; ".join(f["evidence"] for f in findings[:5]),
        "message": findings[0]["message"] + (
            f" ({len(findings)} occurrences)" if len(findings) > 1 else ""
        ),
        "suggested_fix": findings[0].get("suggested_fix", ""),
        "source": "deterministic",
    }


def run_all_deterministic(
    diff: str,
    additions: int = 0,
    deletions: int = 0,
    files_changed: list[str] | None = None,
) -> list[dict]:
    """Run every deterministic rule and return findings shaped like AI checks."""
    index = _checklist_index()
    checks: list[dict] = []

    secrets = check_hardcoded_secrets(diff)
    in_code = [f for f in secrets if not f["config_file"]]
    in_config = [f for f in secrets if f["config_file"]]
    if in_code:
        checks.append(_to_check(SECRET_ID_CODE, "fail", in_code, index))
    if in_config:
        checks.append(_to_check(SECRET_ID_CONFIG, "fail", in_config, index))

    for check_id, findings in (
        (DEBUG_ID, check_debug_statements(diff)),
        (TIMEOUT_ID, check_missing_timeout(diff)),
        (COMMENTED_ID, check_commented_code(diff)),
    ):
        if findings:
            checks.append(_to_check(check_id, "fail", findings, index))

    size = check_pr_size(additions, deletions, len(files_changed or []))
    if size:
        checks.append(_to_check(
            SIZE_ID, size["status"],
            [{"evidence": f"{additions} additions, {deletions} deletions, "
                          f"{len(files_changed or [])} files",
              "message": size["message"],
              "suggested_fix": "Consider splitting into smaller focused PRs"}],
            index,
        ))

    return [c for c in checks if c is not None]
