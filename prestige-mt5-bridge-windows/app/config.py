import os
from dataclasses import dataclass
from dotenv import load_dotenv
load_dotenv()
@dataclass(frozen=True)
class Settings:
    api_token: str = os.getenv("API_TOKEN", "").strip()
    mt5_path: str = os.getenv("MT5_PATH", "").strip()
    mt5_timeout_ms: int = int(os.getenv("MT5_TIMEOUT_MS", "60000"))
    arena_webhook_url: str = os.getenv("ARENA_WEBHOOK_URL", "").strip()
    arena_webhook_secret: str = os.getenv("ARENA_WEBHOOK_SECRET", "").strip()
    poll_interval_seconds: int = max(5, int(os.getenv("POLL_INTERVAL_SECONDS", "15")))
settings = Settings()
