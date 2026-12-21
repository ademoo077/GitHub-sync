from fastapi import APIRouter
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/v1/items", tags=["items"])


class ItemPayload(BaseModel):
    name: str = Field(min_length=1, max_length=120)


@router.get("")
async def list_items():
    return []


@router.post("", status_code=201)
async def create_item(payload: ItemPayload):
    return {"created": True, "name": payload.name}
