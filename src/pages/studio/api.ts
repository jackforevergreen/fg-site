import type { User } from "firebase/auth";

export type Batch = { id: string; name: string; count: number };
export type Page<T> = { items: T[]; next: string | null };
export type Post = {
  id: string;
  caption: string;
  hashtags: string[];
  version: number;
  state: "review" | "approved" | "skipped";
  warnings: { factual: string[]; attribution: string[] };
  platforms: string[];
  livePublishing: boolean;
  youtubeBrowser: boolean;
  hasCrop: boolean;
  publications: Record<string, { state: string; remoteId?: string; url?: string }>;
  pending: { kind: "caption" | "image"; instructions: string; requestedAt?: number } | null;
  lastImageEdit?: { state: "completed" | "cancelled"; updatedAt: number } | null;
};

export async function studioRequest(user: User, action: string, params: Record<string, string> = {}, body?: object, signal?: AbortSignal) {
  const query = new URLSearchParams({ action, ...params });
  const response = await fetch(`/api/studio?${query}`, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${await user.getIdToken()}`,
      ...(body && { "Content-Type": "application/json" }),
    },
    body: body && JSON.stringify(body),
    signal,
  });
  if (!response.ok || response.headers.get("Content-Type")?.includes("text/html")) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error || "The Studio API is unavailable.");
  }
  return response;
}

export async function getStudio<T>(user: User, action: string, params?: Record<string, string>, signal?: AbortSignal): Promise<T> {
  return (await studioRequest(user, action, params, undefined, signal)).json();
}

export async function encodePhoto(file: File) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 4 * 1024 * 1024) {
    throw new Error("Choose a JPEG, PNG or WebP image up to 4 MiB.");
  }
  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read that image."));
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.readAsDataURL(file);
  });
  return { type: file.type, base64 };
}
