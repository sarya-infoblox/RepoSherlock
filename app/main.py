import hashlib
import os
import pathlib
import time

from fastapi import FastAPI, Request
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from fastapi.responses import HTMLResponse
from app.routers import investigator, pr_analyser, knowledge, github_integration
from app.services.error_handler import global_exception_handler
from app.services.ai_service import (
    cache_stats,
    clear_cache,
    timing_reset,
    timing_snapshot,
)

app = FastAPI(
    title="RepoSherlock",
    description="AI-powered investigation for GitHub repos, issues and PRs",
    version="1.0.0"
)

# Return clean JSON for unhandled errors instead of a bare 500 / traceback
app.add_exception_handler(Exception, global_exception_handler)


@app.middleware("http")
async def add_server_timing(request: Request, call_next):
    """
    Report where a request's time went, via the Server-Timing header.

    The model call dominates and its latency varies by more than an order of
    magnitude, so a slow response is ambiguous without the split: this makes
    "the API took 28s" distinguishable from "the app is slow" without
    reproducing anything.
    """
    bucket = timing_reset()
    started = time.perf_counter()
    response = await call_next(request)
    total_ms = (time.perf_counter() - started) * 1000
    # Read the same dict the handler mutated, not whatever this context holds.
    model = timing_snapshot(bucket)
    response.headers["Server-Timing"] = (
        f"total;dur={total_ms:.1f}, "
        f"model;dur={model['model_ms']:.1f}, "
        f"app;dur={max(total_ms - model['model_ms'], 0):.1f}"
    )
    response.headers["X-Model-Calls"] = str(model["model_calls"])
    response.headers["X-Model-Cache-Hits"] = str(model["cache_hits"])
    return response

# Serve static files (CSS, JS)
app.mount("/static", StaticFiles(directory="frontend/static"), name="static")

# HTML templates
templates = Jinja2Templates(directory="frontend/templates")

STATIC_DIR = pathlib.Path("frontend/static")


def _asset_version() -> str:
    """
    Fingerprint of the static assets, appended to their URLs.

    Without it the browser keeps serving a cached app.js against a freshly
    rebuilt backend. That combination is quietly wrong rather than broken:
    an older app.js had no branch for structured JSON, so a report object
    fell through to the markdown renderer and displayed "[object Object]".
    """
    # Hash the contents, not the mtimes: COPY resets mtimes on every image
    # build, so an mtime-based version would change the URL on rebuilds where
    # the assets are byte-identical, discarding a valid cache for nothing.
    digest = hashlib.sha256()
    for name in sorted(("app.js", "style.css")):
        path = STATIC_DIR / name
        if path.exists():
            digest.update(path.read_bytes())
    return digest.hexdigest()[:12]

# Register API routers
app.include_router(investigator.router)
app.include_router(pr_analyser.router)
app.include_router(knowledge.router)
app.include_router(knowledge.settings_router)
app.include_router(github_integration.router)


@app.get("/", response_class=HTMLResponse)
async def home(request: Request):
    # Starlette >= 0.29 takes request as the first argument; the older
    # TemplateResponse("name", {"request": request}) form now reads the dict
    # as the template name and fails with "unhashable type: 'dict'".
    return templates.TemplateResponse(
        request, "index.html", {"asset_version": _asset_version()}
    )


# Sync, not async: this probes the embedder, Qdrant and the model, and the
# model call can take the full GEMINI_TIMEOUT. On the event loop that stalls
# every concurrent request for the duration; FastAPI runs a sync endpoint in
# the threadpool instead.
@app.get("/diagnostics")
def diagnostics():
    """
    Probe each layer so a slow session can be attributed without guesswork.

    Runs a one-token model call, an embedding, and a vector search, and
    reports each in milliseconds. A one-token reply has no meaningful
    generation cost, so whatever it takes is round-trip latency.
    """
    from app.llm import get_llm_name
    from app.services.ai_service import ask_llm, clear_cache as _clear
    from app.services.vector_service import embedder, get_collection_info, search_similar

    out = {}

    t = time.perf_counter()
    try:
        embedder.encode("latency probe")
        out["embed_ms"] = round((time.perf_counter() - t) * 1000, 1)
    except Exception as exc:
        out["embed_error"] = str(exc)[:200]

    t = time.perf_counter()
    try:
        search_similar("latency probe", top_k=5)
        out["vector_search_ms"] = round((time.perf_counter() - t) * 1000, 1)
    except Exception as exc:
        out["vector_search_error"] = str(exc)[:200]

    # Bypass the cache, or the probe measures a dict lookup.
    t = time.perf_counter()
    try:
        ask_llm(f"Reply with the single word OK. probe={time.time()}")
        out["model_roundtrip_ms"] = round((time.perf_counter() - t) * 1000, 1)
    except Exception as exc:
        out["model_error"] = str(exc)[:200]

    out["model"] = get_llm_name()
    out["vector_db"] = get_collection_info()
    out["response_cache"] = cache_stats()

    probe = out.get("model_roundtrip_ms")
    if probe is None:
        out["verdict"] = "model call failed — see model_error"
    elif probe > 10000:
        out["verdict"] = (
            f"the Gemini API is slow right now ({probe/1000:.1f}s for a one-token "
            "reply). Nothing local will fix this; try a different GEMINI_MODEL."
        )
    elif probe > 4000:
        out["verdict"] = f"the Gemini API is sluggish ({probe/1000:.1f}s for one token)."
    else:
        out["verdict"] = f"all layers healthy (model round trip {probe:.0f} ms)."
    return out


@app.post("/cache/clear")
async def cache_clear():
    """Drop cached model responses, so a repeated question is re-answered."""
    return {"cleared": clear_cache(), **cache_stats()}


@app.get("/health")
async def health():
    return {
        "status": "ok",
        "response_cache": cache_stats(),
    }
