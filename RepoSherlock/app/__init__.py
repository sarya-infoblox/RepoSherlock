# Runs before any app.* submodule is imported, so outbound TLS is trusted
# before google-generativeai, huggingface_hub or requests build a connection.
from app.tls import configure as _configure_tls

_configure_tls()
