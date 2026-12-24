"""Shared test data: a small valid prompt, as the plain data the API and the YAML files use."""

import pytest


@pytest.fixture
def prompt_data() -> dict:
    """One Universal block and one Python block. A fresh copy per test, so tests can change it."""
    return {
        "name": "Coding",
        "variants": [
            {"id": "python", "name": "Python", "group": "Languages"},
            {"id": "web-dev", "name": "Web dev", "group": "Setups"},
        ],
        "blocks": [
            {"labels": ["universal"], "text": "Write simple code."},
            {"labels": ["python", "web-dev"], "text": "Line one\nLine two"},
        ],
    }
