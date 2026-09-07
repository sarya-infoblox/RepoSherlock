from PyPDF2 import PdfReader
import os


def extract_text_from_pdf(file_path: str) -> str:
    """
    Reads a PDF and returns all text.
    """
    reader = PdfReader(file_path)
    text = ""
    for page in reader.pages:
        page_text = page.extract_text()
        if page_text:
            text += page_text + "\n"
    return text


def extract_text_from_txt(file_path: str) -> str:
    """
    Reads a plain text or markdown file.
    """
    with open(file_path, "r", encoding="utf-8") as f:
        return f.read()


def extract_text(file_path: str) -> str:
    """
    Routes to the right extractor based on file type.
    """
    ext = os.path.splitext(file_path)[1].lower()

    if ext == ".pdf":
        return extract_text_from_pdf(file_path)
    elif ext in [".txt", ".md", ".log"]:
        return extract_text_from_txt(file_path)
    else:
        raise ValueError(f"Unsupported file type: {ext}")


def chunk_text(text: str, chunk_size: int = 500, overlap: int = 50) -> list[dict]:
    """
    Splits text into overlapping chunks.

    Why chunk?
    - LLMs have token limits
    - Smaller chunks = more precise search results
    - Overlap ensures we don't cut mid-sentence

    Why overlap?
    - Imagine a sentence: "The fix is to restart the DNS service."
    - Without overlap, "The fix is to" lands in chunk 1 and
      "restart the DNS service" lands in chunk 2
    - With overlap, both chunks contain the full sentence
    """
    words = text.split()
    chunks = []

    for i in range(0, len(words), chunk_size - overlap):
        chunk_words = words[i:i + chunk_size]
        # Named chunk_body, not chunk_text: reusing the function's own name as
        # a local would shadow it inside this scope.
        chunk_body = " ".join(chunk_words)

        if len(chunk_body.strip()) > 20:  # skip tiny chunks
            chunks.append({
                "text": chunk_body,
                "start_index": i,
                "word_count": len(chunk_words)
            })

    return chunks
