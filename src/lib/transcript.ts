import type { Transcript, TranscriptSegment } from "../types";

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remaining = total % 60;
  return hours > 0
    ? [hours, minutes, remaining].map((value) => String(value).padStart(2, "0")).join(":")
    : [minutes, remaining].map((value) => String(value).padStart(2, "0")).join(":");
}

function srtTime(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const whole = Math.floor(safe);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const remaining = whole % 60;
  const milliseconds = Math.floor((safe - whole) * 1000);
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(remaining).padStart(2, "0")},${String(milliseconds).padStart(3, "0")}`;
}

export function toSrt(segments: TranscriptSegment[]): string {
  return segments
    .filter((segment) => typeof segment.text === "string" && segment.text.trim())
    .map((segment, index) => {
      const start = Number.isFinite(segment.start) ? Math.max(0, segment.start) : 0;
      const rawEnd = Number.isFinite(segment.end) ? segment.end : start;
      const end = Math.max(start, rawEnd);
      return `${index + 1}\n${srtTime(start)} --> ${srtTime(end)}\n${segment.text.trim()}\n`;
    })
    .join("\n");
}

export function downloadText(filename: string, content: string, mime = "text/plain;charset=utf-8"): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // iOS Safari may need the object URL to remain alive briefly after the click.
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function safeTitle(value: string): string {
  return value
    .replace(/[\\/:*?"<>|]+/g, "_")
    .replace(/[\u0000-\u001f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80) || "transcript";
}

export function isTikTokUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" && (host === "tiktok.com" || host.endsWith(".tiktok.com"));
  } catch {
    return false;
  }
}

export function fromApi(data: Omit<Transcript, "source">, source: Transcript["source"] = "upload"): Transcript {
  return { ...data, source };
}
