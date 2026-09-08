import os

from dotenv import load_dotenv

import google.generativeai as genai

from app.services.vector_service import search_similar

load_dotenv()

# Configure Gemini.
# transport="rest" because the bundled grpc CA store cannot verify the
# Google API chain on this network — grpc retries the failed TLS handshake
# forever and the request never returns.
genai.configure(
    api_key=os.getenv("GEMINI_API_KEY"),
    transport="rest",
)

# Fast and free tier friendly. Override with GEMINI_MODEL in .env.
MODEL_NAME = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
REQUEST_TIMEOUT = int(os.getenv("GEMINI_TIMEOUT", "120"))

model = genai.GenerativeModel(MODEL_NAME)

def ask_gemini(prompt: str) -> str:
    """
    Send a prompt to Gemini and get a response back.
    This is the core function everything else will use.
    """
    try:
        response = model.generate_content(
            prompt,
            request_options={"timeout": REQUEST_TIMEOUT},
        )
        return response.text
    except Exception as e:
        return f"Gemini error: {str(e)}"


def investigate_issue(title: str, description: str, logs: str = "") -> dict:
    """
    Takes a GitHub issue and returns an investigation report.
    This powers Feature 1 — Issue Investigator.
    """
    prompt = f"""
    You are RepoSherlock — an expert AI engineering investigator.
    
    Analyse the following GitHub issue and provide a structured investigation report.
    
    ISSUE TITLE: {title}
    
    ISSUE DESCRIPTION: {description}
    
    LOGS / STACKTRACE:
    {logs if logs else "No logs provided"}
    
    Respond in this exact format:
    
    ## Root Cause
    [Your analysis of what is causing this issue]
    
    ## Confidence Score
    [A percentage like 85% with a one line reason]
    
    ## Evidence
    [Bullet points of what in the logs/description supports your conclusion]
    
    ## Suggested Fix
    [Step by step fix, be specific]
    
    ## Prevention
    [How to prevent this in future]
    """
    
    result = ask_gemini(prompt)
    
    return {
        "title": title,
        "report": result,
        "status": "investigated"
    }

def analyse_pr(title: str, description: str, diff: str = "", files_changed: str = "") -> dict:
    """
    Takes a GitHub PR and returns a structured code review.
    This powers Feature 2 — PR Analyser.
    """
    prompt = f"""
    You are RepoSherlock — an expert AI code reviewer and engineering investigator.

    Review the following GitHub Pull Request thoroughly and provide a structured review report.

    PR TITLE: {title}

    PR DESCRIPTION: {description}

    FILES CHANGED:
    {files_changed if files_changed else "Not provided"}

    CODE DIFF:
    {diff if diff else "No diff provided"}

    Respond in this exact format:

    ## PR Summary
    [2-3 lines summarising what this PR does]

    ## Overall Recommendation
    [One of: ✅ APPROVE / ⚠️ APPROVE WITH SUGGESTIONS / ❌ REQUEST CHANGES]
    [One line reason]

    ## Confidence Score
    [Percentage with one line reason]

    ## Bugs Found
    [Bullet points — be specific with line references if diff is provided, or "None found"]

    ## Security Issues
    [Bullet points — or "None found"]

    ## Performance Concerns
    [Bullet points — or "None found"]

    ## Missing Tests
    [What tests should be added — or "Coverage looks adequate"]

    ## Code Quality
    [Comments on structure, naming, readability]

    ## Suggestions
    [Specific improvements the author should consider]
    """

    result = ask_gemini(prompt)

    return {
        "title": title,
        "review": result,
        "status": "reviewed"
    }


# Below this cosine score a retrieved chunk is treated as unrelated rather
# than merely unhelpful. Measured on the sample corpus: an answerable question
# scored 0.32, a same-topic-but-unanswerable one 0.27, and a question about an
# entirely different subject 0.07 / -0.01. Tune with RAG_RELEVANCE_FLOOR.
RELEVANCE_FLOOR = float(os.getenv("RAG_RELEVANCE_FLOOR", "0.15"))


