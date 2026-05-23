from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    livekit_api_key: str = "devkey"
    livekit_api_secret: str = "devsecret123456789012345678901234"
    livekit_url: str = "ws://localhost:7880"

    cors_origins: list[str] = ["http://localhost:3000"]


settings = Settings()
