import hashlib
import pathlib

from fastapi import FastAPI, Request
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from fastapi.responses import HTMLResponse
from app.routers import investigator, pr_analyser, doc_assistant, github_integration
from app.services.error_handler import global_exception_handler
from app.services.gemini_service import cache_stats, clear_cache
from app.services.github_service import has_token

app = FastAPI(
    title="RepoSherlock",
    description="AI-powered investigation for GitHub repos, issues and PRs",
    version="1.0.0"
)

# Return clean JSON for unhandled errors instead of a bare 500 / traceback
app.add_exception_handler(Exception, global_exception_handler)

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
app.include_router(doc_assistant.router)
app.include_router(github_integration.router)


@app.get("/", response_class=HTMLResponse)
async def home(request: Request):
    # Starlette >= 0.29 takes request as the first argument; the older
    # TemplateResponse("name", {"request": request}) form now reads the dict
    # as the template name and fails with "unhashable type: 'dict'".
    return templates.TemplateResponse(
        request, "index.html", {"asset_version": _asset_version()}
    )


@app.post("/cache/clear")
async def cache_clear():
    """Drop cached model responses, so a repeated question is re-answered."""
    return {"cleared": clear_cache(), **cache_stats()}


@app.get("/health")
async def health():
    # github_token_configured moved here when GET /github/settings was removed:
    # the Settings tab still needs to show whether publishing will work.
    return {
        "status": "ok",
        "github_token_configured": has_token(),
        "response_cache": cache_stats(),
    }
