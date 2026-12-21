import platform
from fastapi import FastAPI
from pydantic import BaseModel, Field
from app.core.config import settings
from app.internal import admin
from app.routers import items, users

app = FastAPI(title=settings.app_name, version="1.0.0")
app.include_router(users.router)
app.include_router(items.router)
app.include_router(admin.router, prefix="/api/v1/admin", tags=["admin"])


class AuditEntryRequest(BaseModel):
    action: str = Field(min_length=1, max_length=120)


@app.get("/health")
def health():
    return {
        "status": "ok",
        "python": platform.python_version(),
        "arch": platform.machine(),
    }


@app.get("/api/v1/info")
def info():
    return {
        "service": settings.app_name,
        "env": settings.app_env,
        "stack": "FastAPI 0.168 / Python 3.15",
    }


@app.post("/api/v1/audit", status_code=201)
def record_audit(payload: AuditEntryRequest):
    return {"accepted": True, "action": payload.action}
