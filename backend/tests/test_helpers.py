from app.main import is_tiktok_url, normalize_segment


def test_accepts_supported_tiktok_urls():
    assert is_tiktok_url("https://www.tiktok.com/@creator/video/123")
    assert is_tiktok_url("https://vm.tiktok.com/abc123/")


def test_rejects_non_tiktok_or_insecure_urls():
    assert not is_tiktok_url("http://www.tiktok.com/@creator/video/123")
    assert not is_tiktok_url("https://not-tiktok.com/video/123")
    assert not is_tiktok_url("https://example.com/?next=tiktok.com")


def test_normalizes_segments_with_offset():
    assert normalize_segment({"start": 1.25, "end": 3.5, "text": " hello "}, 600) == {
        "start": 601.25, "end": 603.5, "text": "hello"
    }