def ask_docs(question: str) -> dict:
    """
    This is RAG in action.

    Step 1: Find relevant chunks from uploaded docs
    Step 2: Send those chunks + question to Gemini
    Step 3: Gemini answers using YOUR docs as evidence

    Three outcomes, deliberately kept distinct, because collapsing them makes
    the tool look blind:

    - answered           the docs answer the question
    - partial_match      the docs cover the subject but not this question;
                         the reply says what IS covered and what is missing
    - no_relevant_docs   nothing retrieved clears RELEVANCE_FLOOR, so there is
                         nothing to reason over and Gemini is not called
    """
    # Step 1 — Retrieve relevant chunks
    relevant_chunks = search_similar(question, top_k=5)

    if not relevant_chunks:
        return {
            "question": question,
            "answer": "No documents uploaded yet. Please upload documents first.",
            "sources": [],
            "status": "no_docs"
        }

    # Drop chunks that are not about the subject at all. Retrieval always
    # returns its top_k, so without this floor an unrelated question still
    # arrives with five confident-looking citations attached.
    usable = [c for c in relevant_chunks if c["score"] >= RELEVANCE_FLOOR]

    if not usable:
        best = max(c["score"] for c in relevant_chunks)
        return {
            "question": question,
            "answer": (
                "## Answer\n"
                "Nothing in the uploaded documents is related to this question. "
                "The closest passage scored "
                f"{best:.2f} similarity, which is below the relevance floor of "
                f"{RELEVANCE_FLOOR:.2f}, so there is no basis for an answer here.\n\n"
                "## Sources Used\n"
                "None — no passage was relevant enough to cite.\n\n"
                "## Confidence\n"
                "High — the corpus does not cover this subject."
            ),
            "sources": relevant_chunks,
            "status": "no_relevant_docs"
        }

    # Step 2 — Build context from chunks
    context = "\n\n---\n\n".join([
        f"[Source: {chunk['source']}]\n{chunk['text']}"
        for chunk in usable
    ])

    # Step 3 — Ask Gemini with context
    prompt = f"""
    You are RepoSherlock — an AI documentation assistant.

    Answer the user's question using ONLY the documentation provided below.
    Do NOT make up information. Always cite which document you used.

    Judge how well the documentation covers the question, and answer in the
    matching way:

    1. FULLY COVERED — the documentation answers the question. Answer it.

    2. PARTIALLY COVERED — the documentation is about this subject but does
       not answer this specific question. Do NOT say you found nothing. Say
       what the documentation DOES cover, then state plainly what is missing.
       For example: "The documentation explains how to create a DNS A record
       via the WAPI using curl and JSON, but it contains no information about
       doing this with Terraform."

    3. NOT COVERED — the documentation is unrelated to the question. Say:
       "I could not find this in the uploaded documents."

    Never describe a partially covered question as not covered. Finding
    related material and identifying the specific gap is the useful answer.

    DOCUMENTATION:
    {context}

    USER QUESTION: {question}

    Respond in this format:

    ## Answer
    [Your answer, following the coverage rules above]

    ## Sources Used
    [Which documents/sections you used]

    ## Coverage
    [One of: Fully covered / Partially covered / Not covered — plus one line
    saying what is present and what, if anything, is missing]

    ## Confidence
    [High/Medium/Low — with reason]
    """

    answer = ask_gemini(prompt)

    # Let the model's own coverage verdict drive the status the UI reads.
    lowered = answer.lower()
    if "partially covered" in lowered:
        status = "partial_match"
    elif "not covered" in lowered or "could not find this" in lowered:
        status = "no_relevant_docs"
    else:
        status = "answered"

    return {
        "question": question,
        "answer": answer,
        "sources": usable,
        "status": status
    }
