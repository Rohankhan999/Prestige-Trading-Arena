import secrets
from fastapi import Header, HTTPException
from .config import settings

def require_api_token(authorization: str | None = Header(default=None)):
    if not settings.api_token:
        raise HTTPException(status_code=503, detail="API_TOKEN is not configured")
    expected = f"Bearer {settings.api_token}"
    if not authorization or not secrets.compare_digest(authorization, expected):
        raise HTTPException(status_code=401, detail="Invalid or missing bearer token")
    return True
