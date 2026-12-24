"""Files on disk: nothing is lost on a round trip, and outside changes are never overwritten."""

import random

import pytest

from prompt_editor.models import Prompt
from prompt_editor.storage import InvalidPromptFile, PromptNotFound, PromptStore, VersionConflict


@pytest.fixture
def store(tmp_path) -> PromptStore:
    return PromptStore(tmp_path / "prompts")


@pytest.fixture
def prompt(prompt_data) -> Prompt:
    return Prompt.model_validate(prompt_data)


def test_round_trip_and_readable_file(store, prompt):
    version = store.write("coding", prompt, expected_version=None)
    assert store.read("coding") == (prompt, version)
    # The file stays pleasant to read and diff: short lists on one line, long text as lines.
    assert store.path("coding").read_text("utf-8") == (
        "name: Coding\n"
        "variants:\n"
        "- {id: python, name: Python, group: Languages}\n"
        "- {id: web-dev, name: Web dev, group: Setups}\n"
        "blocks:\n"
        "- labels: [universal]\n"
        "  text: Write simple code.\n"
        "- labels: [python, web-dev]\n"
        "  text: |-\n"
        "    Line one\n"
        "    Line two\n"
    )


def test_round_trip_keeps_any_text(store, prompt):
    """Random mixes of the characters YAML treats specially must come back unchanged."""
    rng = random.Random(0)
    pieces = ["a", " ", "\n", "\t", ":", "#", "-", "'", '"', "|", "%", "{", "é", "漢", "😀", "\u2028", "\x85", "\r", "\\"]
    prompt.blocks = [
        prompt.blocks[0].model_copy(update={"text": "".join(rng.choices(pieces, k=rng.randint(0, 12)))})
        for _ in range(1500)
    ]
    store.write("coding", prompt, expected_version=None)
    assert store.read("coding")[0] == prompt


def test_refuses_to_overwrite_outside_changes(store, prompt):
    version = store.write("coding", prompt, expected_version=None)
    store.path("coding").write_text(store.path("coding").read_text("utf-8") + "# edited elsewhere\n", "utf-8")
    with pytest.raises(VersionConflict):
        store.write("coding", prompt, expected_version=version)
    assert "# edited elsewhere" in store.path("coding").read_text("utf-8")


def test_refuses_to_create_over_an_existing_prompt(store, prompt):
    store.write("coding", prompt, expected_version=None)
    with pytest.raises(VersionConflict):
        store.write("coding", prompt, expected_version=None)


def test_delete_moves_to_trash_and_keeps_every_copy(store, prompt):
    for _ in range(2):
        store.write("coding", prompt, expected_version=None)
        store.delete("coding")
    assert store.list() == []
    assert len(list((store.folder / ".trash").iterdir())) == 2


def test_missing_prompt(store):
    with pytest.raises(PromptNotFound):
        store.read("missing")
    with pytest.raises(PromptNotFound):
        store.delete("missing")


@pytest.mark.parametrize("bad_id", ["../secret", "a/b", "a\\b", "", "A", "a.b", "nul"])
def test_rejects_ids_that_are_not_plain_file_names(store, bad_id):
    with pytest.raises(PromptNotFound):
        store.path(bad_id)


@pytest.mark.parametrize("content", ["name: [unclosed", "just text", "name: X\nvariants: []\nblocks:\n- text: hi\n"])
def test_broken_file_is_reported_not_hidden(store, prompt, content):
    """One bad file must not stop the others from loading."""
    store.write("good", prompt, expected_version=None)
    store.path("broken").write_text(content, "utf-8")
    with pytest.raises(InvalidPromptFile):
        store.read("broken")
    assert [(item["id"], item["error"] is None) for item in store.list()] == [("broken", False), ("good", True)]
