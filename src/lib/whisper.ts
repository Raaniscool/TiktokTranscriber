import { Capacitor, registerPlugin } from "@capacitor/core";
import type { Transcript, TranscriptSegment } from "../types";

export type MediaSource = "files" | "photos";
export interface PickedMedia { filePath: string; fileName: string; sizeBytes: number; }
interface ModelStatus { ready: boolean; model: string; sizeBytes: number; }
interface NativeTranscript {
  id: string; title: string; createdAt: string; language: string | null;
  duration: number; text: string; segments: TranscriptSegment[]; source: "upload";
}
interface WhisperLocalPlugin {
  getModelStatus(): Promise<ModelStatus>;
  downloadModel(): Promise<ModelStatus>;
  pickMedia(options: { source: MediaSource }): Promise<PickedMedia>;
  removeMedia(options: { filePath: string }): Promise<void>;
  transcribe(options: { filePath: string }): Promise<NativeTranscript>;
}
const WhisperLocal = registerPlugin<WhisperLocalPlugin>("TranscribelyWhisper");

function requireNativeApp(): void {
  if (!Capacitor.isNativePlatform()) {
    throw new Error("On-device Whisper transcription is available in the iPhone app. Open Transcribely on your iPhone to choose a video or audio file.");
  }
}
export function isNativeWhisperAvailable(): boolean { return Capacitor.isNativePlatform(); }
export async function getWhisperModelStatus(): Promise<ModelStatus> { requireNativeApp(); return WhisperLocal.getModelStatus(); }
export async function downloadWhisperModel(): Promise<ModelStatus> { requireNativeApp(); return WhisperLocal.downloadModel(); }
export async function pickLocalMedia(source: MediaSource): Promise<PickedMedia> { requireNativeApp(); return WhisperLocal.pickMedia({ source }); }
export async function removeLocalMedia(filePath: string): Promise<void> {
  if (Capacitor.isNativePlatform() && filePath) await WhisperLocal.removeMedia({ filePath });
}
function parseTranscript(value: unknown): Transcript {
  if (!value || typeof value !== "object") throw new Error("Whisper returned an invalid transcript. Please try again.");
  const data = value as Partial<NativeTranscript>;
  if (typeof data.text !== "string" || !data.text.trim()) throw new Error("No speech was detected in this file.");
  if (!Array.isArray(data.segments)) throw new Error("Whisper returned transcript text without valid timestamps.");
  const segments = data.segments
    .filter((segment): segment is TranscriptSegment => Boolean(segment) && Number.isFinite(segment.start) && Number.isFinite(segment.end) && typeof segment.text === "string")
    .map((segment) => ({ start: Math.max(0, segment.start), end: Math.max(segment.start, segment.end), text: segment.text.trim() }))
    .filter((segment) => segment.text.length > 0);
  return {
    id: typeof data.id === "string" && data.id ? data.id : crypto.randomUUID(),
    title: typeof data.title === "string" && data.title ? data.title : "Untitled video",
    createdAt: typeof data.createdAt === "string" ? data.createdAt : new Date().toISOString(),
    language: typeof data.language === "string" ? data.language : null,
    duration: Number.isFinite(data.duration) ? Math.max(0, Number(data.duration)) : segments.at(-1)?.end || 0,
    text: data.text.trim(), segments, source: "upload",
  };
}
export async function transcribeLocally(filePath: string): Promise<Transcript> {
  requireNativeApp();
  if (!filePath) throw new Error("Choose a video or audio file first.");
  return parseTranscript(await WhisperLocal.transcribe({ filePath }));
}
