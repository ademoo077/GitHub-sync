import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Per-file async FIFO mutex preventing lost updates when multiple requests
 * concurrently read-modify-write the same JSON store within the Node process.
 */
const fileLocks = new Map<string, Promise<unknown>>();

export async function withFileLock<T>(filePath: string, fn: () => Promise<T>): Promise<T> {
  const key = path.resolve(filePath);
  const prev = fileLocks.get(key) || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = prev.then(() => current, () => current);
  fileLocks.set(key, tail);

  try {
    await prev.catch(() => {});
    return await fn();
  } finally {
    release();
    if (fileLocks.get(key) === tail) {
      fileLocks.delete(key);
    }
  }
}

export interface AtomicWriteOptions {
  mode?: number;
  keepBackup?: boolean;
}

/**
 * Writes data atomically to disk:
 * 1. Writes complete payload to a unique temp file in the same directory
 * 2. Flushes bytes to storage (fsync)
 * 3. Optionally snapshots the previous valid file to `<file>.bak`
 * 4. Atomically renames temp file onto target path (POSIX atomic replacement)
 */
export async function atomicWriteText(
  filePath: string,
  content: string,
  options: AtomicWriteOptions = {}
): Promise<void> {
  const resolved = path.resolve(filePath);
  const dir = path.dirname(resolved);
  await fs.mkdir(dir, { recursive: true });

  const tmpPath = path.join(
    dir,
    `.${path.basename(resolved)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  );

  let handle: fs.FileHandle | null = null;
  try {
    handle = await fs.open(tmpPath, 'w', options.mode ?? 0o600);
    await handle.writeFile(content, 'utf-8');
    await handle.sync();
    await handle.close();
    handle = null;

    if (options.keepBackup) {
      try {
        await fs.copyFile(resolved, `${resolved}.bak`);
      } catch {
        // Ignore if target does not exist yet
      }
    }

    await fs.rename(tmpPath, resolved);
  } catch (err) {
    if (handle) {
      await handle.close().catch(() => {});
    }
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

export async function atomicWriteJson(
  filePath: string,
  data: unknown,
  options: AtomicWriteOptions = {}
): Promise<void> {
  const serialized = JSON.stringify(data, null, 2);
  await atomicWriteText(filePath, serialized, options);
}

/**
 * Reads and parses JSON safely. If the primary file is corrupt, attempts automatic
 * recovery from the `.bak` snapshot written by atomicWriteJson.
 */
export async function safeReadJson<T>(filePath: string, fallback: T): Promise<T> {
  const resolved = path.resolve(filePath);
  try {
    const raw = await fs.readFile(resolved, 'utf-8');
    return JSON.parse(raw) as T;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') {
      return fallback;
    }
    // Attempt backup recovery on parse/corruption failure
    try {
      const bakRaw = await fs.readFile(`${resolved}.bak`, 'utf-8');
      return JSON.parse(bakRaw) as T;
    } catch {
      return fallback;
    }
  }
}

/**
 * Serialized, atomic read-modify-write transaction for a JSON store file.
 */
export async function updateJsonFile<T, R = T>(
  filePath: string,
  fallback: T,
  updater: (current: T) => Promise<{ next: T; result: R }> | { next: T; result: R },
  options: AtomicWriteOptions = {}
): Promise<R> {
  return withFileLock(filePath, async () => {
    const current = await safeReadJson<T>(filePath, fallback);
    const { next, result } = await updater(current);
    await atomicWriteJson(filePath, next, {
      mode: options.mode ?? 0o600,
      keepBackup: options.keepBackup ?? true,
    });
    return result;
  });
}

/**
 * Serialized exclusive create for one-time bootstrap files (e.g. first-run admin).
 */
export async function exclusiveCreateJson(
  filePath: string,
  data: unknown,
  mode = 0o600
): Promise<void> {
  const resolved = path.resolve(filePath);
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  await fs.writeFile(resolved, JSON.stringify(data, null, 2), {
    encoding: 'utf-8',
    mode,
    flag: 'wx',
  });
}
