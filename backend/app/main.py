from __future__ import annotations

import hmac
import logging
import math
import os
import re
import shutil
import subprocess
import tempfile
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlencode, urlparse

import httpx
from fastapi import Depends, FastAPI, File, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from openai import OpenAI
from pydantic import BaseModel, Field

try:
    MAX_UPLOAD_MB = int(os.getenv("MAX_UPLOAD_MB", "100"))
except ValueError:
    MAX_UPLOAD_MB = 100
MAX_UPLOAD_BYTES = max(1, min(MAX_UPLOAD_MB, 1024)) * 1024 * 1024
MAX_TRANSCRIPTION_BYTES = 24 * 1024 * 1024
ALLOWED_EXTENSIONS = {".mp4", ".mov", ".m4v", ".webm", ".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac"}
TIKTOK_HOSTS = {"tiktok.com", "www.tiktok.com", "vm.tiktok.com", "vt.tiktok.com"}

app = FastAPI(title="Transcribely API", version="0.1.0")
origins = [v.strip() for v in os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173,capacitor://localhost,https://localhost,http://localhost").split(",") if v.strip()]
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_credentials=False, allow_methods=["GET", "POST"], allow_headers=["Content-Type", "Authorization"])

def verify_api_access(authorization: str | None = Header(default=None)) -> None:
    expected = os.getenv("TRANSCRIBELY_ACCESS_TOKEN", "").strip()
    if not expected:
        if os.getenv("OPENAI_API_KEY"):
            raise HTTPException(status_code=503, detail="The backend is not protected yet. Configure TRANSCRIBELY_ACCESS_TOKEN before using paid API routes.")
        return
    if len(expected) < 32:
        raise HTTPException(status_code=503, detail="TRANSCRIBELY_ACCESS_TOKEN must be at least 32 characters long.")
    supplied = authorization or ""
    if not hmac.compare_digest(supplied, f"Bearer {expected}"):
        raise HTTPException(status_code=401, detail="This server requires its private access key. Enter the key in the app's backend access settings.")


class InspectRequest(BaseModel):
    url: str = Field(min_length=12, max_length=2048)


class TranslateRequest(BaseModel):
    text: str = Field(min_length=1, max_length=80_000)
    target_language: str = Field(min_length=2, max_length=40)


def is_tiktok_url(value: str) -> bool:
    try:
        parsed = urlparse(value.strip())
        host = (parsed.hostname or "").lower()
        return parsed.scheme == "https" and (host in TIKTOK_HOSTS or host.endswith(".tiktok.com"))
    except ValueError:
        return False


def normalize_segment(segment: Any, offset: float = 0.0) -> dict[str, Any]:
    if hasattr(segment, "model_dump"):
        segment = segment.model_dump()
    if not isinstance(segment, dict):
        return {"start": round(max(0.0, offset), 3), "end": round(max(0.0, offset), 3), "text": ""}

    try:
        start = float(segment.get("start") or 0.0) + offset
        end = float(segment.get("end") or 0.0) + offset
    except (TypeError, ValueError):
        start = end = offset
    if not math.isfinite(start):
        start = offset
    if not math.isfinite(end):
        end = start
    start = max(0.0, start)
    end = max(start, end)
    return {
        "start": round(start, 3),
        "end": round(end, 3),
        "text": str(segment.get("text") or "").strip(),
    }


def run_ffmpeg(args: list[str], timeout: int = 900) -> None:
    executable = shutil.which("ffmpeg")
    if not executable:
        raise HTTPException(status_code=503, detail="FFmpeg is not installed on the transcription server.")
    try:
        result = subprocess.run([executable, *args], capture_output=True, text=True, timeout=timeout, check=False)
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(status_code=408, detail="Media processing took too long.") from exc
    if result.returncode != 0:
        logging.warning("FFmpeg could not process uploaded media: %s", (result.stderr or "")[-1200:])
        raise HTTPException(status_code=422, detail="This media file could not be decoded. Check that it is a supported, uncorrupted video or audio file.")


def prepare_audio(source_path: Path, work_dir: Path) -> list[tuple[Path, float]]:
    normalized = work_dir / "normalized.mp3"
    run_ffmpeg(["-hide_banner", "-loglevel", "error", "-y", "-i", str(source_path), "-vn", "-ac", "1", "-ar", "16000", "-b:a", "48k", str(normalized)])
    if not normalized.exists() or normalized.stat().st_size == 0:
        raise HTTPException(status_code=422, detail="No usable audio track was found in this file.")

    # Ten-minute chunks keep compressed audio comfortably below the speech API file limit.
    pattern = work_dir / "audio_%03d.mp3"
    run_ffmpeg(["-hide_banner", "-loglevel", "error", "-y", "-i", str(normalized), "-f", "segment", "-segment_time", "600", "-reset_timestamps", "1", "-c", "copy", str(pattern)])
    chunks = sorted(work_dir.glob("audio_*.mp3")) or [normalized]
    return [(path, float(index * 600)) for index, path in enumerate(chunks) if path.exists() and path.stat().st_size]


