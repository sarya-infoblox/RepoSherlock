"""Configuration loaded from YAML rather than baked into prompts."""

import pathlib
from functools import lru_cache
from typing import Any

import yaml

CHECKLIST_PATH = pathlib.Path(__file__).resolve().parent / "pr_checklist.yml"

_VALID_SEVERITIES = {"critical", "high", "medium", "low"}


@lru_cache(maxsize=1)
def load_pr_checklist() -> dict[str, Any]:
    """
    Parse and validate pr_checklist.yml, cached after the first read.

    Validation is deliberately strict and runs at import time via
    gemini_service: a typo here would otherwise surface as a prompt that
    silently omits checks, which is far harder to notice than a startup error.
    """
    if not CHECKLIST_PATH.exists():
        raise RuntimeError(
            f"PR checklist config missing: {CHECKLIST_PATH}. "
            "The PR Analyser cannot build its prompt without it."
        )

    try:
        data = yaml.safe_load(CHECKLIST_PATH.read_text())
    except yaml.YAMLError as exc:
        raise RuntimeError(f"PR checklist config is not valid YAML: {exc}") from exc

    if not isinstance(data, dict) or not isinstance(data.get("categories"), list):
        raise RuntimeError(
            f"{CHECKLIST_PATH} must contain a top-level 'categories' list."
        )

    seen_ids: set[str] = set()
    for category in data["categories"]:
        if not isinstance(category, dict) or not category.get("name"):
            raise RuntimeError(f"{CHECKLIST_PATH}: every category needs a 'name'.")
        checks = category.get("checks")
        if not isinstance(checks, list) or not checks:
            raise RuntimeError(
                f"{CHECKLIST_PATH}: category '{category['name']}' has no checks."
            )
        for check in checks:
            for field in ("id", "name", "description"):
                if not check.get(field):
                    raise RuntimeError(
                        f"{CHECKLIST_PATH}: a check in '{category['name']}' "
                        f"is missing '{field}'."
                    )
            # Duplicate ids would collide in the response, silently dropping a
            # check from the UI table.
            if check["id"] in seen_ids:
                raise RuntimeError(
                    f"{CHECKLIST_PATH}: duplicate check id '{check['id']}'."
                )
            seen_ids.add(check["id"])

            severity = check.get("severity", category.get("severity_default"))
            if severity not in _VALID_SEVERITIES:
                raise RuntimeError(
                    f"{CHECKLIST_PATH}: check '{check['id']}' has severity "
                    f"'{severity}'; expected one of {sorted(_VALID_SEVERITIES)}."
                )
            check["severity"] = severity

    return data


def checklist_check_count() -> int:
    """Total number of checks configured — used in tests and logging."""
    return sum(len(c["checks"]) for c in load_pr_checklist()["categories"])
