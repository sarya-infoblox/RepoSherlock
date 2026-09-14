import os

import requests
from dotenv import load_dotenv

load_dotenv()

GITHUB_TOKEN = os.getenv("GITHUB_TOKEN")
GITHUB_API = "https://api.github.com"

# Every call gets a timeout. Without one, requests waits forever, and a stalled
# GitHub connection would hang the worker thread indefinitely.
TIMEOUT = int(os.getenv("GITHUB_TIMEOUT", "30"))

# A big PR diff can run to megabytes. Sending that raw to Gemini blows the
# context window and costs a fortune, so cap it and tell the model it was cut.
GITHUB_FETCH_MAX_CHARS = int(os.getenv("GITHUB_MAX_DIFF_CHARS", "60000"))


def _headers():
    """
    GitHub API needs this header for authentication.
    Without token: 60 requests/hour
    With token: 5,000 requests/hour

    The Authorization header is omitted entirely when no token is configured.
    Sending "Bearer None" is not the same as sending nothing — GitHub rejects
    a malformed credential with 401 instead of serving public data anonymously.
    """
    headers = {"Accept": "application/vnd.github.v3+json"}
    if GITHUB_TOKEN:
        headers["Authorization"] = f"Bearer {GITHUB_TOKEN}"
    return headers


def has_token() -> bool:
    """Whether a token is configured. Post-back requires one; reads do not."""
    return bool(GITHUB_TOKEN)


def parse_github_url(url: str) -> dict:
    """
    Extracts owner, repo, type (issue/pr), and number from a GitHub URL.

    Examples:
    https://github.com/owner/repo/issues/42  → issue #42
    https://github.com/owner/repo/pull/7     → PR #7
    """
    # Drop ?query and #fragment first. Copying a link to a specific comment
    # yields ".../issues/42#issuecomment-123", and int("42#issuecomment-123")
    # would otherwise fail.
    url = url.split("#")[0].split("?")[0]
    parts = url.rstrip("/").split("/")

    try:
        # Find the host and work from there. Accepts www. and bare
        # "github.com/owner/repo" pasted without a scheme.
        gh_index = next(
            i for i, p in enumerate(parts)
            if p.lower() in ("github.com", "www.github.com")
        )
        owner = parts[gh_index + 1]
        repo = parts[gh_index + 2]

        item_type = None
        number = None

        if len(parts) > gh_index + 3:
            type_str = parts[gh_index + 3]
            if type_str in ["issues", "issue"]:
                item_type = "issue"
            elif type_str in ["pull", "pulls"]:
                item_type = "pr"

            if len(parts) > gh_index + 4:
                number = int(parts[gh_index + 4])

        return {
            "owner": owner,
            "repo": repo,
            "type": item_type,
            "number": number
        }
    except (ValueError, IndexError, StopIteration) as e:
        raise ValueError(f"Invalid GitHub URL: {url} — {str(e)}")


def fetch_issue(owner: str, repo: str, issue_number: int) -> dict:
    """
    Fetches a single GitHub issue with its comments.

    Returns title, body, labels, comments — everything
    RepoSherlock needs to investigate.
    """
    # Fetch the issue
    url = f"{GITHUB_API}/repos/{owner}/{repo}/issues/{issue_number}"
    response = requests.get(url, headers=_headers(), timeout=TIMEOUT)

    if response.status_code != 200:
        raise Exception(f"GitHub API error: {response.status_code} — {response.text}")

    issue = response.json()

    # Fetch comments
    comments_url = f"{url}/comments"
    comments_response = requests.get(comments_url, headers=_headers(), timeout=TIMEOUT)
    comments = []

    if comments_response.status_code == 200:
        for c in comments_response.json():
            comments.append({
                "author": c["user"]["login"],
                "body": c["body"],
                "created_at": c["created_at"]
            })

    return {
        "number": issue["number"],
        "title": issue["title"],
        "body": issue.get("body", ""),
        "state": issue["state"],
        "labels": [label["name"] for label in issue.get("labels", [])],
        "author": issue["user"]["login"],
        "created_at": issue["created_at"],
        "comments": comments,
        "url": issue["html_url"]
    }