def transcribe_chunks(chunks: list[tuple[Path, float]]) -> tuple[str, list[dict[str, Any]], str | None]:
    api_key = os.getenv("OPENAI_API_KEY")
    if not api_key:
        raise HTTPException(status_code=503, detail="The backend is missing OPENAI_API_KEY. Add it to the backend environment.")
    client = OpenAI(api_key=api_key)
    model = os.getenv("TRANSCRIPTION_MODEL", "whisper-1")
    texts: list[str] = []
    segments: list[dict[str, Any]] = []
    detected_language: str | None = None

    for audio_path, offset in chunks:
        if audio_path.stat().st_size > MAX_TRANSCRIPTION_BYTES:
            raise HTTPException(status_code=413, detail="An audio chunk is still larger than the speech API upload limit.")
        try:
            with audio_path.open("rb") as audio_file:
                response = client.audio.transcriptions.create(
                    model=model,
                    file=audio_file,
                    response_format="verbose_json",
                    timestamp_granularities=["segment"],
                )
        except Exception as exc:
            logging.exception("Speech transcription provider request failed")
            raise HTTPException(status_code=502, detail="Speech transcription failed. Check the backend logs and API account configuration.") from exc

        data = response.model_dump() if hasattr(response, "model_dump") else response
        transcript_text = str(data.get("text") or "").strip()
        if transcript_text:
            texts.append(transcript_text)
        if data.get("language") and not detected_language:
            detected_language = str(data["language"])
        segments.extend(normalize_segment(item, offset) for item in (data.get("segments") or []))

    return " ".join(texts).strip(), segments, detected_language


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "transcribely-api", "version": "0.1.0"}


@app.post("/api/transcribe")
def transcribe(file: UploadFile = File(...), _access: None = Depends(verify_api_access)) -> dict[str, Any]:
    original_name = Path(file.filename or "video").name
    extension = Path(original_name).suffix.lower()
    if extension not in ALLOWED_EXTENSIONS:
        raise HTTPException(status_code=415, detail="Unsupported file type. Upload MP4, MOV, M4V, WebM, MP3, WAV, M4A, AAC, OGG, or FLAC.")
    if not os.getenv("OPENAI_API_KEY"):
        raise HTTPException(status_code=503, detail="The backend is missing OPENAI_API_KEY. Configure it in the backend service environment.")
    if not shutil.which("ffmpeg"):
        raise HTTPException(status_code=503, detail="FFmpeg is not installed on the backend.")

    with tempfile.TemporaryDirectory(prefix="transcribely-") as temporary:
        work_dir = Path(temporary)
        source_path = work_dir / ("source" + extension)
        total = 0
        try:
            with source_path.open("wb") as destination:
                while chunk := file.file.read(1024 * 1024):
                    total += len(chunk)
                    if total > MAX_UPLOAD_BYTES:
                        raise HTTPException(status_code=413, detail=f"File is larger than the {MAX_UPLOAD_BYTES // (1024 * 1024)} MB upload limit.")
                    destination.write(chunk)
        finally:
            file.file.close()

        if total == 0:
            raise HTTPException(status_code=400, detail="The uploaded file is empty.")
        chunks = prepare_audio(source_path, work_dir)
        text, segments, language = transcribe_chunks(chunks)
        if not text:
            raise HTTPException(status_code=422, detail="No speech was detected in this media file.")

        duration = max((item["end"] for item in segments), default=0.0)
        title = re.sub(r"\s+", " ", Path(original_name).stem).strip()[:100] or "Untitled video"
        return {
            "id": str(uuid.uuid4()),
            "title": title,
            "createdAt": datetime.now(timezone.utc).isoformat(),
            "language": language,
            "duration": round(duration, 2),
            "text": text,
            "segments": segments,
            "source": "upload",
        }


@app.post("/api/links/inspect")
async def inspect_link(request: InspectRequest, _access: None = Depends(verify_api_access)) -> dict[str, Any]:
    url = request.url.strip()
    if not is_tiktok_url(url):
        raise HTTPException(status_code=400, detail="Only HTTPS TikTok links are supported.")
    endpoint = "https://www.tiktok.com/oembed?" + urlencode({"url": url})
    try:
        async with httpx.AsyncClient(timeout=8.0, follow_redirects=False) as client:
            response = await client.get(endpoint, headers={"User-Agent": "Transcribely/0.1"})
        if response.status_code == 200:
            data = response.json()
            if not isinstance(data, dict):
                raise ValueError("TikTok returned an unexpected preview response.")
            return {
                "valid": True,
                "embedAvailable": True,
                "title": data.get("title"),
                "author": data.get("author_name"),
                "thumbnail": data.get("thumbnail_url"),
                "message": "TikTok returned public preview details. The preview does not include an audio file, so upload the video to transcribe it.",
            }
    except (httpx.HTTPError, ValueError):
        pass
    return {
        "valid": True,
        "embedAvailable": False,
        "title": None,
        "author": None,
        "thumbnail": None,
        "message": "The link is formatted correctly, but a public preview was unavailable. A link alone cannot reliably provide the video's audio; use Upload a file to transcribe it.",
    }


@app.post("/api/translate")
def translate(request: TranslateRequest, _access: None = Depends(verify_api_access)) -> dict[str, str]:
    api_key = os.getenv("OPENAI_API_KEY")
    if not api_key:
        raise HTTPException(status_code=503, detail="Translation needs OPENAI_API_KEY on the backend.")
    try:
        client = OpenAI(api_key=api_key)
        response = client.responses.create(
            model=os.getenv("TRANSLATION_MODEL", "gpt-4o-mini"),
            instructions=f"Translate the user's transcript into {request.target_language}. Preserve meaning, names, paragraph breaks, and conversational tone. Return only the translation; do not summarize.",
            input=request.text,
        )
        translated = (response.output_text or "").strip()
        if not translated:
            raise ValueError("The translation model returned an empty response.")
        return {"translated_text": translated}
    except Exception as exc:
        logging.exception("Translation provider request failed")
        raise HTTPException(status_code=502, detail="Translation failed. Check the backend logs and API account configuration.") from exc
