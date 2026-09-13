"""Trust the corporate TLS-inspection root CA.

The proxy on this network re-signs outbound HTTPS with an internal root CA
that certifi's stock bundle does not contain. Every library that talks to the
internet — google-generativeai, huggingface_hub, requests — fails with
CERTIFICATE_VERIFY_FAILED unless pointed at a bundle containing that root.
On grpc the failure is worse: the handshake is retried forever and the call
never returns.

Run certs/refresh.sh to rebuild the bundle if the proxy CA is rotated.
"""

import os
from pathlib import Path

CA_BUNDLE = Path(__file__).resolve().parents[1] / "certs" / "ca-bundle.pem"

_VARS = (
    "REQUESTS_CA_BUNDLE",   # requests (google-api-core, huggingface_hub)
    "SSL_CERT_FILE",        # stdlib ssl / OpenSSL default paths
    "CURL_CA_BUNDLE",       # anything shelling out to curl
    "GRPC_DEFAULT_SSL_ROOTS_FILE_PATH",  # grpc's own bundled root store
    "HF_HUB_CA_BUNDLE",     # huggingface_hub, when set explicitly
)


def configure() -> bool:
    """Point TLS clients at the combined CA bundle. No-op if it is missing."""
    if not CA_BUNDLE.exists():
        print("TLS: ca-bundle.pem not found, using system defaults")
        return False
    for var in _VARS:
        os.environ.setdefault(var, str(CA_BUNDLE))
    print(f"TLS: Loaded custom CA bundle from {CA_BUNDLE}")
    return True
