import crypto from 'node:crypto';
import path from 'node:path';
import type { OperatorRole } from './authService.ts';
import { atomicWriteJson, safeReadJson, withFileLock } from './storageEngine.ts';

export type FeedbackCategory = 'bug' | 'feature' | 'ux' | 'security' | 'performance' | 'other';
export type FeedbackPriority = 'low' | 'medium' | 'high' | 'critical';
export type FeedbackStatus = 'open' | 'in-review' | 'planned' | 'resolved' | 'closed';

export interface FeedbackItem {
  id: string;
  title: string;
  message: string;
  category: FeedbackCategory;
  priority: FeedbackPriority;
  status: FeedbackStatus;
  rating: number | null;
  contextTab: string | null;
  authorUsername: string;
  authorDisplayName: string;
  authorRole: OperatorRole;
  adminNote: string | null;
  reviewedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FeedbackActor {
  username: string;
  displayName: string;
  role: OperatorRole;
}

export class FeedbackError extends Error {
  readonly statusCode: number;
  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'FeedbackError';
    this.statusCode = statusCode;
  }
}

const VALID_CATEGORIES = new Set<FeedbackCategory>([
  'bug',
  'feature',
  'ux',
  'security',
  'performance',
  'other',
]);
const VALID_PRIORITIES = new Set<FeedbackPriority>(['low', 'medium', 'high', 'critical']);
const VALID_STATUSES = new Set<FeedbackStatus>([
  'open',
  'in-review',
  'planned',
  'resolved',
  'closed',
]);

function getWorkspacesRoot(): string {
  return process.env.SECOPS_WORKSPACES_ROOT
    ? path.resolve(process.env.SECOPS_WORKSPACES_ROOT)
    : path.resolve(process.cwd(), '.git-sync-workspaces');
}

function getFeedbacksFile(): string {
  return path.join(getWorkspacesRoot(), '_infra', 'feedbacks.json');
}

async function readFeedbacks(): Promise<FeedbackItem[]> {
  const parsed = await safeReadJson<unknown>(getFeedbacksFile(), []);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (item): item is FeedbackItem =>
      Boolean(item) &&
      typeof item.id === 'string' &&
      typeof item.title === 'string' &&
      typeof item.message === 'string'
  );
}

async function writeFeedbacks(items: FeedbackItem[]): Promise<void> {
  await atomicWriteJson(getFeedbacksFile(), items, { keepBackup: true });
}

export async function listFeedbacks(): Promise<FeedbackItem[]> {
  const items = await readFeedbacks();
  return [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function createFeedback(
  input: {
    title?: string;
    message?: string;
    category?: string;
    priority?: string;
    rating?: number | null;
    contextTab?: string | null;
  },
  actor: FeedbackActor
): Promise<FeedbackItem> {
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (title.length < 3 || title.length > 120) {
    throw new FeedbackError('Le titre du feedback doit contenir entre 3 et 120 caractères.', 400);
  }

  const message = typeof input.message === 'string' ? input.message.trim() : '';
  if (message.length < 5 || message.length > 2000) {
    throw new FeedbackError('Le message doit contenir entre 5 et 2000 caractères.', 400);
  }

  const rawCategory = (input.category || 'feature') as FeedbackCategory;
  if (!VALID_CATEGORIES.has(rawCategory)) {
    throw new FeedbackError('Catégorie de feedback invalide.', 400);
  }

  const rawPriority = (input.priority || 'medium') as FeedbackPriority;
  if (!VALID_PRIORITIES.has(rawPriority)) {
    throw new FeedbackError('Priorité de feedback invalide.', 400);
  }

  let rating: number | null = null;
  if (input.rating !== undefined && input.rating !== null) {
    const parsedRating = Number(input.rating);
    if (!Number.isInteger(parsedRating) || parsedRating < 1 || parsedRating > 5) {
      throw new FeedbackError('La note doit être un entier compris entre 1 et 5.', 400);
    }
    rating = parsedRating;
  }

  const contextTab =
    typeof input.contextTab === 'string' && input.contextTab.trim()
      ? input.contextTab.trim().slice(0, 64)
      : null;

  const now = new Date().toISOString();
  const item: FeedbackItem = {
    id: `fb-${crypto.randomBytes(4).toString('hex')}`,
    title,
    message,
    category: rawCategory,
    priority: rawPriority,
    status: 'open',
    rating,
    contextTab,
    authorUsername: actor.username,
    authorDisplayName: actor.displayName || actor.username,
    authorRole: actor.role,
    adminNote: null,
    reviewedBy: null,
    createdAt: now,
    updatedAt: now,
  };

  return withFileLock(getFeedbacksFile(), async () => {
    const existing = await readFeedbacks();
    await writeFeedbacks([item, ...existing]);
    return item;
  });
}

export async function updateFeedback(
  id: string,
  patch: {
    status?: string;
    adminNote?: string | null;
  },
  actor: FeedbackActor
): Promise<FeedbackItem> {
  if (actor.role !== 'secops-lead') {
    throw new FeedbackError(
      'Seul le Responsable SecOps peut modifier le statut ou la réponse d’un feedback.',
      403
    );
  }

  return withFileLock(getFeedbacksFile(), async () => {
    const items = await readFeedbacks();
    const idx = items.findIndex((item) => item.id === id);
    if (idx === -1) {
      throw new FeedbackError('Feedback introuvable.', 404);
    }

    const current = { ...items[idx] };

    if (patch.status !== undefined) {
      const nextStatus = patch.status as FeedbackStatus;
      if (!VALID_STATUSES.has(nextStatus)) {
        throw new FeedbackError('Statut de feedback invalide.', 400);
      }
      current.status = nextStatus;
    }

    if (patch.adminNote !== undefined) {
      if (patch.adminNote === null || patch.adminNote === '') {
        current.adminNote = null;
      } else if (typeof patch.adminNote === 'string') {
        const trimmed = patch.adminNote.trim();
        if (trimmed.length > 1000) {
          throw new FeedbackError('La note de réponse ne peut pas dépasser 1000 caractères.', 400);
        }
        current.adminNote = trimmed || null;
      }
    }

    current.reviewedBy = actor.username;
    current.updatedAt = new Date().toISOString();

    items[idx] = current;
    await writeFeedbacks(items);
    return current;
  });
}

export async function deleteFeedback(id: string, actor: FeedbackActor): Promise<void> {
  await withFileLock(getFeedbacksFile(), async () => {
    const items = await readFeedbacks();
    const target = items.find((item) => item.id === id);
    if (!target) {
      throw new FeedbackError('Feedback introuvable.', 404);
    }

    const isAuthor = target.authorUsername.toLowerCase() === actor.username.toLowerCase();
    if (actor.role !== 'secops-lead' && !isAuthor) {
      throw new FeedbackError(
        'Vous ne pouvez supprimer que vos propres feedbacks ou disposer du rôle SecOps Lead.',
        403
      );
    }

    await writeFeedbacks(items.filter((item) => item.id !== id));
  });
}
