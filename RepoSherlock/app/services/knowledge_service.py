"""Optional domain-documentation retrieval.

Everything here is additive. PR review and issue investigation must produce a
complete result with this module returning nothing — whether that is because
the toggle is off, Qdrant is down, or no document matched. A retrieval failure
is not a review failure, so nothing in here raises.
"""

import os

# Set by POST /settings/knowledge. None means "no runtime override, read the
# environment" — so a restart falls back to whatever .env says.
_override: bool | None = None


def is_knowledge_enabled() -> bool:
    if _override is not None:
        return _override
    return os.getenv("KNOWLEDGE_ENABLED", "off").lower() == "on"


def set_knowledge_enabled(enabled: bool) -> None:
    """Flip the toggle for this process only."""
    global _override
    _override = bool(enabled)


def get_domain_context(query: str, top_k: int = 3, min_score: float = 0.25) -> list[dict]:
    """
    Chunks relevant to `query`, or an empty list.

    Never raises and never blocks the caller. vector_service is imported here
    rather than at module scope so that a deployment with the toggle off — or
    with the RAG code deleted outright — never loads the embedding model.
    """
    if not is_knowledge_enabled():
        return []
    try:
        from app.services.vector_service import search_similar

        chunks = search_similar(query, top_k=top_k)
        return [c for c in chunks if c.get("score", 0) >= min_score]
    except Exception:
        # Qdrant unreachable, collection missing, model unavailable — the
        # caller gets a review without domain context rather than an error.
        return []


def format_domain_context(chunks: list[dict]) -> str:
    """Render chunks as a prompt section. Empty string when there is nothing."""
    if not chunks:
        return ""
    context = "\n\n---\n\n".join(
        f"[Source: {c['source']}]\n{c['text']}" for c in chunks
    )
    return f"""

    RELEVANT DOMAIN DOCUMENTATION (use to enhance your analysis):
    {context}

    Use this documentation to enhance your review. If the documentation
    reveals known limitations, expected behavior, documented conventions,
    or API version requirements, mention them.
    But ALWAYS provide a full analysis regardless of documentation.
    Do NOT say "not found in documentation" or "no relevant documents."
    The documentation is supplementary, not your primary source.
"""


def docs_used(chunks: list[dict]) -> list[dict]:
    """Provenance for the response body: which documents were consulted."""
    seen, out = set(), []
    for chunk in chunks:
        source = chunk.get("source")
        if source and source not in seen:
            seen.add(source)
            out.append({"source": source, "score": round(chunk.get("score", 0), 3)})
    return out
