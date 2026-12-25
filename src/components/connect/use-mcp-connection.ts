"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { McpConnection } from "@/lib/mcp/connection";

/**
 * Has Claude ordered lately, and which clip came last out of a chat. `null`: the server did not say, so the page says nothing.
 * While it is not connected the page asks again when the person comes back from Claude.
 */
export function useMcpConnection(): { connection: McpConnection | null; settled: boolean } {
  const [connection, setConnection] = useState<McpConnection | null>(null);
  const [settled, setSettled] = useState(false);
  const askedAt = useRef(0);

  const ask = useCallback(async () => {
    askedAt.current = Date.now();
    try {
      const res = await fetch("/api/mcp-connection", { cache: "no-store", signal: AbortSignal.timeout(6_000) });
      if (res.ok) setConnection((await res.json()) as McpConnection);
    } catch {
      // Nothing is said about the connection then.
    } finally {
      setSettled(true);
    }
  }, []);
  useEffect(() => { void ask(); }, [ask]);

  const connected = Boolean(connection?.claudeLastOrderAt);
  useEffect(() => {
    if (connected) return;
    const back = () => {
      if (!document.hidden && Date.now() - askedAt.current > 5_000) void ask();
    };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [ask, connected]);

  return { connection, settled };
}
