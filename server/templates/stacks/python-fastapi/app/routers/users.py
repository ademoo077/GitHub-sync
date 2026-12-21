from fastapi import APIRouter

router = APIRouter(prefix="/api/v1/users", tags=["users"])


@router.get("/me")
async def read_current_user():
    return {"username": "anonymous"}
