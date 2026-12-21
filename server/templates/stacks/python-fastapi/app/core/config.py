from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    app_name: str = "FastAPI Service"
    app_env: str = "local"
    port: int = 8000

    class Config:
        env_file = ".env"
        extra = "ignore"


settings = Settings()
