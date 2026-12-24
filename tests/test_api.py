"""The web API, called the way the page calls it."""

import pytest
from fastapi.testclient import TestClient

from prompt_editor.app import create_app


@pytest.fixture
def client(tmp_path) -> TestClient:
    # The app only answers to its own local address, so the test has to use it too.
    return TestClient(create_app(tmp_path), base_url="http://127.0.0.1")


def test_create_list_read_update_delete(client, prompt_data):
    created = client.put("/api/prompts/coding", json={"prompt": prompt_data, "version": None})
    assert created.status_code == 200
    assert client.get("/api/prompts").json() == [{"id": "coding", "name": "Coding", "error": None}]

    prompt_data["name"] = "Coding 2"
    updated = client.put("/api/prompts/coding", json={"prompt": prompt_data, "version": created.json()["version"]})
    loaded = client.get("/api/prompts/coding").json()
    assert loaded["prompt"]["name"] == "Coding 2"
    assert loaded["version"] == updated.json()["version"] != created.json()["version"]

    assert client.delete("/api/prompts/coding").status_code == 204
    assert client.get("/api/prompts").json() == []


def test_errors_have_clear_status_codes(client, prompt_data):
    assert client.get("/api/prompts/missing").status_code == 404
    client.put("/api/prompts/coding", json={"prompt": prompt_data, "version": None})
    assert client.put("/api/prompts/coding", json={"prompt": prompt_data, "version": "old"}).status_code == 409
    prompt_data["blocks"][0]["labels"] = []
    invalid = client.put("/api/prompts/coding", json={"prompt": prompt_data, "version": None})
    assert invalid.status_code == 422
    assert "block 1 has no label" in invalid.text


def test_only_answers_to_the_local_address(client):
    """Stops a website from reaching the app by pointing its own domain at 127.0.0.1."""
    assert client.get("/api/prompts", headers={"Host": "evil.example"}).status_code == 400


def test_serves_the_page_with_a_script_type_browsers_accept(client):
    """Windows can map .js to text/plain, and browsers refuse to run modules served that way."""
    assert "text/html" in client.get("/").headers["content-type"]
    script = client.get("/app.js")
    assert script.headers["content-type"].startswith("text/javascript")
    assert script.headers["cache-control"] == "no-cache"


def test_other_websites_cannot_show_the_app_in_a_frame(client):
    """Otherwise a website could trick you into clicking the app's buttons."""
    assert client.get("/").headers["content-security-policy"] == "frame-ancestors 'none'"


def test_conflict_response_has_the_current_version(client, prompt_data):
    version = client.put("/api/prompts/coding", json={"prompt": prompt_data, "version": None}).json()["version"]
    assert client.put("/api/prompts/coding", json={"prompt": prompt_data, "version": "old"}).json()["version"] == version
