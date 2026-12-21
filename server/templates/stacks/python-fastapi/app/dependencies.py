from fastapi import Header, HTTPException


async def get_token_header(x_token: str | None = Header(default=None)):
    if x_token is not None and not x_token.strip():
        raise HTTPException(status_code=400, detail="X-Token header invalid")
    return x_token
