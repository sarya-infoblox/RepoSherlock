"""Parse unified diffs into structured file changes.

Deterministic checks need to know *where* a pattern appeared, not just that
it appeared somewhere in the blob. Line numbers come from the hunk headers.
"""

import re

# @@ -old_start,old_count +new_start,new_count @@
_HUNK_RE = re.compile(r"^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@")


def parse_diff(diff: str) -> list[dict]:
    """
    Parse a unified diff into per-file added and removed lines.

    Returns a list of:
        {"filename": str,
         "added_lines":   [{"number": int, "content": str}, ...],
         "removed_lines": [{"number": int, "content": str}, ...]}

    "number" is the line number in the new file for additions and in the old
    file for removals.
    """
    files: list[dict] = []
    current: dict | None = None
    new_line = old_line = 0

    # Inside a hunk an added line of C++ or Markdown can legitimately read
    # "+++ x", so `+++ ` alone is not proof of a file header. A header is a
    # `--- ` line immediately followed by a `+++ ` line, which content cannot
    # imitate without the removal and addition lining up exactly.
    in_hunk = False
    lines = (diff or "").splitlines()

    for position, raw in enumerate(lines):
        if raw.startswith("diff --git"):
            current, in_hunk = None, False
            continue

        following = lines[position + 1] if position + 1 < len(lines) else ""
        is_header_pair = raw.startswith("--- ") and following.startswith("+++ ")
        if is_header_pair:
            in_hunk = False
            continue

        if not in_hunk and raw.startswith("+++ "):
            name = raw[4:].split("\t")[0].strip()
            if name.startswith("b/"):
                name = name[2:]
            if name == "/dev/null":
                current = None  # file deleted; nothing added to scan
            else:
                current = {"filename": name, "added_lines": [], "removed_lines": []}
                files.append(current)
            continue

        hunk = _HUNK_RE.match(raw)
        if hunk:
            old_line, new_line = int(hunk.group(1)), int(hunk.group(2))
            in_hunk = True
            continue

        if not in_hunk or current is None:
            continue

        if raw.startswith("+"):
            current["added_lines"].append({"number": new_line, "content": raw[1:]})
            new_line += 1
        elif raw.startswith("-"):
            current["removed_lines"].append({"number": old_line, "content": raw[1:]})
            old_line += 1
        elif raw.startswith("\\"):
            continue  # "\ No newline at end of file" belongs to neither side
        else:
            new_line += 1
            old_line += 1

    return files


def get_added_lines(diff: str) -> list[tuple[str, int, str]]:
    """Every added line as (filename, line_number, content)."""
    return [
        (entry["filename"], line["number"], line["content"])
        for entry in parse_diff(diff)
        for line in entry["added_lines"]
    ]


def get_changed_filenames(diff: str) -> list[str]:
    """Filenames touched by the diff, in the order they appear."""
    seen, names = set(), []
    for entry in parse_diff(diff):
        if entry["filename"] not in seen:
            seen.add(entry["filename"])
            names.append(entry["filename"])
    return names


def count_changes(diff: str) -> tuple[int, int]:
    """(additions, deletions) counted from parsed hunks.

    Counting `diff.count("\\n+")` instead would also count the `+++` file
    headers, inflating every PR by one line per file.
    """
    parsed = parse_diff(diff)
    return (
        sum(len(e["added_lines"]) for e in parsed),
        sum(len(e["removed_lines"]) for e in parsed),
    )
