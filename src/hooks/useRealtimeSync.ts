import { useEffect, useRef, useState } from 'react';
import { getAuthToken } from '../api';
import type { OperatorRole } from '../types';

export type RealtimeEventType =
  | 'connected'
  | 'presence:update'
  | 'frontend-hub:updated'
  | 'feedback:updated'
  | 'repos:updated'
  | 'deployments:updated'
  | 'team:updated';

export interface OnlineOperator {
  username: string;
  displayName: string;
  role: OperatorRole;
  connections: number;
  connectedAt: string;
}

export interface RealtimeEvent {
  type: RealtimeEventType;
  actor?: string;
  actorDisplayName?: string;
  repoId?: string;
  entity?: string;
  action?: string;
  summary?: string;
  at: string;
  online?: OnlineOperator[];
}

interface UseRealtimeSyncOptions {
  enabled: boolean;
  onEvent: (event: RealtimeEvent) => void;
}

/**
 * Authenticated Server-Sent Events client using fetch + ReadableStream so the
 * Bearer token stays strictly in JS memory (never passed in query strings).
 * Automatically reconnects with exponential backoff on transient disconnects.
 */
export function useRealtimeSync({ enabled, onEvent }: UseRealtimeSyncOptions): {
  connected: boolean;
  onlineOperators: OnlineOperator[];
} {
  const [connected, setConnected] = useState(false);
  const [onlineOperators, setOnlineOperators] = useState<OnlineOperator[]>([]);
  const onEventRef = useRef(onEvent);

  useEffect(() => {
    onEventRef.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    if (!enabled) {
      setConnected(false);
      setOnlineOperators([]);
      return;
    }

    let cancelled = false;
    let attempt = 0;
    let reconnectTimer: number | null = null;
    let activeController: AbortController | null = null;

    const connect = async () => {
      if (cancelled) return;
      const controller = new AbortController();
      activeController = controller;

      const headers: Record<string, string> = {
        Accept: 'text/event-stream',
      };
      const token = getAuthToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      try {
        const res = await fetch('/api/events', {
          method: 'GET',
          headers,
          credentials: 'same-origin',
          signal: controller.signal,
        });

        if (res.status === 401 || !res.ok || !res.body) {
          setConnected(false);
          if (res.status === 401) {
            return; // Stop retrying if session expired
          }
          throw new Error(`SSE HTTP ${res.status}`);
        }

        attempt = 0;
        setConnected(true);

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!cancelled) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const blocks = buffer.split('\n\n');
          buffer = blocks.pop() || '';

          for (const block of blocks) {
            if (!block.trim() || block.startsWith(':')) continue;
            let eventType: RealtimeEventType = 'connected';
            let dataRaw = '';
            for (const line of block.split('\n')) {
              if (line.startsWith('event:')) {
                eventType = line.slice(6).trim() as RealtimeEventType;
              } else if (line.startsWith('data:')) {
                dataRaw += line.slice(5).trim();
              }
            }
            if (!dataRaw) continue;
            try {
              const parsed = JSON.parse(dataRaw) as RealtimeEvent;
              if (!parsed.type) parsed.type = eventType;
              if (Array.isArray(parsed.online)) {
                setOnlineOperators(parsed.online);
              }
              onEventRef.current(parsed);
            } catch {
              // ignore malformed frame
            }
          }
        }
      } catch {
        // Reconnect below unless unmounted
      } finally {
        if (!cancelled) {
          setConnected(false);
          attempt += 1;
          const delay = Math.min(30000, 1500 * Math.pow(1.6, Math.min(attempt, 6)));
          reconnectTimer = window.setTimeout(() => {
            void connect();
          }, delay);
        }
      }
    };

    void connect();

    return () => {
      cancelled = true;
      setConnected(false);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      activeController?.abort();
    };
  }, [enabled]);

  return { connected, onlineOperators };
}
