"""Starts the app: settings, logging, the web API and the page.

Global context: this is the entry point behind `uv run prompt-editor`. The page in static/ does all
the editing and composing. This server only hands it files and stores what it sends back.
"""

import argparse
import logging
import mimetypes
import os
import threading
import webbrowser
from logging.handlers import RotatingFileHandler
from pathlib import Path

import uvicorn
from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from prompt_editor.models import Prompt
from prompt_editor.storage import InvalidPromptFile, PromptNotFound, PromptStore, VersionConflict

HOST = "127.0.0.1"  # Only this computer can connect.
STATIC_FOLDER = Path(__file__).parent / "static"
log = logging.getLogger(__name__)


class SaveRequest(BaseModel):
    """What the page sends to save. version is the one it loaded, or null for a new prompt."""

    prompt: Prompt
    version: str | None


def create_app(prompts_folder: Path) -> FastAPI:
    """Build the web app for one folder of prompts. Tests call this with a temporary folder."""
    app = FastAPI(title="Prompt editor")
    store = PromptStore(prompts_folder)

    # Refuse requests that arrive under another host name. Without this, a website could point its own
    # domain at 127.0.0.1 and read your prompts: https://fastapi.tiangolo.com/advanced/middleware/
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=[HOST, "localhost"])

    @app.middleware("http")
    async def add_headers(request: Request, call_next):
        response = await call_next(request)
        # Ask for the newest page after an update, instead of mixing old and new files.
        response.headers["Cache-Control"] = "no-cache"
        # Other websites can't show the app in a frame and trick you into clicking its buttons:
        # https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-ancestors
        response.headers["Content-Security-Policy"] = "frame-ancestors 'none'"
        return response

    # Turn storage errors into status codes in one place, so the endpoints below stay one line long:
    # https://fastapi.tiangolo.com/tutorial/handling-errors/
    errors = {
        PromptNotFound: (404, "This prompt doesn't exist."),
        VersionConflict: (409, "The file changed outside the app."),
        InvalidPromptFile: (422, None),  # None: show the error's own text, which names the problem.
    }
    for error_type, (status, message) in errors.items():

        def handle(request: Request, error: Exception, status=status, message=message) -> JSONResponse:
            log.warning("%s %s: %s", request.method, request.url.path, message or error)
            content = {"detail": message or str(error)}
            if isinstance(error, VersionConflict):
                content["version"] = error.current  # Lets the page replace the file if you choose to.
            return JSONResponse(content, status_code=status)

        app.add_exception_handler(error_type, handle)

    # There is deliberately no POST: browsers never send PUT or DELETE from another website without
    # asking first, and this app never says yes. https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS
    @app.get("/api/prompts")
    def list_prompts() -> list[dict]:
        return store.list()

    @app.get("/api/prompts/{prompt_id}")
    def read_prompt(prompt_id: str) -> dict:
        prompt, version = store.read(prompt_id)
        return {"prompt": prompt, "version": version}

    @app.put("/api/prompts/{prompt_id}")
    def save_prompt(prompt_id: str, request: SaveRequest) -> dict:
        return {"version": store.write(prompt_id, request.prompt, request.version)}

    @app.delete("/api/prompts/{prompt_id}", status_code=204)
    def delete_prompt(prompt_id: str) -> None:
        store.delete(prompt_id)

    # Python reads file types from the Windows registry, where .js can be text/plain. Browsers refuse to
    # run modules with that type: https://docs.python.org/3/library/mimetypes.html#mimetypes.add_type
    mimetypes.add_type("text/javascript", ".js")
    # Added last, because it answers every address the API above didn't.
    app.mount("/", StaticFiles(directory=STATIC_FOLDER, html=True))
    return app


def set_up_logging(folder: Path) -> None:
    """Log with timestamps to the terminal and to logs/prompt-editor.log, keeping three older files."""
    folder.mkdir(exist_ok=True)
    file = RotatingFileHandler(folder / "prompt-editor.log", maxBytes=1_000_000, backupCount=3, encoding="utf-8")
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        handlers=[logging.StreamHandler(), file],
    )


def main() -> None:
    """Read the settings, start the server and open the page."""
    parser = argparse.ArgumentParser(prog="prompt-editor", description="Edit prompts with tickable variants.")
    parser.add_argument("--no-browser", action="store_true", help="don't open the page in a browser")
    arguments = parser.parse_args()

    load_dotenv(".env")
    prompts_folder = Path(os.environ.get("PROMPTS_DIR", "prompts"))
    port = int(os.environ.get("PORT", "8765"))
    set_up_logging(Path("logs"))

    address = f"http://{HOST}:{port}"
    log.info("Prompts in %s, page at %s", prompts_folder.resolve(), address)
    if not arguments.no_browser:
        # uvicorn.run blocks until the app stops, so a timer opens the page once the server is up.
        threading.Timer(1, webbrowser.open, [address]).start()
    # log_config=None makes uvicorn use the logging set up above: https://www.uvicorn.org/settings/#logging
    uvicorn.run(create_app(prompts_folder), host=HOST, port=port, log_config=None)
