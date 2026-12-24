# TikTok Transcriber

A mobile-first video transcription app. Version 0.1 includes a responsive React interface, a FastAPI processing service, upload of video/audio files, timestamped transcripts, browser-local history, TXT/SRT export, translation, and TikTok link inspection.

## Included in v0.1

- Upload video/audio from a phone or computer.
- Extract audio using FFmpeg and transcribe it using the OpenAI speech-to-text API.
- Return timestamped transcript segments.
- Search and open recent transcripts saved in this browser.
- Copy transcripts and export TXT or SRT.
- Translate transcript text using the configured text model.
- Inspect TikTok links using TikTok's public oEmbed metadata endpoint.
- Accept shared text/URLs through PWA share-target implementations that support it.

## TikTok link limitation

A TikTok URL does not reliably expose the video's audio. The app does **not** scrape TikTok, bypass access controls, or download videos from the platform. Link inspection can show public embed metadata, but transcription requires an audio/video file that the user is allowed to access and upload. If a shared item arrives as only a URL, use the upload option as the fallback.

A native iOS Share Extension requires a separate Xcode target and is not included in this web-first starter. The responsive app can be added to an iPhone Home Screen; native iOS share-sheet integration is a follow-up milestone.

## Requirements

- Node.js 20+
- Python 3.11+
- FFmpeg available on PATH
- An OpenAI API key with API billing enabled

## Run locally

### 1. Start the backend

```bash
cd backend
python -m venv .venv
# Windows:
.venv\\Scripts\\activate
# macOS/Linux:
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
# Add your key to backend/.env. Never commit the real key.
uvicorn app.main:app --reload --port 8000
```

Install FFmpeg separately on your machine and make sure the `ffmpeg` command is available in PATH.

### 2. Start the frontend

In a second terminal, from the repository root:

```bash
npm install
npm run dev
```

Open http://localhost:5173. Vite proxies API calls to http://localhost:8000.

## Environment variables

Backend variables (see `backend/.env.example`):

| Variable | Default | Purpose |
| --- | --- | --- |
| `OPENAI_API_KEY` | — | Server-side key required for transcription and translation |
| `TRANSCRIPTION_MODEL` | `whisper-1` | Speech-to-text model; Whisper is used for segment timestamps |
| `TRANSLATION_MODEL` | `gpt-4o-mini` | Text translation model |
| `CORS_ORIGINS` | localhost origins | Comma-separated allowed frontend origins |
| `MAX_UPLOAD_MB` | `100` | Maximum uploaded media file size |

The key is only read by the backend. Do not put it in a `VITE_*` variable or client-side code. API usage can incur charges under the API account that owns the key.

## API routes

- `GET /health`
- `POST /api/transcribe` — multipart form field: `file`
- `POST /api/links/inspect` — JSON body: `{ "url": "https://www.tiktok.com/..." }`
- `POST /api/translate` — JSON body: `{ "text": "...", "target_language": "Spanish" }`

## Deployment

The frontend can be deployed as a static Vite site. The backend needs a server/container with FFmpeg, upload support, and a protected API key. A starter Render config is included in `render.yaml`; configure `OPENAI_API_KEY` and `CORS_ORIGINS` in the backend service. Set `VITE_API_BASE_URL` at frontend build time to the backend URL.

Do not deploy the transcription API as a static site or expose the API key in the browser.

## Privacy and limits

Uploaded media is written to a temporary directory and removed when processing finishes. Transcript history is stored in browser localStorage on the current device; clearing site data removes it. This starter has no accounts or cloud sync. Uploaded media audio is sent to the configured transcription provider.

## Development status

This is a working foundation, not a finished App Store app. A native iOS share extension, reliable provider-authorized link-to-audio ingestion, multi-speaker diarization, account sync, and advanced subtitle editing remain follow-up work.
