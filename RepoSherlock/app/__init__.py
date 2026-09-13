# Runs before any app.* submodule is imported, so outbound TLS is trusted
# before google-generativeai, huggingface_hub or requests build a connection.
#
# REPOSHERLOCK_TLS=off skips this entirely. The import is guarded because
# tls.py and certs/ are optional — deleting both must leave the app working.
import os

if os.getenv("REPOSHERLOCK_TLS", "auto").lower() != "off":
    try:
        from app.tls import configure as _configure_tls

        _configure_tls()
    except (ImportError, FileNotFoundError):
        pass
