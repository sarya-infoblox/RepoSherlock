import logging

from fastapi import Request
from fastapi.responses import JSONResponse

logger = logging.getLogger("reposherlock")


async def global_exception_handler(request: Request, exc: Exception):
    """
    Catches unhandled errors and returns clean JSON
    instead of ugly tracebacks during demo.
    """
    # Registering a handler for bare Exception stops Starlette from re-raising,
    # which is also what would have logged the traceback. Log it here so the
    # detail is still in `docker compose logs` for debugging.
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)

    return JSONResponse(
        status_code=500,
        content={
            "detail": f"Internal error: {str(exc)}",
            "tip": "Check the server logs for details"
        }
    )
