"use client";

import { useEffect, useRef } from "react";

const getBase = () =>
  process.env.NEXT_PUBLIC_REALTIME_URL || "ws://localhost:8788";

/**
 * Subscribe to realtime "data changed" signals.
 *
 * Auth uses a short-lived WS ticket minted by /api/auth/ws-ticket (which reads
 * the httpOnly session cookie). The raw session token is never stored in or
 * read from JS storage.
 */
export function useRealtime(onUpdate: () => void): void {
  const ref = useRef<WebSocket | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    let timeout: ReturnType<typeof setTimeout> | undefined;

    async function getTicket(): Promise<string> {
      try {
        const res = await fetch("/api/auth/ws-ticket", { credentials: "same-origin" });
        const data = await res.json();
        if (res.ok && data?.success && typeof data?.data?.ticket === "string") {
          return data.data.ticket;
        }
      } catch {
        /* ignore - fall back to no ticket */
      }
      return "";
    }

    async function connect() {
      if (!mounted.current) return;
      const ticket = await getTicket();
      if (!mounted.current) return;

      const base = getBase();
      const ws = new WebSocket(`${base}/ws${ticket ? `?token=${encodeURIComponent(ticket)}` : ""}`);
      ref.current = ws;

      ws.onmessage = (event) => {
        if (event.data === "pong") return;
        try {
          onUpdate();
        } catch {
          /* swallow */
        }
      };
      ws.onclose = () => {
        if (!mounted.current) return;
        timeout = setTimeout(() => { void connect(); }, 2000);
      };
      ws.onerror = () => ws.close();

      const heartbeat = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send("ping");
      }, 30_000);

      ws.addEventListener("close", () => clearInterval(heartbeat), { once: true });
    }

    void connect();

    return () => {
      mounted.current = false;
      clearTimeout(timeout);
      ref.current?.close();
    };
  }, [onUpdate]);
}
