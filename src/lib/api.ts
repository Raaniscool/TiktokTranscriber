import type { LinkPreview, Transcript, TranscriptSegment } from "../types";

const rawApiBase = (import.meta.env.VITE_API_BASE_URL || "").trim();
const ACCESS_TOKEN_STORAGE_KEY = "transcribely-api-access-token";

export function getApiAccessToken(): string {
  try {
    return localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function saveApiAccessToken(value: string): void {
  try {
    const token = value.trim();
    if (token) localStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, token);
    else localStorage.removeItem(ACCESS_TOKEN_STORAGE_KEY);
  } catch {
    throw new Error("This device could not save the private backend key. Check available browser storage.");
  }
}

function authorizationHeaders(): Record<string, string> {
  const token = getApiAccessToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function getApiBase(): string {
  if (!rawApiBase) {
    throw new Error(
      "The transcription service is not connected yet. The app needs a deployed backend URL before uploads, TikTok link checks, or translations can work."
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(rawApiBase);
  } catch {
    throw new Error("The backend address is invalid. Check the VITE_API_BASE_URL setting and rebuild the app.");
  }

  const localHost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(localHost && parsed.protocol === "http:")) {
    throw new Error("The backend address must use HTTPS. Only localhost may use HTTP.");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("The backend address must be a base URL without login details, query parameters, or a fragment.");
  }

  return rawApiBase.replace(/\/+$/, "");
}

function endpoint(path: string): string {
  return `${getApiBase()}${path}`;
}

function describeDetail(detail: unknown): string | null {
  if (typeof detail === "string" && detail.trim()) return detail;
  if (Array.isArray(detail)) {
    const messages = detail
      .map((item) => {
        if (item && typeof item === "object" && "msg" in item && typeof item.msg === "string") {
          return item.msg;
        }
        return null;
      })
      .filter((item): item is string => Boolean(item));
    if (messages.length) return messages.join("; ");
  }
  if (detail && typeof detail === "object" && "message" in detail && typeof detail.message === "string") {
    return detail.message;
  }
  return null;
}

async function responseError(response: Response): Promise<Error> {
  let message = `The server returned an error (${response.status}).`;
  try {
    const data: unknown = await response.json();
    if (data && typeof data === "object" && "detail" in data) {
      message = describeDetail(data.detail) || message;
    } else if (data && typeof data === "object" && "message" in data && typeof data.message === "string") {
      message = data.message;
    }
  } catch {
    // Keep the useful HTTP status message when the server did not return JSON.
  }
  return new Error(message);
}

async function request(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error("The request was cancelled.");
    }
    throw new Error(
      "Couldn't reach the transcription server. Check your internet connection and confirm the backend is deployed and running."
    );
  }
}

function parseTranscript(value: unknown): Transcript {
  if (!value || typeof value !== "object") {
    throw new Error("The server returned an invalid transcript. Please try again.");
  }

  const data = value as Partial<Transcript>;
  if (typeof data.text !== "string" || !data.text.trim()) {
    throw new Error("The server did not return any transcript text.");
  }
  if (!Array.isArray(data.segments)) {
    throw new Error("The server returned transcript text without valid timestamps.");
  }

  const segments: TranscriptSegment[] = data.segments
    .filter((segment): segment is TranscriptSegment => {
      if (!segment || typeof segment !== "object") return false;
      const item = segment as TranscriptSegment;
      return Number.isFinite(item.start) && Number.isFinite(item.end) && typeof item.text === "string";
    })
    .map((segment) => ({
      start: Math.max(0, segment.start),
      end: Math.max(segment.start, segment.end),
      text: segment.text.trim(),
    }))
    .filter((segment) => segment.text.length > 0);

  return {
    id: typeof data.id === "string" && data.id ? data.id : crypto.randomUUID(),
    title: typeof data.title === "string" && data.title ? data.title : "Untitled video",
    createdAt: typeof data.createdAt === "string" ? data.createdAt : new Date().toISOString(),
    language: typeof data.language === "string" ? data.language : null,
    duration: Number.isFinite(data.duration) ? Math.max(0, Number(data.duration)) : segments.at(-1)?.end || 0,
    text: data.text.trim(),
    segments,
    source: "upload",
  };
}

export async function transcribeMedia(file: File, onProgress?: (value: number) => void): Promise<Transcript> {
  const body = new FormData();
  body.append("file", file);
  onProgress?.(8);

  const response = await request(endpoint("/api/transcribe"), { method: "POST", headers: authorizationHeaders(), body });
  onProgress?.(92);
  if (!response.ok) throw await responseError(response);

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new Error("The server returned an unreadable response. Please try again.");
  }

  const transcript = parseTranscript(data);
  onProgress?.(100);
  return transcript;
}

export async function inspectTikTokLink(url: string): Promise<LinkPreview> {
  const response = await request(endpoint("/api/links/inspect"), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authorizationHeaders() },
    body: JSON.stringify({ url }),
  });
  if (!response.ok) throw await responseError(response);

  const data = (await response.json()) as Partial<LinkPreview>;
  if (typeof data.message !== "string") {
    throw new Error("The server returned an invalid link preview.");
  }
  return {
    valid: Boolean(data.valid),
    embedAvailable: Boolean(data.embedAvailable),
    title: typeof data.title === "string" ? data.title : null,
    author: typeof data.author === "string" ? data.author : null,
    thumbnail: typeof data.thumbnail === "string" ? data.thumbnail : null,
    message: data.message,
  };
}

export async function translateTranscript(text: string, targetLanguage: string): Promise<string> {
  const response = await request(endpoint("/api/translate"), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authorizationHeaders() },
    body: JSON.stringify({ text, target_language: targetLanguage }),
  });
  if (!response.ok) throw await responseError(response);

  const data = (await response.json()) as { translated_text?: unknown };
  if (typeof data.translated_text !== "string" || !data.translated_text.trim()) {
    throw new Error("The server did not return translated text.");
  }
  return data.translated_text;
}
