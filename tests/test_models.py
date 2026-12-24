"""The label rules: every block is labelled, labels may overlap, and nothing is duplicated."""

import pytest
from pydantic import ValidationError

from prompt_editor.models import Prompt


def test_accepts_overlapping_labels(prompt_data):
    prompt = Prompt.model_validate(prompt_data)
    assert prompt.blocks[1].labels == ["python", "web-dev"]


@pytest.mark.parametrize(
    ("labels", "message"),
    [
        ([], "block 2 has no label"),
        (["python", "python"], "block 2 has the same label twice"),
        (["rust"], "block 2 has an unknown label: rust"),
        (["universal", "python"], "block 2 mixes universal with other labels"),
    ],
)
def test_rejects_bad_block_labels(prompt_data, labels, message):
    """The message names the block, so a hand-edited file is easy to fix."""
    prompt_data["blocks"][1]["labels"] = labels
    with pytest.raises(ValidationError, match=message):
        Prompt.model_validate(prompt_data)


@pytest.mark.parametrize(
    ("variant", "message"),
    [
        ({"id": "python", "name": "Other", "group": "G"}, "two variants have the id python"),
        ({"id": "other", "name": " PYTHON ", "group": "G"}, "two variants are named python"),
        ({"id": "universal", "name": "Other", "group": "G"}, "universal is reserved"),
        ({"id": "other", "name": "Universal", "group": "G"}, "universal is reserved"),
        ({"id": "Not An Id", "name": "Other", "group": "G"}, "String should match pattern"),
        ({"id": "other", "name": "  ", "group": "G"}, "at least 1 character"),
    ],
)
def test_rejects_bad_variants(prompt_data, variant, message):
    prompt_data["variants"].append(variant)
    with pytest.raises(ValidationError, match=message):
        Prompt.model_validate(prompt_data)


def test_rejects_misspelled_fields(prompt_data):
    """A typo such as "label" must not be ignored silently."""
    prompt_data["blocks"][0]["label"] = ["python"]
    with pytest.raises(ValidationError, match="Extra inputs are not permitted"):
        Prompt.model_validate(prompt_data)


def test_names_are_compared_like_in_the_page(prompt_data):
    """The page uses toLowerCase. A stricter comparison here would refuse to save what the page allowed."""
    prompt_data["variants"] = [
        {"id": "a", "name": "Straße", "group": "G"},
        {"id": "b", "name": "STRASSE", "group": "G"},
    ]
    prompt_data["blocks"] = []
    assert len(Prompt.model_validate(prompt_data).variants) == 2


def test_templates_are_optional(prompt_data):
    """Files written before templates existed must still open."""
    assert Prompt.model_validate(prompt_data).templates == []


@pytest.mark.parametrize(
    ("templates", "message"),
    [
        ([{"name": "A", "variants": ["rust"]}], "template A has an unknown variant: rust"),
        ([{"name": "A", "variants": ["universal"]}], "template A has an unknown variant: universal"),
        ([{"name": "A", "variants": ["python", "python"]}], "template A has the same variant twice"),
        ([{"name": "A", "variants": []}, {"name": "a ", "variants": []}], "two templates are named a"),
        ([{"name": " ", "variants": []}], "at least 1 character"),
    ],
)
def test_rejects_bad_templates(prompt_data, templates, message):
    prompt_data["templates"] = templates
    with pytest.raises(ValidationError, match=message):
        Prompt.model_validate(prompt_data)