def fetch_pr(owner: str, repo: str, pr_number: int) -> dict:
    """
    Fetches a PR with its diff.
    The diff is what makes the AI review actually useful.
    """
    # Fetch PR details
    url = f"{GITHUB_API}/repos/{owner}/{repo}/pulls/{pr_number}"
    response = requests.get(url, headers=_headers(), timeout=TIMEOUT)

    if response.status_code != 200:
        raise Exception(f"GitHub API error: {response.status_code} — {response.text}")

    pr = response.json()

    # Fetch the diff
    diff_response = requests.get(
        url,
        headers={**_headers(), "Accept": "application/vnd.github.v3.diff"},
        timeout=TIMEOUT,
    )
    diff = diff_response.text if diff_response.status_code == 200 else ""
    diff_truncated = len(diff) > GITHUB_FETCH_MAX_CHARS
    if diff_truncated:
        diff = (
            diff[:GITHUB_FETCH_MAX_CHARS]
            + f"\n\n[diff truncated at {GITHUB_FETCH_MAX_CHARS} characters —"
            " later files in this PR were not included]"
        )

    # Fetch changed files
    files_response = requests.get(f"{url}/files", headers=_headers(), timeout=TIMEOUT)
    files = []
    if files_response.status_code == 200:
        for f in files_response.json():
            files.append({
                "filename": f["filename"],
                "status": f["status"],  # added, modified, removed
                "additions": f["additions"],
                "deletions": f["deletions"]
            })

    commit_messages, review_comments = _fetch_pr_context(url)

    return {
        "number": pr["number"],
        "title": pr["title"],
        "body": pr.get("body", ""),
        "state": pr["state"],
        "author": pr["user"]["login"],
        "created_at": pr["created_at"],
        "diff": diff,
        "diff_truncated": diff_truncated,
        "files_changed": files,
        "commit_messages": commit_messages,
        "review_comments": review_comments,
        "url": pr["html_url"]
    }


# Enough to characterise a PR without flooding the prompt. GitHub pages at 30
# by default, which would silently drop most of a long-running branch.
_CONTEXT_PER_PAGE = 100
_MAX_COMMITS = 20
_MAX_COMMENTS = 30
_BODY_CHARS = 500


def _author_of(payload: dict) -> str:
    """Login, or a placeholder — `user` is null for a deleted account."""
    return (payload.get("user") or {}).get("login") or "unknown"


def _get_json(url: str) -> list:
    """GET a list endpoint, or an empty list.

    This is enrichment: a PR review must still happen when the commits
    endpoint is rate-limited, forbidden on a fork, or simply unreachable.
    """
    try:
        response = requests.get(
            url, headers=_headers(),
            params={"per_page": _CONTEXT_PER_PAGE}, timeout=TIMEOUT,
        )
        if response.status_code != 200:
            return []
        payload = response.json()
        return payload if isinstance(payload, list) else []
    except Exception:
        return []


def _fetch_pr_context(pr_url: str) -> tuple[list[dict], list[dict]]:
    """Commit messages and reviewer comments for a PR."""
    commits = [
        {"sha": c["sha"][:7],
         "message": str((c.get("commit") or {}).get("message") or "")[:_BODY_CHARS]}
        for c in _get_json(f"{pr_url}/commits")
        if c.get("sha")
    ][:_MAX_COMMITS]

    comments: list[dict] = []
    # Submitted reviews carry an overall verdict; /comments are the inline
    # notes against specific lines. Both are things a reviewer already said.
    for review in _get_json(f"{pr_url}/reviews"):
        if review.get("body"):
            comments.append({
                "author": _author_of(review),
                "state": review.get("state", ""),
                "body": str(review["body"])[:_BODY_CHARS],
            })
    for inline in _get_json(f"{pr_url}/comments"):
        if inline.get("body"):
            comments.append({
                "author": _author_of(inline),
                "body": str(inline["body"])[:_BODY_CHARS],
                "path": inline.get("path", ""),
                "line": inline.get("original_line") or inline.get("line") or "",
            })

    return commits, comments[:_MAX_COMMENTS]


def post_comment(owner: str, repo: str, issue_number: int, comment_body: str) -> dict:
    """
    Posts a comment back to a GitHub issue or PR.

    This is the post-back feature.
    Issues and PRs share the same comments API in GitHub.
    So this works for both.
    """
    if not GITHUB_TOKEN:
        raise Exception(
            "GITHUB_TOKEN is not set. Posting a comment requires a Personal "
            "Access Token with the 'repo' scope — add it to .env."
        )

    url = f"{GITHUB_API}/repos/{owner}/{repo}/issues/{issue_number}/comments"

    response = requests.post(
        url,
        headers=_headers(),
        json={"body": comment_body},
        timeout=TIMEOUT,
    )

    if response.status_code != 201:
        raise Exception(f"Failed to post comment: {response.status_code} — {response.text}")

    result = response.json()
    return {
        "comment_id": result["id"],
        "comment_url": result["html_url"],
        "status": "posted"
    }
