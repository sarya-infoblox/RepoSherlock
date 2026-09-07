from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from app.services.gemini_service import investigate_issue

router = APIRouter(
    prefix="/investigate",
    tags=["Issue Investigator"]
)

# This defines what the user sends to us
class IssueRequest(BaseModel):
    title: str
    description: str
    logs: str = ""  # optional

# This is the API endpoint
@router.post("/issue")
def investigate_github_issue(issue: IssueRequest):
    """
    Takes a GitHub issue title, description and optional logs.
    Returns a full AI investigation report.
    """
    if not issue.title or not issue.description:
        raise HTTPException(
            status_code=400,
            detail="Title and description are required"
        )
    
    result = investigate_issue(
        title=issue.title,
        description=issue.description,
        logs=issue.logs
    )
    
    return result