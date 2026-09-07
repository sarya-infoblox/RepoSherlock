# Use Python 3.11 slim image
FROM python:3.11-slim

# Set working directory inside the container
WORKDIR /app

# Install system dependencies
# Some Python packages need these to compile
RUN apt-get update && apt-get install -y \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

# A TLS-inspecting proxy re-signs HTTPS with an internal root CA, and the
# container needs that root to reach PyPI, HuggingFace, Gemini and GitHub.
# certs/ca-bundle.pem is gitignored (it is site-specific and not ours to
# publish), so it may be absent — generate it with certs/refresh.sh.
COPY certs/ ./certs/

# Emit an env file only when the bundle is actually present. Exporting
# SSL_CERT_FILE=<missing path> disables verification rather than relaxing it,
# which would break a fresh clone on a normal network.
RUN if [ -f certs/ca-bundle.pem ]; then \
        { echo "REQUESTS_CA_BUNDLE=/app/certs/ca-bundle.pem"; \
          echo "SSL_CERT_FILE=/app/certs/ca-bundle.pem"; \
          echo "CURL_CA_BUNDLE=/app/certs/ca-bundle.pem"; \
          echo "PIP_CERT=/app/certs/ca-bundle.pem"; } > /app/ca.env; \
        echo "using certs/ca-bundle.pem for outbound TLS"; \
    else \
        : > /app/ca.env; \
        echo "no certs/ca-bundle.pem - using default system roots"; \
    fi

# Copy requirements first (Docker caches this layer)
# So if requirements don't change, it won't reinstall every time
COPY requirements.txt .

# Install the CPU-only torch build BEFORE the rest. On Linux the default PyPI
# torch wheel drags in ~2.5 GB of nvidia CUDA packages that never get used on
# a CPU-only image. Installing from the cpu index first satisfies the pin, so
# the requirements pass below leaves it alone.
RUN set -a && . /app/ca.env && set +a && \
    pip install --no-cache-dir torch==2.2.2 \
        --index-url https://download.pytorch.org/whl/cpu

# Install Python dependencies
RUN set -a && . /app/ca.env && set +a && \
    pip install --no-cache-dir -r requirements.txt

# Bake the embedding model into the image. Without this the model is fetched
# from HuggingFace on every container start, not cached in the image at all.
RUN set -a && . /app/ca.env && set +a && \
    python -c "from sentence_transformers import SentenceTransformer; \
    SentenceTransformer('all-MiniLM-L6-v2')"

# Copy entire project into container
COPY . .

# Create upload directory
RUN mkdir -p data/uploads data/vectorstore

# Expose port 8000
EXPOSE 8000

# Start FastAPI
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
