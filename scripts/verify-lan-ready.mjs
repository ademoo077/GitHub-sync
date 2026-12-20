#!/usr/bin/env node
/**
 * Script de vérification pré-production LAN — SecOps & Git Sync
 * Exécution : npm run verify:lan
 * Options   : --url=http://127.0.0.1:3000 --org=Cellule-dev-wa16
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const args = process.argv.slice(2);
const baseUrl =
  args.find((a) => a.startsWith('--url='))?.slice(6) ||
  `http://127.0.0.1:${process.env.PORT || 3000}`;
const orgName =
  args.find((a) => a.startsWith('--org='))?.slice(6) ||
  process.env.GITHUB_DEFAULT_ORG ||
  'Cellule-dev-wa16';

const workspacesRoot = process.env.SECOPS_WORKSPACES_ROOT
  ? path.resolve(process.env.SECOPS_WORKSPACES_ROOT)
  : path.resolve(process.cwd(), '.git-sync-workspaces');

const checks = [];
const add = (level, name, detail) => checks.push({ level, name, detail });

async function run() {
  // 1. Node.js runtime
  const major = Number(process.versions.node.split('.')[0]);
  add(
    major >= 20 ? 'OK' : 'FAIL',
    'Runtime Node.js',
    `v${process.versions.node} (v20+ recommandé)`
  );

  // 2. Session secret persistence across restarts
  const sessionSecret = (process.env.SESSION_SECRET || '').trim();
  add(
    sessionSecret.length >= 32 ? 'OK' : sessionSecret.length >= 16 ? 'WARN' : 'WARN',
    'SESSION_SECRET persistant',
    sessionSecret.length >= 32
      ? 'Configuré (>= 32 caractères) — les sessions survivent aux redémarrages.'
      : 'Absent ou court : définissez un secret >= 32 caractères dans .env pour éviter la déconnexion au redémarrage.'
  );

  // 3. GitHub webhook signature secret
  const whSecret = (process.env.GITHUB_WEBHOOK_SECRET || '').trim();
  add(
    whSecret.length >= 16 ? 'OK' : 'WARN',
    'GITHUB_WEBHOOK_SECRET',
    whSecret.length >= 16
      ? 'Signature HMAC-SHA256 activée pour les webhooks GitHub.'
      : 'Non défini : recommandé avant d’exposer /api/webhook/github.'
  );

  // 4. Workspaces directory permissions & writability
  try {
    await fs.mkdir(workspacesRoot, { recursive: true });
    const probe = path.join(workspacesRoot, `.lan-probe-${process.pid}.tmp`);
    await fs.writeFile(probe, 'ok', { mode: 0o600 });
    await fs.unlink(probe);
    add('OK', 'Stockage persistant', `Dossier accessible en écriture : ${workspacesRoot}`);
  } catch (err) {
    add('FAIL', 'Stockage persistant', `Impossible d’écrire dans ${workspacesRoot}: ${err.message}`);
  }

  // 5. Users store or env-managed admin
  const hasAdminEnv = Boolean((process.env.ADMIN_PASSWORD || '').trim());
  let usersFileExists = false;
  try {
    await fs.access(path.join(workspacesRoot, 'users.json'));
    usersFileExists = true;
  } catch {
    usersFileExists = false;
  }
  add(
    hasAdminEnv || usersFileExists ? 'OK' : 'WARN',
    'Compte administrateur initial',
    hasAdminEnv
      ? 'Géré via ADMIN_PASSWORD.'
      : usersFileExists
      ? 'Fichier users.json présent.'
      : 'Aucun compte encore créé — complétez l’assistant de premier démarrage.'
  );

  // 6. Persisted security state (revoked tokens / brute-force lockouts)
  try {
    await fs.access(path.join(workspacesRoot, '_security', 'auth-security-state.json'));
    add('OK', 'État sécurité persistant', 'auth-security-state.json présent sur disque.');
  } catch {
    add('INFO', 'État sécurité persistant', 'Sera créé automatiquement au premier événement auth (révocation/tentative).');
  }

  // 7. Live server health endpoint check
  try {
    const res = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      add('OK', 'Serveur local (/api/health)', `${baseUrl} répond HTTP ${res.status}.`);
    } else {
      add('FAIL', 'Serveur local (/api/health)', `${baseUrl} a répondu HTTP ${res.status}.`);
    }
  } catch {
    add('WARN', 'Serveur local (/api/health)', `Injoignable sur ${baseUrl} (normal si exécuté avant démarrage).`);
  }

  // 8. Check authenticated SSE endpoint rejects anonymous callers
  try {
    const res = await fetch(`${baseUrl}/api/events`, { signal: AbortSignal.timeout(4000) });
    if (res.status === 401) {
      add('OK', 'Protection flux temps réel (/api/events)', 'Rejette bien les connexions anonymes (HTTP 401).');
    } else {
      add('WARN', 'Protection flux temps réel (/api/events)', `Réponse inattendue HTTP ${res.status}.`);
    }
  } catch {
    add('INFO', 'Protection flux temps réel (/api/events)', 'Test ignoré (serveur non démarré).');
  }

  // 9. GitHub credentials presence check (never prints secret values)
  const hasGhApp = Boolean(process.env.GITHUB_APP_ID && process.env.GITHUB_APP_INSTALLATION_ID);
  const hasGhToken = Boolean(process.env.GITHUB_TOKEN || process.env.GITHUB_PAT);
  let vaultCreds = false;
  try {
    await fs.access(path.join(workspacesRoot, '_vault', '.github-creds.json'));
    vaultCreds = true;
  } catch {
    vaultCreds = false;
  }
  add(
    hasGhApp || hasGhToken || vaultCreds ? 'OK' : 'WARN',
    `Liaison GitHub (@${orgName})`,
    hasGhApp || hasGhToken || vaultCreds
      ? 'Identifiants GitHub détectés (env ou coffre chiffré AES-256-GCM).'
      : 'Aucun identifiant détecté : configurez la GitHub App dans la console (Assistant Org GitHub).'
  );

  // Report
  console.log('\n=== Vérification Pré-Production LAN — SecOps & Git Sync ===\n');
  let failures = 0;
  for (const c of checks) {
    const icon = c.level === 'OK' ? '[OK]  ' : c.level === 'FAIL' ? '[ERR] ' : c.level === 'WARN' ? '[WARN]' : '[INFO]';
    console.log(`${icon} ${c.name} — ${c.detail}`);
    if (c.level === 'FAIL') failures += 1;
  }
  console.log('');
  if (failures > 0) {
    console.error(`Échec : ${failures} point(s) critique(s) à corriger avant la mise en production.`);
    process.exit(1);
  }
  console.log('Vérification terminée sans blocage critique.\n');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
