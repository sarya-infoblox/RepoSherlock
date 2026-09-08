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


def ask_docs(question: str) -> dict:
    """
    This is RAG in action.

    Step 1: Find relevant chunks from uploaded docs
    Step 2: Send those chunks + question to Gemini
    Step 3: Gemini answers using YOUR docs as evidence

    Without RAG: Gemini guesses
    With RAG: Gemini reads your docs first, then answers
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

    # Step 2 — Build context from chunks
    context = "\n\n---\n\n".join([
        f"[Source: {chunk['source']}]\n{chunk['text']}"
        for chunk in relevant_chunks
    ])

    # Step 3 — Ask Gemini with context
    prompt = f"""
    You are RepoSherlock — an AI documentation assistant.

    Answer the user's question using ONLY the documentation provided below.
    If the answer is not in the provided documentation, say clearly:
    "I could not find this in the uploaded documents."

    Do NOT make up information. Always cite which document the answer came from.

    DOCUMENTATION:
    {context}

    USER QUESTION: {question}

    Respond in this format:

    ## Answer
    [Your answer based on the documentation]

    ## Sources Used
    [List which documents/sections you used]

    ## Confidence
    [How confident you are — High/Medium/Low — with reason]
    """

    answer = ask_gemini(prompt)

    return {
        "question": question,
        "answer": answer,
        "sources": relevant_chunks,
        "status": "answered"
    }
