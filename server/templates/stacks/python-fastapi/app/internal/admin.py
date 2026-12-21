from fastapi import APIRouter

router = APIRouter()


@router.get("/info")
async def read_admin_info():
    return {"admin": True, "status": "ready"}
