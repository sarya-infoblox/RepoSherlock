from fastapi import FastAPI, Request
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from fastapi.responses import HTMLResponse
from app.routers import investigator, pr_analyser, doc_assistant, github_integration
from app.services.error_handler import global_exception_handler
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
    return templates.TemplateResponse(request, "index.html")


@app.get("/health")
async def health():
    # github_token_configured moved here when GET /github/settings was removed:
    # the Settings tab still needs to show whether publishing will work.
    return {"status": "ok", "github_token_configured": has_token()}
