from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    care_env: Literal["local", "test", "production"] = "local"

    postgres_host: str = "localhost"
    postgres_port: int = 5432
    postgres_db: str = "climberbook"
    postgres_user: str = "climberbook_admin"
    postgres_password: str | None = None
    # "entra" uses a managed identity token as the password (Azure Database for PostgreSQL).
    postgres_auth_mode: Literal["password", "entra"] = "password"
    postgres_sslmode: str = "disable"
    postgres_pool_max: int = 10

    # "oidc": Microsoft Entra External ID login with a session cookie.
    # "dev": the user id comes from the X-Care-User-Id header or CARE_DEV_USER_ID (never in prod).
    care_auth_mode: Literal["oidc", "dev"] = "dev"
    care_dev_user_id: str | None = None
    care_session_secret: str = "dev-only-session-secret-change-me"
    care_public_url: str = "http://localhost:8000"
    # Unknown Entra accounts are refused unless sign-up is explicitly opened.
    care_allow_signup: bool = False

    entra_care_openid_configuration_url: str | None = None
    entra_care_client_id: str | None = None
    entra_care_client_secret: str | None = None

    care_static_dir: str | None = None


@lru_cache
def get_settings() -> Settings:
    settings = Settings()
    if settings.care_env == "production" and settings.care_auth_mode != "oidc":
        raise RuntimeError("CARE_AUTH_MODE must be 'oidc' in production.")
    return settings
