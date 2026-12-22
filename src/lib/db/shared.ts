import { getCloudflareContext } from "@opennextjs/cloudflare";

export function getDB(): D1Database {
  const { env } = getCloudflareContext();
  if (!env.DB) {
    throw new Error("D1 binding `DB` is not configured");
  }
  return env.DB;
}

export function getKV(): KVNamespace {
  const { env } = getCloudflareContext();
  if (!env.SESSIONS) {
    throw new Error("KV binding `SESSIONS` is not configured");
  }
  return env.SESSIONS;
}

export async function notifyRealtime(payload?: unknown): Promise<void> {
  let realtime;
  let httpUrl;
  try {
    const env = getCloudflareContext().env;
    realtime = env.REALTIME;
    httpUrl = env.REALTIME_HTTP_URL;
  } catch {
    return;
  }
  const init: RequestInit = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || { type: "updated" }),
  };
  try {
    if (realtime) {
      await realtime.fetch("https://realtime.local/notify", init);
    } else if (httpUrl) {
      await fetch(`${httpUrl.replace(/\/$/, "")}/notify`, init);
    }
  } catch {
    // realtime worker not available (local dev) — degrade gracefully
  }
}

export function generateToken(): string {
  return crypto.randomUUID().replace(/-/g, "");
}

export function safeJson(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    return JSON.parse(value);
  } catch {
    return [];
  }
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
