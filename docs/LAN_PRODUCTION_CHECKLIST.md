# Check-list de Mise en Production LAN — SecOps & Git Sync

## 1. Variables d'environnement obligatoires (`.env`)
- Définir `SESSION_SECRET` (chaîne aléatoire de **32+ caractères**) afin que les sessions actives restent valides après un redémarrage du serveur.
- Définir `GITHUB_WEBHOOK_SECRET` (chaîne aléatoire forte) pour vérifier la signature HMAC-SHA256 des webhooks GitHub (`POST /api/webhook/github`).
- Fixer `NODE_ENV=production` et `PORT=3000`.
- Optionnel : fixer `SECOPS_WORKSPACES_ROOT` vers un disque persistant sauvegardé (ex. `/var/lib/git-sync/workspaces`).

## 2. Reverse Proxy Nginx & HTTPS
- Copier `deploy/nginx-lan.conf.example` dans `/etc/nginx/sites-available/git-sync.conf`.
- Remplacer `git-sync.lan` par votre domaine interne et installer vos certificats TLS (CA interne ou `mkcert`).
- Vérifier que le bloc `location = /api/events` conserve **`proxy_buffering off;`** et **`proxy_read_timeout 3600s;`** pour la synchronisation temps réel (SSE).
- Tester et recharger Nginx : `sudo nginx -t && sudo systemctl reload nginx`.

## 3. Liaison GitHub Organisation (`Cellule-dev-wa16`)
- Créer ou installer la GitHub App dans l'organisation **`Cellule-dev-wa16`** avec les permissions `Administration: Read & Write`, `Contents: Read & Write`, `Pull requests: Read & Write`, `Workflows: Read & Write`.
- Depuis la console (en tant que `secops-lead`), ouvrir **Assistant Org GitHub** pour enregistrer App ID, Installation ID et clé privée `.pem` (stockés chiffrés en AES-256-GCM dans `_vault/.github-creds.json`).
- Effectuer un test complet : création d'un dépôt test privé → push initial → détection des endpoints dans **API & Front** → commentaire live entre un compte `backend-dev` et un compte `frontend-dev`.

## 4. Sauvegardes automatisées hors serveur
- Les fichiers critiques (`users.json`, `_security/auth-security-state.json`, `_vault/.github-creds.json`, `_frontend-hub/`, `_infra/`) sont écrits de manière **atomique avec copie `.bak`**.
- Planifier une sauvegarde quotidienne chiffrée vers un stockage distant / NAS :
  ```bash
  0 2 * * * tar -czf /mnt/nas-backups/git-sync-$(date +\%F).tar.gz /var/lib/git-sync/workspaces
  ```
- Conserver 30 jours de rotation et tester **une restauration complète** au moins une fois par trimestre.

## 5. Vérification automatisée
Lancer sur le serveur LAN avant l'ouverture à toute l'équipe :
```bash
npm run build
npm run verify:lan -- --url=http://127.0.0.1:3000 --org=Cellule-dev-wa16
```
