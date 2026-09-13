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


def chunk_text(text: str, chunk_size: int = 150, overlap: int = 30) -> list[dict]:
    """
    Splits text into chunks that respect paragraph boundaries.

    Why 150 words rather than 500: an embedding represents the average meaning
    of everything in the chunk, so a 500-word chunk from an API reference
    buries a specific field definition under generic prose and a precise
    question matches it weakly. Measured on the sample corpus, whole documents
    were landing in a single chunk and scoring 0.12-0.13 for questions the
    documents genuinely answered — below the relevance floor.

    Why paragraphs first: cutting purely on word count splits a table or a
    field list down the middle, leaving both halves less useful than the
    original. Double-newlines are the cheapest available proxy for a section
    boundary.

    Note: a chunk started from overlap can exceed chunk_size by up to
    `overlap` words, since the carried-over tail is added to a full paragraph.
    """
    # First split on double-newlines to respect paragraph boundaries
    paragraphs = [p.strip() for p in text.split('\n\n') if p.strip()]

    chunks = []
    current_chunk_words = []

    def flush(words):
        """Emit a chunk if it has enough substance to be worth retrieving."""
        body = " ".join(words)
        if len(body.strip()) > 20:
            chunks.append({
                "text": body,
                "start_index": len(chunks),
                "word_count": len(words),
            })

    for paragraph in paragraphs:
        para_words = paragraph.split()

        # A paragraph bigger than a whole chunk has to be split on words.
        if len(para_words) > chunk_size:
            if current_chunk_words:
                flush(current_chunk_words)
                current_chunk_words = []

            for i in range(0, len(para_words), chunk_size - overlap):
                flush(para_words[i:i + chunk_size])

        # Room left in the current chunk: keep accumulating.
        elif len(current_chunk_words) + len(para_words) <= chunk_size:
            current_chunk_words.extend(para_words)

        # No room: close the current chunk and carry a tail into the next one
        # so a fact spanning the boundary appears in both.
        else:
            if current_chunk_words:
                flush(current_chunk_words)
                current_chunk_words = current_chunk_words[-overlap:] + para_words \
                    if overlap > 0 else para_words
            else:
                current_chunk_words = para_words

    if current_chunk_words:
        flush(current_chunk_words)

    return chunks
