import importlib
import pkgutil
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.sessions import SessionMiddleware

from app import auth, routers
from app.config import get_settings
from app.db import close_pool
from app.errors import CareError, care_error_handler


@asynccontextmanager
async def lifespan(_app: FastAPI):
    yield
    close_pool()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="Alternating Care API", lifespan=lifespan)
    app.add_middleware(
        SessionMiddleware,
        secret_key=settings.care_session_secret,
        session_cookie="care_session",
        same_site="lax",
        https_only=settings.care_env == "production",
        max_age=14 * 24 * 3600,
    )
    app.add_exception_handler(CareError, care_error_handler)
    app.include_router(auth.router)

    # Every module in app/routers exposing `router` is mounted, so route groups stay independent.
    for module_info in pkgutil.iter_modules(routers.__path__):
        module = importlib.import_module(f"{routers.__name__}.{module_info.name}")
        if hasattr(module, "router"):
            app.include_router(module.router)

    if settings.care_static_dir:
        _mount_spa(app, Path(settings.care_static_dir))
    return app


def _mount_spa(app: FastAPI, static_dir: Path) -> None:
    index = static_dir / "index.html"
    app.mount("/assets", StaticFiles(directory=static_dir / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        if path.startswith(("api/", "auth/")):
            return JSONResponse({"error": "Nie znaleziono."}, status_code=404)
        candidate = (static_dir / path).resolve()
        if path and candidate.is_file() and static_dir.resolve() in candidate.parents:
            return FileResponse(candidate)
        return FileResponse(index)


app = create_app()
