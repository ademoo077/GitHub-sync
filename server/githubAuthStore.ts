import path from 'node:path';
import { decryptSecretText, encryptSecretText } from './envVaultService.ts';
import { atomicWriteJson, safeReadJson, withFileLock } from './storageEngine.ts';

interface StoredEncryptedBlob {
  iv: string;
  tag: string;
  ciphertext: string;
}

export interface GithubAppStoredConfig {
  appId: string;
  installationId: string;
  encryptedPrivateKey: StoredEncryptedBlob;
  encryptedWebhookSecret?: StoredEncryptedBlob;
  appSlug?: string;
  accountLogin?: string;
  accountType?: string;
  permissions?: Record<string, string>;
  updatedAt: string;
}

export interface GithubCredentialsFile {
  githubApp?: GithubAppStoredConfig | null;
  globalPat?: {
    encrypted: StoredEncryptedBlob;
    updatedAt: string;
  } | null;
  defaultOrg?: string | null;
  repoTokens: Record<
    string,
    {
      encrypted: StoredEncryptedBlob;
      updatedAt: string;
    }
  >;
}

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const SAFE_ORG_REGEX = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/;

function getCredsFilePath(): string {
  const root = process.env.SECOPS_WORKSPACES_ROOT
    ? path.resolve(process.env.SECOPS_WORKSPACES_ROOT)
    : path.resolve(process.cwd(), '.git-sync-workspaces');
  return path.join(root, '_vault', '.github-creds.json');
}

async function readCredsFile(): Promise<GithubCredentialsFile> {
  const parsed = await safeReadJson<Partial<GithubCredentialsFile>>(getCredsFilePath(), {});
  return {
    githubApp: parsed.githubApp || null,
    globalPat: parsed.globalPat || null,
    defaultOrg: typeof parsed.defaultOrg === 'string' && parsed.defaultOrg.trim() ? parsed.defaultOrg.trim() : null,
    repoTokens: parsed.repoTokens && typeof parsed.repoTokens === 'object' ? parsed.repoTokens : {},
  };
}

async function writeCredsFile(data: GithubCredentialsFile): Promise<void> {
  await withFileLock(getCredsFilePath(), async () => {
    await atomicWriteJson(getCredsFilePath(), data, { mode: 0o600, keepBackup: true });
  });
}

export async function saveGithubAppConfig(input: {
  appId: string;
  installationId: string;
  privateKeyPem: string;
  webhookSecret?: string;
  appSlug?: string;
  accountLogin?: string;
  accountType?: string;
  permissions?: Record<string, string>;
}): Promise<GithubAppStoredConfig> {
  const appId = input.appId.trim();
  const installationId = input.installationId.trim();
  const privateKeyPem = input.privateKeyPem.trim();
  if (!/^\d+$/.test(appId)) {
    throw new Error('App ID GitHub invalide (identifiant numérique attendu).');
  }
  if (!/^\d+$/.test(installationId)) {
    throw new Error('Installation ID GitHub invalide (identifiant numérique attendu).');
  }
  if (!privateKeyPem.includes('PRIVATE KEY-----')) {
    throw new Error('Clé privée PEM de la GitHub App invalide (format RSA PKCS#1 / PKCS#8 attendu).');
  }

  const data = await readCredsFile();
  const encryptedPrivateKey = await encryptSecretText(privateKeyPem);
  const encryptedWebhookSecret = input.webhookSecret?.trim()
    ? await encryptSecretText(input.webhookSecret.trim())
    : data.githubApp?.encryptedWebhookSecret;

  const stored: GithubAppStoredConfig = {
    appId,
    installationId,
    encryptedPrivateKey,
    encryptedWebhookSecret,
    appSlug: input.appSlug,
    accountLogin: input.accountLogin,
    accountType: input.accountType,
    permissions: input.permissions,
    updatedAt: new Date().toISOString(),
  };

  data.githubApp = stored;
  await writeCredsFile(data);
  return stored;
}

export async function clearGithubAppConfig(): Promise<void> {
  const data = await readCredsFile();
  data.githubApp = null;
  await writeCredsFile(data);
}

