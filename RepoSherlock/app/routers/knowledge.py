from fastapi import APIRouter, UploadFile, File, HTTPException
from pydantic import BaseModel
import shutil
import os

from app.services.document_service import extract_text, chunk_text
from app.services.knowledge_service import is_knowledge_enabled, set_knowledge_enabled
from app.services.vector_service import (
    delete_source,
    get_collection_info,
    list_indexed_sources,
    store_chunks,
)

# Prefix stays /docs: the reposherlock composite action posts uploads to
# /docs/upload, and changing it would break the workflows.
router = APIRouter(
    prefix="/docs",
    tags=["Knowledge Base"]
)

settings_router = APIRouter(
    prefix="/settings",
    tags=["Knowledge Base"]
)

UPLOAD_DIR = "data/uploads"


class KnowledgeToggle(BaseModel):
    enabled: bool


@router.post("/upload")
def upload_document(file: UploadFile = File(...)):
    """
    Upload a PDF, TXT, or MD file.
    It gets chunked, embedded, and stored in the vector DB.
    """
    # Validate file type
    allowed = [".pdf", ".txt", ".md", ".log"]
    ext = os.path.splitext(file.filename)[1].lower()

    if ext not in allowed:
        raise HTTPException(
            status_code=400,
            detail=f"File type {ext} not supported. Use: {allowed}"
        )

    # basename() strips any directory part: a client is free to send
    # "../../etc/authorized_keys" as the filename, and joining that raw would
    # write outside the upload directory.
    safe_name = os.path.basename(file.filename)
    if not safe_name:
        raise HTTPException(status_code=400, detail="Invalid filename")

    # Save file
    os.makedirs(UPLOAD_DIR, exist_ok=True)
    file_path = os.path.join(UPLOAD_DIR, safe_name)
    with open(file_path, "wb") as f:
        shutil.copyfileobj(file.file, f)

    # Extract text. On failure the saved file is removed again — otherwise a
    # corrupt upload leaves an orphan on disk that can never be indexed and
    # shows up forever under /docs/status as "not_indexed".
    try:
        text = extract_text(file_path)
    except Exception as exc:
        os.remove(file_path)
        raise HTTPException(
            status_code=400,
            detail=f"Could not read {safe_name}: {exc}"
        )

    if not text.strip():
        os.remove(file_path)
        raise HTTPException(
            status_code=400,
            detail="Could not extract any text from the file"
        )

    # Chunk it
    chunks = chunk_text(text)

    # Count what is already indexed under this name before removing it, so a
    # re-upload can report the change. Chunk counts move when the chunking
    # parameters change, and without this the only sign is a different number
    # with nothing to compare it to.
    previous_count = next(
        (entry["chunks"] for entry in list_indexed_sources()
         if entry["source"] == safe_name),
        0,
    )

    # Drop any earlier copy of this file before re-indexing, so a repeat
    # upload replaces its chunks instead of duplicating them.
    delete_source(safe_name)

    # Store in vector DB
    stored_count = store_chunks(chunks, source_filename=safe_name)

    response = {
        "filename": safe_name,
        "chunks_created": stored_count,
        "total_words": len(text.split()),
        "status": "uploaded and indexed",
    }
    if previous_count:
        response["note"] = (
            f"Re-indexed with updated chunking "
            f"(was: {previous_count} chunks, now: {stored_count} chunks)"
        )
        response["previous_chunks"] = previous_count
    return response


@router.get("/status")
def docs_status():
    """
    Check how many documents/chunks are indexed.

    "Indexed" means retrievable from Qdrant, which is not the same as
    "present in the upload folder". A file whose vectors are missing cannot
    be searched, so it is reported separately instead of being listed as
    though it were available.
    """
    info = get_collection_info()

    # Files sitting in the upload folder — not proof of anything searchable
    files_on_disk = []
    if os.path.exists(UPLOAD_DIR):
        files_on_disk = sorted(
            f for f in os.listdir(UPLOAD_DIR) if not f.startswith(".")
        )

    # What retrieval can actually return
    indexed = list_indexed_sources() if info.get("reachable") else []
    indexed_names = {entry["source"] for entry in indexed}

    return {
        "indexed_documents": indexed,
        "not_indexed": [f for f in files_on_disk if f not in indexed_names],
        "files_on_disk": files_on_disk,
        # Kept so existing callers of this endpoint do not break; it lists the
        # folder, which is why it cannot be trusted as an index listing.
        "uploaded_files": files_on_disk,
        "vector_db": info,
    }

class DeleteDocRequest(BaseModel):
    source: str


@router.delete("/document")
def delete_document(req: DeleteDocRequest):
    """
    Remove a document: its chunks from Qdrant and its file from disk.

    Both, deliberately. Dropping only the vectors leaves an orphan file that
    /docs/status then reports as "on disk but not indexed" forever; dropping
    only the file leaves chunks that still answer questions from a document
    nobody can see.
    """
    safe_name = os.path.basename(req.source)
    if not safe_name:
        raise HTTPException(status_code=400, detail="Invalid source name")

    indexed = {entry["source"]: entry["chunks"] for entry in list_indexed_sources()}
    file_path = os.path.join(UPLOAD_DIR, safe_name)
    on_disk = os.path.exists(file_path)

    if safe_name not in indexed and not on_disk:
        raise HTTPException(
            status_code=404,
            detail=f"No document named {safe_name} is indexed or on disk",
        )

    chunks_removed = indexed.get(safe_name, 0)
    if chunks_removed:
        delete_source(safe_name)
    if on_disk:
        os.remove(file_path)

    return {
        "source": safe_name,
        "chunks_removed": chunks_removed,
        "file_removed": on_disk,
        "status": "deleted",
    }


@settings_router.get("/knowledge")
def knowledge_settings():
    """Toggle state plus what is currently indexed."""
    enabled = is_knowledge_enabled()
    payload = {"enabled": enabled, "docs": [], "chunks": 0}
    if not enabled:
        return payload
    # Reported best-effort: an unreachable Qdrant must not stop Settings from
    # rendering, or the user cannot reach the switch to turn it back off.
    try:
        info = get_collection_info()
        payload["docs"] = list_indexed_sources()
        payload["chunks"] = info.get("total_chunks", 0)
        payload["vector_db"] = info
    except Exception as exc:
        payload["vector_db"] = {"reachable": False, "error": str(exc)[:200]}
    return payload


@settings_router.post("/knowledge")
def set_knowledge(req: KnowledgeToggle):
    """Flip the knowledge base on or off for this process."""
    set_knowledge_enabled(req.enabled)
    return knowledge_settings()
