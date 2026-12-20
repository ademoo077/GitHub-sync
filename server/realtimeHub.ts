import crypto from 'node:crypto';
import type express from 'express';
import type { OperatorRole } from './authService.ts';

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

export interface RealtimeEventPayload {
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

interface RealtimeClient {
  id: string;
  username: string;
  displayName: string;
  role: OperatorRole;
  connectedAt: string;
  res: express.Response;
}

const clients = new Map<string, RealtimeClient>();
const HEARTBEAT_INTERVAL_MS = 25000;
let heartbeatTimer: NodeJS.Timeout | null = null;

function ensureHeartbeat(): void {
  if (heartbeatTimer) return;
  heartbeatTimer = setInterval(() => {
    if (clients.size === 0) {
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      return;
    }
    const ping = `: heartbeat ${Date.now()}\n\n`;
    for (const [id, client] of clients.entries()) {
      try {
        client.res.write(ping);
      } catch {
        clients.delete(id);
      }
    }
  }, HEARTBEAT_INTERVAL_MS);
  if (typeof heartbeatTimer.unref === 'function') {
    heartbeatTimer.unref();
  }
}

export function getOnlineOperators(): OnlineOperator[] {
  const byUser = new Map<string, OnlineOperator>();
  for (const client of clients.values()) {
    const key = client.username.toLowerCase();
    const existing = byUser.get(key);
    if (existing) {
      existing.connections += 1;
    } else {
      byUser.set(key, {
        username: client.username,
        displayName: client.displayName,
        role: client.role,
        connections: 1,
        connectedAt: client.connectedAt,
      });
    }
  }
  return Array.from(byUser.values()).sort((a, b) => a.username.localeCompare(b.username));
}

function sendToClient(client: RealtimeClient, event: RealtimeEventPayload): boolean {
  try {
    client.res.write(`event: ${event.type}\n`);
    client.res.write(`data: ${JSON.stringify(event)}\n\n`);
    return true;
  } catch {
    return false;
  }
}

export function broadcastRealtimeEvent(
  event: Omit<RealtimeEventPayload, 'at'>,
  options?: { allowedRoles?: OperatorRole[]; excludeUsername?: string }
): void {
  const payload: RealtimeEventPayload = {
    ...event,
    at: new Date().toISOString(),
  };

  for (const [id, client] of clients.entries()) {
    if (options?.allowedRoles && !options.allowedRoles.includes(client.role)) {
      continue;
    }
    if (
      options?.excludeUsername &&
      client.username.toLowerCase() === options.excludeUsername.toLowerCase()
    ) {
      continue;
    }
    const ok = sendToClient(client, payload);
    if (!ok) {
      clients.delete(id);
    }
  }
}

function broadcastPresence(): void {
  broadcastRealtimeEvent({
    type: 'presence:update',
    online: getOnlineOperators(),
  });
}

export function handleRealtimeStream(
  req: express.Request,
  res: express.Response,
  user: { username: string; displayName: string; role: OperatorRole }
): void {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  // Disable buffering in Nginx / reverse proxies for instant event delivery
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  const client: RealtimeClient = {
    id: crypto.randomUUID(),
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    connectedAt: new Date().toISOString(),
    res,
  };

  clients.set(client.id, client);
  ensureHeartbeat();

  // Send initial connected handshake with live online presence
  sendToClient(client, {
    type: 'connected',
    at: new Date().toISOString(),
    online: getOnlineOperators(),
  });

  // Notify teammates of presence change
  broadcastPresence();

  const cleanup = () => {
    if (!clients.has(client.id)) return;
    clients.delete(client.id);
    broadcastPresence();
  };

  req.on('close', cleanup);
  req.on('aborted', cleanup);
  res.on('close', cleanup);
}

export function getRealtimeStats(): { connections: number; uniqueUsers: number } {
  return {
    connections: clients.size,
    uniqueUsers: getOnlineOperators().length,
  };
}
