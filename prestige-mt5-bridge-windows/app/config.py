import os
from dataclasses import dataclass
from dotenv import load_dotenv

load_dotenv()


@dataclass(frozen=True)
class Settings:
    api_token: str = os.getenv("API_TOKEN", "").strip()
    normal_demo_login: str = os.getenv("MT5_NORMAL_DEMO_LOGIN", "").strip()
    normal_demo_logins: tuple[str, ...] = tuple(
        login.strip() for login in os.getenv("MT5_NORMAL_DEMO_LOGINS", "").split(",")
        if login.strip()
    )
    mt5_path: str = os.getenv("MT5_PATH", "").strip()

    mt5_template_path: str = os.getenv(
        "MT5_TEMPLATE_PATH",
        r"D:\Prestige-MT5\Terminal-Test-Backup"
    ).strip()

    mt5_accounts_root: str = os.getenv(
        "MT5_ACCOUNTS_ROOT",
        r"D:\Prestige-MT5\Accounts"
    ).strip()

    mt5_timeout_ms: int = int(os.getenv("MT5_TIMEOUT_MS", "60000"))
    arena_webhook_url: str = os.getenv("ARENA_WEBHOOK_URL", "").strip()
    restore_accounts_on_startup: bool = os.getenv("MT5_RESTORE_ACCOUNTS_ON_STARTUP", "").lower() in {"1", "true"}
    arena_webhook_secret: str = os.getenv("ARENA_WEBHOOK_SECRET", "").strip()
    poll_interval_seconds: int = max(
        5, int(os.getenv("POLL_INTERVAL_SECONDS", "15"))
    )
    # How many accounts may be polled at the same time. Lower this on a weak PC.
    max_concurrent_polls: int = max(
        1, int(os.getenv("MT5_MAX_CONCURRENT_POLLS", "3"))
    )
    # Accounts that have never connected start one after another with this gap,
    # so several terminals do not launch and log in at the same instant.
    init_stagger_seconds: float = max(
        0.0, float(os.getenv("MT5_INIT_STAGGER_SECONDS", "8"))
    )
    # How often to retry building a terminal that failed during registration.
    provision_retry_seconds: int = max(
        15, int(os.getenv("MT5_PROVISION_RETRY_SECONDS", "60"))
    )


settings = Settings()
