"""The shape of a prompt and the label rules.

Global context: storage.py uses these models to check every file it reads or writes, and app.py
uses them to check every request, so a prompt that breaks a rule can never be saved.

A prompt is a list of blocks. Each block carries labels: either "universal" (always included)
or the ids of the variants it belongs to. This follows conditional processing in DITA, where
content is included if any of its values is selected:
https://docs.oasis-open.org/dita/dita/v1.3/os/part1-base/archSpec/base/filtering.html
"""

from collections.abc import Iterable
from typing import Annotated

from pydantic import BaseModel, ConfigDict, StringConstraints, model_validator

# The built-in label for text that is always included. It is not a variant, so it has no checkbox.
UNIVERSAL = "universal"

# Ids are safe as file names, in URLs and in YAML without quotes.
ID_PATTERN = r"^[a-z0-9-]+$"
Id = Annotated[str, StringConstraints(pattern=ID_PATTERN)]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


class StrictModel(BaseModel):
    """Rejects unknown fields, so a typo in a hand-edited file is reported instead of ignored."""

    # https://docs.pydantic.dev/latest/api/config/#pydantic.config.ConfigDict.extra
    model_config = ConfigDict(extra="forbid")


class Variant(StrictModel):
    """One checkbox, for example Python in the group Languages."""

    id: Id
    name: Name
    group: Name


class Template(StrictModel):
    """A saved choice of variants, for example "Python web app" for Python and Web dev."""

    name: Name
    variants: list[str]  # Variant ids. An empty list stands for the Universal text only.


class Block(StrictModel):
    """A piece of text with its labels.

    continues=True joins the text straight onto the block before it, with no blank line. That is
    how a few labelled words inside a sentence are stored.
    """

    labels: list[str]
    continues: bool = False
    text: str


class Prompt(StrictModel):
    """A whole prompt file."""

    name: Name
    variants: list[Variant]
    templates: list[Template] = []
    blocks: list[Block]

    @model_validator(mode="after")
    def check_label_rules(self) -> "Prompt":
        """Check the rules that need the whole prompt. Pydantic turns ValueError into its own error."""
        ids = [variant.id for variant in self.variants]
        # Compared like toLowerCase in prompt-model.js, so the server accepts every name the page accepts.
        names = [variant.name.lower() for variant in self.variants]
        if UNIVERSAL in ids + names:
            raise ValueError(f"{UNIVERSAL} is reserved and can't be a variant")
        if repeated := _first_repeated(ids):
            raise ValueError(f"two variants have the id {repeated}")
        if repeated := _first_repeated(names):
            raise ValueError(f"two variants are named {repeated}")

        if repeated := _first_repeated(template.name.lower() for template in self.templates):
            raise ValueError(f"two templates are named {repeated}")
        for template in self.templates:
            if _first_repeated(template.variants):
                raise ValueError(f"template {template.name} has the same variant twice")
            if unknown := set(template.variants) - set(ids):
                raise ValueError(f"template {template.name} has an unknown variant: {', '.join(sorted(unknown))}")

        for number, block in enumerate(self.blocks, start=1):
            if not block.labels:
                raise ValueError(f"block {number} has no label")
            if _first_repeated(block.labels):
                raise ValueError(f"block {number} has the same label twice")
            if UNIVERSAL in block.labels and len(block.labels) > 1:
                raise ValueError(f"block {number} mixes {UNIVERSAL} with other labels")
            if unknown := set(block.labels) - {UNIVERSAL, *ids}:
                raise ValueError(f"block {number} has an unknown label: {', '.join(sorted(unknown))}")
        return self


def _first_repeated(items: Iterable[str]) -> str | None:
    """Return the first item that was already seen, or None if all are different."""
    seen: set[str] = set()
    for item in items:
        if item in seen:
            return item
        seen.add(item)
    return None
