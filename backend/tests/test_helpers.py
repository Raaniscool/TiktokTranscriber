from fastapi.testclient import TestClient

from app.main import app, is_tiktok_url, normalize_segment

client = TestClient(app)


def test_accepts_supported_tiktok_urls():
    assert is_tiktok_url("https://www.tiktok.com/@creator/video/123")
    assert is_tiktok_url("https://vm.tiktok.com/abc123/")
    assert is_tiktok_url("https://subdomain.tiktok.com/video/123")


def test_rejects_non_tiktok_or_insecure_urls():
    assert not is_tiktok_url("http://www.tiktok.com/@creator/video/123")
    assert not is_tiktok_url("https://not-tiktok.com/video/123")
    assert not is_tiktok_url("https://example.com/?next=tiktok.com")
    assert not is_tiktok_url("https://tiktok.com@evil.example/video/123")


def test_normalizes_segments_with_offset():
    assert normalize_segment({"start": 1.25, "end": 3.5, "text": " hello "}, 600) == {
        "start": 601.25,
        "end": 603.5,
        "text": "hello",
    }


def test_health_endpoint():
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_upload_rejects_unsupported_file_type():
    response = client.post(
        "/api/transcribe",
        files={"file": ("notes.txt", b"not media", "text/plain")},
    )
    assert response.status_code == 415
    assert "Unsupported file type" in response.json()["detail"]


def test_upload_reports_missing_backend_key(monkeypatch):
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    response = client.post(
        "/api/transcribe",
        files={"file": ("sample.mp3", b"audio placeholder", "audio/mpeg")},
    )
    assert response.status_code == 503
    assert "OPENAI_API_KEY" in response.json()["detail"]


def test_link_inspection_rejects_non_tiktok_url():
    response = client.post("/api/links/inspect", json={"url": "https://example.com/video"})
    assert response.status_code == 400


def test_capacitor_origins_are_allowed_by_default():
    response = client.options(
        "/api/transcribe",
        headers={
            "Origin": "capacitor://localhost",
            "Access-Control-Request-Method": "POST",
        },
    )
    assert response.headers.get("access-control-allow-origin") == "capacitor://localhost"


def test_paid_backend_requires_access_token(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.delenv("TRANSCRIBELY_ACCESS_TOKEN", raising=False)
    response = client.post("/api/links/inspect", json={"url": "https://example.com/video"})
    assert response.status_code == 503
    assert "TRANSCRIBELY_ACCESS_TOKEN" in response.json()["detail"]


def test_private_access_token_is_checked(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setenv("TRANSCRIBELY_ACCESS_TOKEN", "x" * 40)
    response = client.post("/api/links/inspect", json={"url": "https://example.com/video"})
    assert response.status_code == 401

    authorized = client.post(
        "/api/links/inspect",
        json={"url": "https://example.com/video"},
        headers={"Authorization": f"Bearer {'x' * 40}"},
    )
    assert authorized.status_code == 400
