from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from app.services.gemini_service import analyse_pr

router = APIRouter(
    prefix="/analyse",
    tags=["PR Analyser"]
)


class PRRequest(BaseModel):
    title: str
    description: str
    diff: str = ""           # optional — the actual code diff
    files_changed: str = ""  # optional — list of files changed


# Sync def, not async def: analyse_pr blocks on a network call, so an async
# endpoint would stall the whole event loop. FastAPI runs sync endpoints in a
# threadpool, keeping concurrent requests responsive.
@router.post("/pr")
def analyse_pull_request(pr: PRRequest):
    """
    Takes a GitHub PR title, description, and optional diff.
    Returns a full AI code review report.
    """
    if not pr.title or not pr.description:
        raise HTTPException(
            status_code=400,
            detail="Title and description are required"
        )

    result = analyse_pr(
        title=pr.title,
        description=pr.description,
        diff=pr.diff,
        files_changed=pr.files_changed
    )

    return result
