from fastapi import Request
from fastapi.responses import JSONResponse


class CareError(Exception):
    """Domain error rendered as {"error": message} with the given status (mirrors the Next API)."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message = message
        self.status = status


async def care_error_handler(_request: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, CareError)
    return JSONResponse({"error": exc.message}, status_code=exc.status)
