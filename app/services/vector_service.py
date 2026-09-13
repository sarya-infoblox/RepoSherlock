from qdrant_client import QdrantClient
from qdrant_client.models import Distance, VectorParams, PointStruct
from sentence_transformers import SentenceTransformer
import os
import uuid

# Connect to Qdrant (running in Docker)
qdrant = QdrantClient(
    host=os.getenv("QDRANT_HOST", "localhost"),
    port=int(os.getenv("QDRANT_PORT", "6333")),
)

# Load embedding model — runs locally, no API needed
# This model converts text into 384-dimensional number arrays
# "all-MiniLM-L6-v2" is small, fast, and good quality
print("Loading embedding model...")
embedder = SentenceTransformer("all-MiniLM-L6-v2")
print("Embedding model loaded.")

COLLECTION_NAME = "repo_sherlock_docs"


def ensure_collection():
    """
    Creates the Qdrant collection if it doesn't exist.

    Think of a collection like a database table.
    Each row has:
    - a vector (the numbers representing the text)
    - a payload (the actual text + metadata)
    """
    collections = qdrant.get_collections().collections
    names = [c.name for c in collections]

    if COLLECTION_NAME not in names:
        qdrant.create_collection(
            collection_name=COLLECTION_NAME,
            vectors_config=VectorParams(
                size=384,        # all-MiniLM-L6-v2 produces 384 dimensions
                distance=Distance.COSINE  # how we measure similarity
            )
        )
        print(f"Collection '{COLLECTION_NAME}' created.")


def store_chunks(chunks: list[dict], source_filename: str):
    """
    Takes text chunks, converts to embeddings, stores in Qdrant.

    What's happening:
    1. Each chunk of text → model → array of 384 numbers
    2. Those numbers capture the MEANING of the text
    3. Similar meanings → similar numbers → found when searching
    """
    ensure_collection()

    texts = [chunk["text"] for chunk in chunks]

    # This is the magic line — converting text to numbers
    embeddings = embedder.encode(texts)

    points = []
    for i, (chunk, embedding) in enumerate(zip(chunks, embeddings)):
        points.append(
            PointStruct(
                id=str(uuid.uuid4()),
                vector=embedding.tolist(),
                payload={
                    "text": chunk["text"],
                    "source": source_filename,
                    "chunk_index": i
                }
            )
        )

    # Store in Qdrant
    qdrant.upsert(
        collection_name=COLLECTION_NAME,
        points=points
    )

    return len(points)


def delete_source(source_filename: str) -> None:
    """
    Removes every chunk previously indexed from this filename.

    Called before re-indexing an upload. Without it, uploading the same file
    twice leaves two full copies in the collection, and retrieval then burns
    its top_k slots on duplicate chunks of the same passage.
    """
    from qdrant_client.models import FieldCondition, Filter, MatchValue

    ensure_collection()
    qdrant.delete(
        collection_name=COLLECTION_NAME,
        points_selector=Filter(
            must=[FieldCondition(key="source", match=MatchValue(value=source_filename))]
        ),
    )


def search_similar(query: str, top_k: int = 5) -> list[dict]:
    """
    Takes a user question, finds the most relevant chunks.

    How it works:
    1. User question → model → 384 numbers
    2. Qdrant compares those numbers with every stored chunk
    3. Returns the closest matches (cosine similarity)

    Example:
    Query: "How do I create a DNS record?"
    → Finds chunks that TALK ABOUT creating DNS records
    → Even if the exact words are different
    → Because the MEANING is similar
    """
    ensure_collection()

    # Convert question to numbers
    query_embedding = embedder.encode(query).tolist()

    # Search Qdrant
    results = qdrant.query_points(
        collection_name=COLLECTION_NAME,
        query=query_embedding,
        limit=top_k,
        with_payload=True,
    ).points

    return [
        {
            "text": result.payload["text"],
            "source": result.payload["source"],
            "score": round(result.score, 4)
        }
        for result in results
    ]


def get_collection_info() -> dict:
    """
    Returns stats about what's stored.

    Distinguishes the three states that used to collapse into one string:
    a healthy collection, a database we cannot reach, and a database that is
    up but has no collection yet. Reporting "not created" for a dead Qdrant
    made an outage look like an empty index.
    """
    try:
        info = qdrant.get_collection(COLLECTION_NAME)
        return {
            "total_chunks": info.points_count,
            "status": str(info.status),
            "reachable": True,
        }
    except Exception as exc:
        if _collection_missing(exc):
            return {"total_chunks": 0, "status": "not created", "reachable": True}
        return {
            "total_chunks": 0,
            "status": "unreachable",
            "reachable": False,
            "error": f"{type(exc).__name__}: {exc}"[:200],
        }


def _collection_missing(exc: Exception) -> bool:
    """True when Qdrant answered but has no such collection (404/not found)."""
    text = str(exc).lower()
    status = getattr(exc, "status_code", None)
    return status == 404 or "not found" in text or "doesn't exist" in text


def list_indexed_sources() -> list[dict]:
    """
    Per-source chunk counts read from Qdrant itself.

    The upload directory is not the index. A file can sit on disk with no
    vectors behind it (uploaded against a different Qdrant volume, or removed
    from the collection), and then it is listed as available while being
    unsearchable. This reports only what retrieval can actually return.
    """
    counts: dict[str, int] = {}
    offset = None
    while True:
        points, offset = qdrant.scroll(
            collection_name=COLLECTION_NAME,
            limit=256,
            offset=offset,
            with_payload=["source"],
            with_vectors=False,
        )
        for point in points:
            source = (point.payload or {}).get("source", "unknown")
            counts[source] = counts.get(source, 0) + 1
        if offset is None:
            break

    return [
        {"source": source, "chunks": count}
        for source, count in sorted(counts.items())
    ]
