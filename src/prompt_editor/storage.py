"""Reads and writes prompts as YAML files, one file per prompt.

Global context: app.py calls PromptStore for every request. Files can also be edited outside the
app, for example by a text editor or a coding agent. Each file therefore has a version (a hash of
its content), and a save only goes through if the file still has the version the page last saw.
This is optimistic concurrency control, the same idea as HTTP's If-Match header:
https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/If-Match
"""

import hashlib
import logging
import os
import re
import threading
from datetime import datetime
from pathlib import Path

import yaml
from pydantic import ValidationError

from prompt_editor.models import ID_PATTERN, Prompt

log = logging.getLogger(__name__)


class PromptNotFound(Exception):
    """No prompt has this id, or the id is not a plain file name."""


class InvalidPromptFile(Exception):
    """The file exists but is not valid YAML or breaks a label rule."""


class VersionConflict(Exception):
    """The file changed since the page loaded it. current is its version now, or None if it is gone."""

    def __init__(self, current: str | None) -> None:
        super().__init__(current)
        self.current = current


class PromptStore:
    """All access to one folder of prompt files."""

    def __init__(self, folder: Path) -> None:
        self.folder = folder
        self.folder.mkdir(parents=True, exist_ok=True)
        # FastAPI runs requests in several threads. The lock keeps "check version, then write" in one piece.
        self._lock = threading.Lock()

    def path(self, prompt_id: str) -> Path:
        """Return the file for an id. The strict pattern is what keeps requests inside the folder."""
        # Names such as "nul" are devices on Windows, and writing to them would lose the prompt:
        # https://docs.python.org/3/library/os.path.html#os.path.isreserved
        reserved = os.name == "nt" and os.path.isreserved(prompt_id)
        if reserved or not re.fullmatch(ID_PATTERN, prompt_id):
            raise PromptNotFound(prompt_id)
        return self.folder / f"{prompt_id}.yaml"

    def list(self) -> list[dict]:
        """Return id, name and any error for every file, so one broken file doesn't hide the rest."""
        items = []
        for file in sorted(self.folder.glob("*.yaml")):
            try:
                items.append({"id": file.stem, "name": self.read(file.stem)[0].name, "error": None})
            except InvalidPromptFile as error:
                items.append({"id": file.stem, "name": file.name, "error": str(error)})
            except PromptNotFound:
                # The file was named by hand with characters the app doesn't use.
                message = "The file name may only contain a-z, 0-9 and -, and must not be a Windows device name."
                items.append({"id": file.stem, "name": file.name, "error": message})
        return items

    def read(self, prompt_id: str) -> tuple[Prompt, str]:
        """Return the prompt and the version of its file."""
        content = self._read_bytes(prompt_id)
        try:
            return Prompt.model_validate(yaml.load(content, Loader=_StrictLoader)), _version(content)
        except ValidationError as error:
            raise InvalidPromptFile(describe(error)) from error
        except (yaml.YAMLError, ValueError) as error:
            # PyYAML raises a plain ValueError for text that looks like a date but isn't one, such as 2024-13-45.
            raise InvalidPromptFile(f"Not valid YAML: {error}") from error

    def write(self, prompt_id: str, prompt: Prompt, expected_version: str | None) -> str:
        """Save the prompt and return the new version. expected_version=None means "create a new file"."""
        file = self.path(prompt_id)
        content = _to_yaml(prompt).encode("utf-8")
        with self._lock:
            current = _version(file.read_bytes()) if file.exists() else None
            if current != expected_version:
                raise VersionConflict(current)
            # Write a full copy first and then swap it in, so a crash can't leave half a file:
            # https://docs.python.org/3/library/os.html#os.replace
            temporary = file.with_suffix(".tmp")
            temporary.write_bytes(content)
            os.replace(temporary, file)
        log.info("Saved %s (%d blocks)", file, len(prompt.blocks))
        return _version(content)

    def delete(self, prompt_id: str) -> None:
        """Move the file to .trash. The time in its name keeps earlier deleted copies."""
        file = self.path(prompt_id)
        trash = self.folder / ".trash"
        trash.mkdir(exist_ok=True)
        target = trash / f"{prompt_id}-{datetime.now():%Y%m%d-%H%M%S-%f}.yaml"
        try:
            os.replace(file, target)
        except FileNotFoundError as error:
            raise PromptNotFound(prompt_id) from error
        log.info("Moved %s to %s", file, target)

    def _read_bytes(self, prompt_id: str) -> bytes:
        try:
            return self.path(prompt_id).read_bytes()
        except FileNotFoundError as error:
            raise PromptNotFound(prompt_id) from error


def describe(error: ValidationError) -> str:
    """Turn Pydantic's error into one readable line per problem, such as "blocks 2 labels: Field required"."""
    lines = []
    for problem in error.errors():
        # Pydantic counts from 0; people count blocks from 1.
        place = " ".join(str(part + 1) if isinstance(part, int) else part for part in problem["loc"])
        message = problem["msg"].removeprefix("Value error, ")
        lines.append(f"{place}: {message}" if place else message)
    return "\n".join(lines)


def _version(content: bytes) -> str:
    """A short fingerprint of the file. Any change to the file changes it."""
    return hashlib.sha256(content).hexdigest()[:16]


class _StrictLoader(yaml.SafeLoader):
    """Reads YAML and reports repeated keys.

    YAML requires the keys of a mapping to be unique (https://yaml.org/spec/1.2.2/#nodes), but PyYAML
    silently keeps only the last one, and the next save would then delete the text of the others.
    The safe loader only builds plain data, never Python objects: https://pyyaml.org/wiki/PyYAMLDocumentation
    """

    def construct_mapping(self, node: yaml.MappingNode, deep: bool = False) -> dict:
        seen = []  # A list, because a key can itself be a list, which a set can't hold.
        for key, _ in node.value:
            if key.value in seen:
                raise yaml.constructor.ConstructorError(None, None, f"{key.value} appears twice", key.start_mark)
            seen.append(key.value)
        return super().construct_mapping(node, deep)


class _ReadableDumper(yaml.SafeDumper):
    """A YAML writer with its own text style, so the settings of the shared SafeDumper stay untouched."""


def _represent_text(dumper: yaml.SafeDumper, text: str) -> yaml.ScalarNode:
    """Write text of several lines as a "|" block, which is easy to read and diff.

    YAML normalises the line breaks \\r, \\x85, \\u2028 and \\u2029 in every style except double quotes,
    where they are escaped. Text containing them would change on a round trip, so it is double-quoted.
    https://yaml.org/spec/1.2.2/#731-double-quoted-style
    """
    if re.search("[\r\x85\u2028\u2029]", text):
        style = '"'
    else:
        style = "|" if "\n" in text else None  # None lets PyYAML choose, usually no quotes at all.
    return dumper.represent_scalar("tag:yaml.org,2002:str", text, style=style)


_ReadableDumper.add_representer(str, _represent_text)


def _to_yaml(prompt: Prompt) -> str:
    """Convert a prompt to YAML. Leaves out continues when it is false, to keep files short."""
    data = prompt.model_dump(exclude_defaults=True)
    # default_flow_style=None puts only the innermost lists on one line, such as [python, web-dev].
    # The huge width stops PyYAML from wrapping long lines, which would make diffs noisy.
    return yaml.dump(
        data, Dumper=_ReadableDumper, sort_keys=False, allow_unicode=True, default_flow_style=None, width=10**9
    )