export async function getGithubAppSecrets(): Promise<{
  source: 'vault' | 'env';
  appId: string;
  installationId: string;
  privateKeyPem: string;
  webhookSecret?: string;
  appSlug?: string;
  accountLogin?: string;
  accountType?: string;
  permissions?: Record<string, string>;
  updatedAt?: string;
} | null> {
  const data = await readCredsFile();
  if (data.githubApp) {
    try {
      const privateKeyPem = await decryptSecretText(data.githubApp.encryptedPrivateKey);
      const webhookSecret = data.githubApp.encryptedWebhookSecret
        ? await decryptSecretText(data.githubApp.encryptedWebhookSecret).catch(() => undefined)
        : undefined;
      return {
        source: 'vault',
        appId: data.githubApp.appId,
        installationId: data.githubApp.installationId,
        privateKeyPem,
        webhookSecret,
        appSlug: data.githubApp.appSlug,
        accountLogin: data.githubApp.accountLogin,
        accountType: data.githubApp.accountType,
        permissions: data.githubApp.permissions,
        updatedAt: data.githubApp.updatedAt,
      };
    } catch {
      return null;
    }
  }

  const envAppId = process.env.GITHUB_APP_ID?.trim();
  const envInstId = process.env.GITHUB_INSTALLATION_ID?.trim();
  const envKeyRaw = process.env.GITHUB_APP_PRIVATE_KEY?.trim();
  if (envAppId && envInstId && envKeyRaw) {
    const privateKeyPem = envKeyRaw.includes('PRIVATE KEY')
      ? envKeyRaw.replace(/\\n/g, '\n')
      : Buffer.from(envKeyRaw, 'base64').toString('utf-8');
    return {
      source: 'env',
      appId: envAppId,
      installationId: envInstId,
      privateKeyPem,
      webhookSecret: process.env.GITHUB_WEBHOOK_SECRET?.trim() || undefined,
    };
  }

  return null;
}

export async function saveGlobalPat(token: string): Promise<void> {
  const clean = token.trim();
  if (!clean) {
    throw new Error('Jeton PAT vide.');
  }
  const data = await readCredsFile();
  data.globalPat = {
    encrypted: await encryptSecretText(clean),
    updatedAt: new Date().toISOString(),
  };
  await writeCredsFile(data);
}

export async function clearGlobalPat(): Promise<void> {
  const data = await readCredsFile();
  data.globalPat = null;
  await writeCredsFile(data);
}

export async function getGlobalPat(): Promise<string | undefined> {
  const data = await readCredsFile();
  if (!data.globalPat) return undefined;
  try {
    return await decryptSecretText(data.globalPat.encrypted);
  } catch {
    return undefined;
  }
}

export async function setEncryptedRepoToken(repoId: string, token: string): Promise<void> {
  const cleanId = repoId.trim();
  if (!SAFE_ID_REGEX.test(cleanId)) throw new Error('Identifiant de dépôt invalide.');
  const cleanToken = token.trim();
  if (!cleanToken) return;
  const data = await readCredsFile();
  data.repoTokens[cleanId] = {
    encrypted: await encryptSecretText(cleanToken),
    updatedAt: new Date().toISOString(),
  };
  await writeCredsFile(data);
}

export async function getEncryptedRepoToken(repoId: string): Promise<string | undefined> {
  const cleanId = repoId.trim();
  if (!SAFE_ID_REGEX.test(cleanId)) return undefined;
  const data = await readCredsFile();
  const entry = data.repoTokens[cleanId];
  if (!entry) return undefined;
  try {
    return await decryptSecretText(entry.encrypted);
  } catch {
    return undefined;
  }
}

export async function deleteEncryptedRepoToken(repoId: string): Promise<void> {
  const cleanId = repoId.trim();
  if (!SAFE_ID_REGEX.test(cleanId)) return;
  const data = await readCredsFile();
  if (data.repoTokens[cleanId]) {
    delete data.repoTokens[cleanId];
    await writeCredsFile(data);
  }
}

export async function hasStoredRepoToken(repoId: string): Promise<boolean> {
  const cleanId = repoId.trim();
  if (!SAFE_ID_REGEX.test(cleanId)) return false;
  const data = await readCredsFile();
  return Boolean(data.repoTokens[cleanId]);
}

export async function saveDefaultOrg(org: string): Promise<string> {
  const clean = org.trim().replace(/^@/, '');
  if (!clean || !SAFE_ORG_REGEX.test(clean)) {
    throw new Error('Nom d’organisation GitHub invalide (lettres, chiffres et tirets uniquement).');
  }
  const data = await readCredsFile();
  data.defaultOrg = clean;
  await writeCredsFile(data);
  return clean;
}

export async function clearDefaultOrg(): Promise<void> {
  const data = await readCredsFile();
  data.defaultOrg = null;
  await writeCredsFile(data);
}

export async function getDefaultOrg(): Promise<string | null> {
  const data = await readCredsFile();
  if (data.defaultOrg && SAFE_ORG_REGEX.test(data.defaultOrg)) {
    return data.defaultOrg;
  }
  const envOrg = process.env.GITHUB_DEFAULT_ORG?.trim().replace(/^@/, '');
  if (envOrg && SAFE_ORG_REGEX.test(envOrg)) {
    return envOrg;
  }
  if (data.githubApp?.accountType === 'Organization' && data.githubApp.accountLogin) {
    return data.githubApp.accountLogin;
  }
  return null;
}
