# Guide du Développeur Backend — SecOps & Git Sync

**Cellule Technique de Numérisation · Wilaya d'Alger**

Ce guide explique pas à pas comment utiliser la plateforme avec le rôle **Développeur Backend** (`backend-dev`), déployer des services multi-plateformes, gérer les conteneurs et bases de données, déboguer en temps réel et **vérifier que tout fonctionne correctement** avant et après mise en production.

---

## 1. Connexion et périmètre d'accès (`backend-dev`)

Votre compte est créé par le **Responsable SecOps** depuis l'onglet **Équipe**.

### Ce que vous pouvez faire avec le rôle `backend-dev`
- **Déployer** :
  - Catalogue 1-Clic multi-stacks (**NestJS 11 / Node 22**, **Laravel 12 / PHP 8.4**, **Next.js 15**, **FastAPI / Python 3.13**, **Go 1.24**, **Spring Boot 3.4 / Java 21**, **PostgreSQL 17 + Redis 7.4**, **WordPress 6.7 durci**)
  - **Scaffolding complet & création auto GitHub** : génération des fichiers complets du framework (`composer.json`, `artisan`, `package.json`, `prisma/schema.prisma`, `next.config.ts`...), `.github/workflows/ci-cd.yml`, `docker-compose.green.yml`, installation optionnelle des dépendances (`npm`/`composer`) et création + push automatique d'un nouveau dépôt GitHub
  - **CI/CD & Previews PR** : génération de workflows GitHub Actions adaptés à chaque stack, suivi/déclenchement (`workflow_dispatch`) des runs GitHub Actions et déploiement d'environnements de prévisualisation PR isolés (`pr-<N>.domaine`)
  - Bascule **Blue/Green** réelle (déploiement `app`/`:port` vs `app_green`/`:port+100` en local ou via **SSH Ed25519** sur nœud distant, contrôle `/health`, rechargement **Nginx/Traefik** et rollback auto) & audit de durcissement Compose
  - **Coffre `.env` & Anti-Fuite** (variables `staging` / `production`, scan de secrets avant push)
  - **Guide & Vérification** (auto-diagnostic interactif intégré)
- **Docker** :
  - **Studio Docker & Conteneurs** (création/modification de conteneurs, **Buildx Multi-Arch**, éditeur `docker-compose.yml`)
  - **Observabilité, Shell & API** (métriques CPU/RAM, terminal `exec`, logs SSE temps réel, Swagger/OpenAPI & testeur HTTP)
  - **DB, Migrations & Console** (`Prisma 6`, `TypeORM`, `Alembic`, `Artisan`, `Flyway`, gestionnaire de seeds, console PostgreSQL/MySQL/Redis)
  - **Sauvegardes DB & Volumes** (snapshots et restauration)
- **Git Sync & Journal** :
  - Synchronisation bidirectionnelle Serveur ↔ GitHub, création ou publication d'un dépôt GitHub existant, résolution de conflits, rollback par tags `backup/pre-sync-*`, éditeur de fichiers/diff, journal d'audit.

### Ce qui reste réservé au Responsable SecOps (`secops-lead`)
- Sondes HTTP/TLS & remédiation globale (**Plateformes**)
- Configuration Nginx, SSL/TLS & Pare-feu UFW
- Multi-Serveurs SSH & stockage objet MinIO S3
- Rapports SLA PDF/CSV officiels & gestion des comptes de l'équipe

---

## 2. Démarrage rapide — Flux complet d'une mise en production

### Étape A — Créer un projet complet (et son dépôt GitHub)
1. Ouvrez **Déployer → Déploiement 1-Clic**.
2. Choisissez un modèle de stack (ex. `NestJS 11 / Node 22`, `Laravel 12 / PHP 8.4`, `Next.js 15`, `Python 3.13 FastAPI`, `Go 1.24`, `Spring Boot 3.4`).
3. Renseignez :
   - **Nom de la plateforme** (ex. `Portail État Civil`)
   - **Domaine (FQDN)** et **Environnement initial** (`staging` recommandé)
4. *(Optionnel recommandé)* Cochez :
   - **Créer automatiquement un dépôt sur GitHub et pousser le projet** : renseignez le nom du repo, la visibilité (Privé/Public) et utilisez `GITHUB_TOKEN` serveur ou un PAT GitHub en mémoire.
   - **Installer les dépendances locales (`npm` / `composer`)** : lance l'installation automatique si la CLI est présente sur l'hôte.
5. Cliquez sur **Déployer la plateforme en 1 clic** (ou **Créer sur GitHub & Déployer**). Le projet complet est généré, poussé sur GitHub et accessible depuis la carte **Projets Déployés & Accès Rapide**.

> Vous pouvez aussi créer ou cloner un dépôt directement via **+ Ajouter** (onglet *Créer sur GitHub*, *Cloner un dépôt* ou *Sandbox local*) ou publier un projet Sandbox existant vers GitHub en 1 clic depuis **Git Sync** ou la carte projet.

### Étape B — Configurer le coffre `.env`
1. Ouvrez **Déployer → Coffre `.env & Anti-Fuite`**.
2. Sélectionnez votre dépôt et l'environnement (`staging` ou `production`).
3. Ajoutez vos variables sensibles (`DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, etc.) sans jamais les commiter dans Git.
4. Lancez **Scanner les secrets** avant de pousser vers GitHub pour vérifier qu'aucune clé privée ou mot de passe ne traîne dans les fichiers suivis.

### Étape C — Préparer les images Multi-Arch & `docker-compose.yml`
1. Ouvrez **Docker → Studio Docker & Conteneurs**.
2. Dans **Conteneurs**, cliquez sur **Nouveau conteneur** ou **Modifier** sur un conteneur existant pour ajuster :
   - l'image et les variables d'environnement,
   - les ports exposés (`publicPort → privatePort`),
   - les limites CPU (`vCPU`) et RAM (`Mo`),
   - les réseaux Docker attachés (`frontend-net`, `backend-net`, `db-isolated`).
3. Dans l'onglet **Images & Buildx Multi-Arch** :
   - sélectionnez un preset `Dockerfile` (`NestJS 11`, `Next.js 15`, `FastAPI Python 3.13`, `Go 1.24`, `Spring Boot 3.4`, `Laravel 12 PHP 8.4`) ou personnalisez-le,
   - cochez les architectures cibles (`linux/amd64`, `linux/arm64`, `linux/arm/v7`),
   - générez `docker-bake.hcl` ou lancez le build multi-plateforme.
4. Dans l'onglet **Éditeur `docker-compose.yml`** :
   - insérez rapidement `+ PostgreSQL 17`, `+ Redis 7.4`, `+ RabbitMQ 4.0` ou `+ Worker Queue` puis enregistrez.

### Étape D — Exécuter les migrations, seeds et requêtes SQL/Redis
1. Ouvrez **Docker → DB, Migrations & Console**.
2. Sélectionnez le dépôt actif et le framework adapté à votre stack :
   - **NestJS 11 / Node 22** → `Prisma 6` ou `TypeORM`
   - **FastAPI 0.115 / Python 3.13** → `Alembic`
   - **Laravel 12 / PHP 8.4** → `Artisan`
   - **Spring Boot 3.4 / Java 21** → `Flyway`
3. Actions disponibles en 1 clic :
   - **Initialiser** : crée le squelette de migration dans le dépôt s'il n'existe pas encore (ex. `prisma/schema.prisma`, `alembic/versions/`, `database/migrations/`, `sql/V1__init.sql`).
   - **Statut** : vérifie l'état des migrations.
   - **Migrer** : applique les migrations sur la base cible (ou via le suivi workspace si la CLI locale n'est pas installée).
   - **Rollback** : annule la dernière migration.
   - **Seeder** : exécute les scripts de test.
4. **Gestion des seeds (`database/seeds/`)** :
   - créez ou éditez vos fichiers `.sql` ou `.js`, enregistrez-les puis cliquez sur **Exécuter** pour peupler votre base de test.
5. **Console SQL / Redis rapide** :
   - basculez entre `PostgreSQL`, `MySQL` et `Redis`,
   - exécutez des requêtes SQL (`SELECT`, `CREATE TABLE`, `INSERT`, `\dt`, `SHOW TABLES`) ou des commandes Redis (`PING`, `SET`, `GET`, `KEYS *`, `INCR`, `DEL`, `INFO`).

### Étape E — Déboguer, observer et tester vos API
1. Ouvrez **Docker → Observabilité, Shell & API** (ou cliquez sur **Shell & Live** sur une ligne de conteneur dans *Studio Docker*).
2. **Métriques CPU / RAM** : suivez l'utilisation hôte et par conteneur (avec rafraîchissement automatique).
3. **Logs en temps réel (SSE)** : cliquez sur **Démarrer le stream** pour recevoir les logs en continu ; utilisez le bouton **Pause** ou **Vider** sans fermer la session.
4. **Terminal / Shell `exec` sécurisé** : exécutez des commandes de diagnostic dans le conteneur ciblé.
   - Commandes autorisées : `ls`, `pwd`, `whoami`, `id`, `uname`, `ps`, `df`, `free`, `uptime`, `cat`, `head`, `tail`, `grep`, `find`, `which`, `env`, `printenv`, `node`, `npm`, `npx`, `python`, `python3`, `pip`, `php`, `artisan`, `go`, `java`, `curl`, `wget`, `netstat`, `ss`, `ip`, `ping`, `prisma`, `alembic`.
   - *Note sécurité* : les opérateurs shell (`;`, `|`, `&&`, `` ` ``, `$()`, redirections `>` `<`) sont volontairement bloqués, et les secrets sensibles (`PASSWORD`, `TOKEN`, `SECRET`, `KEY`) sont filtrés dans la sortie d'environnement.
5. **Testeur d'API & OpenAPI / Swagger** :
   - cliquez sur **Générer OpenAPI** pour créer un modèle `openapi.yaml` si votre dépôt n'en a pas encore,
   - sélectionnez un endpoint détecté pour pré-remplir méthode, URL et corps JSON,
   - cliquez sur **Envoyer** pour inspecter le code HTTP, la latence en `ms`, les en-têtes et le JSON formaté.

### Étape F — Pipelines CI/CD, Previews PR & Bascule Blue/Green réelle
1. Ouvrez **Déployer → CI/CD & Previews PR** :
   - générez et poussez `.github/workflows/ci-cd.yml` adapté à la stack détectée (lint, tests unitaires, build Docker multi-arch, déploiement PR/production),
   - inspectez les exécutions GitHub Actions en direct ou déclenchez un `workflow_dispatch`,
   - créez manuellement ou via webhook GitHub `pull_request` (`opened` / `synchronize` / `reopened` / `closed`) un environnement de prévisualisation isolé (`pr-<N>.domaine`) avec sonde `/health` et suppression automatique à la fermeture de la PR.
2. Ouvrez **Git Sync → Opérations Bidirectionnelles** pour inspecter **Fichiers & Diff** et pousser vos changements (avec tag automatique `backup/pre-sync-*`).
3. Avant une mise en production, faites une sauvegarde dans **Docker → Sauvegardes DB & Volumes**.
4. Dans **Déployer → Blue/Green & Durcissement** :
   - exécutez le déploiement du slot candidat (`:port` ou `:port+100`) en local Docker ou sur le nœud Linux distant via **SSH Ed25519**,
   - le système vérifie réellement `/health` ; en cas d'échec, le slot candidat est stoppé et l'ancien slot reste actif (rollback automatique),
   - en cas de succès, la configuration **Nginx** (`/etc/nginx/conf.d/<slug>.conf`) ou **Traefik** (`/etc/traefik/dynamic/<slug>.yml`) est mise à jour et rechargée sans coupure.

---

## 3. Comment vérifier que tout fonctionne

### Méthode 1 — Auto-vérification en 1 clic dans l'interface (Recommandée)
1. Connectez-vous avec votre compte `backend-dev`.
2. Allez dans **Déployer → Guide & Vérification** (ou cliquez sur **Guide & Checklist Dev** dans la barre latérale).
3. Cliquez sur **Lancer l'auto-vérification complète**.
4. La plateforme teste automatiquement :
   - Santé du serveur (`GET /api/health`)
   - Accès aux dépôts & espaces Git (`GET /api/repos`)
   - Détection Docker, réseaux & images (`GET /api/docker/overview`)
   - Collecte métriques CPU/RAM (`GET /api/observability/metrics`)
   - Module Bases de données & frameworks détectés (`GET /api/db-studio/:repoId`)
   - Console SQL / Redis (`SELECT 1` / `PING`)
   - Testeur d'API interne (`POST /api/observability/api-test` sur `/api/health`)

Tous les indicateurs doivent passer au vert (**OK**). Si un module affiche **Mode repli / Sandbox**, vérifiez la section *Dépannage* ci-dessous.

---

### Méthode 2 — Checklist de vérification manuelle complète

| # | Scénario à tester | Action dans l'interface | Résultat attendu |
| :--- | :--- | :--- | :--- |
| 1 | **Authentification RBAC** | Se connecter avec le compte `backend-dev` | L'onglet *Déployer*, *Git Sync*, *Docker* et *Journal* sont visibles ; *Plateformes* et *Équipe* sont masqués |
| 2 | **Déploiement multi-stack** | Déployer une stack (`NestJS` ou `FastAPI`) dans **Déployer → Déploiement 1-Clic** | Le nouveau dépôt apparaît dans la barre latérale avec son `Dockerfile` et `docker-compose.yml` |
| 3 | **Coffre `.env`** | Ajouter `APP_ENV=staging` dans **Déployer → Coffre `.env`** puis cliquer **Scanner les secrets** | La variable est enregistrée chiffrée et le scan ne signale aucune fuite |
| 4 | **Conteneur & Compose** | Créer ou éditer un conteneur dans **Docker → Studio Docker**, puis éditer `docker-compose.yml` | Le conteneur apparaît dans le graphe réseau SVG et `docker-compose.yml` est sauvegardé |
| 5 | **Migrations & Seeds** | Dans **Docker → DB, Migrations & Console**, cliquer **Initialiser** puis **Migrer** (`Prisma` ou `Alembic`), puis lancer un seed | Statut `success` dans l'historique des migrations et exécution du script dans `database/seeds/` |
| 6 | **Console SQL / Redis** | Exécuter `SELECT NOW();` en PostgreSQL puis `PING` en Redis | Retour structuré en tableau/console avec temps d'exécution en `ms` |
| 7 | **Shell `exec` & Logs SSE** | Dans **Docker → Observabilité**, lancer `ps` dans le Shell puis **Démarrer le stream** des logs | Sortie `exitCode: 0` et apparition progressive des lignes de logs horodatées |
| 8 | **Testeur OpenAPI / Health** | Cliquer **Générer OpenAPI**, sélectionner `/health` et cliquer **Envoyer** | Statut HTTP `200 OK`, latence mesurée et réponse JSON affichée |
| 9 | **Git Sync & Snapshot** | Modifier un fichier dans **Git Sync → Fichiers & Diff**, puis lancer **Synchroniser** | Le commit est enregistré et un tag `backup/pre-sync-*` sécurise l'historique |

---

### Méthode 3 — Vérification rapide en ligne de commande (`curl`)

Depuis un terminal ayant accès au serveur (remplacez `USERNAME` et `PASSWORD` par vos identifiants) :

```bash
BASE_URL="http://localhost:3000"

# 1. Santé globale (route publique)
curl -sf "$BASE_URL/api/health"

# 2. Authentification et récupération du token en variable shell
TOKEN=$(curl -sf -X POST "$BASE_URL/api/auth/login" \
  -H "Content-Type: application/json" \
  -d '{"username":"USERNAME","password":"PASSWORD"}' | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.token)")

# 3. Vérifier la liste des dépôts et les métriques conteneurs
curl -sf "$BASE_URL/api/repos" -H "Authorization: Bearer $TOKEN"
curl -sf "$BASE_URL/api/observability/metrics" -H "Authorization: Bearer $TOKEN"

# 4. Vérifier la console Redis (PING)
curl -sf -X POST "$BASE_URL/api/db-studio/console" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"engine":"redis","query":"PING"}'

# 5. Vérifier le testeur d'API sur /api/health
curl -sf -X POST "$BASE_URL/api/observability/api-test" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"method\":\"GET\",\"url\":\"$BASE_URL/api/health\"}"
```

---

## 4. Dépannage rapide

- **Les métriques ou le shell `exec` affichent le mode `compose-estimate` / `workspace-sandbox` :**
  - Le démon Docker ou la CLI `docker` n'est pas accessible depuis le processus serveur. En production sur serveur Linux, vérifiez que `/var/run/docker.sock` est monté et lisible par l'utilisateur du service.
- **Les migrations ou la console SQL indiquent `workspace-tracker` / `workspace-sandbox` :**
  - Les outils CLI (`prisma`, `alembic`, `php`, `flyway`, `psql`, `mysql`, `redis-cli`) ou le moteur de base de données cible ne sont pas encore installés/joignables sur l'hôte. Les fichiers générés dans votre dépôt (`prisma/`, `alembic/`, `database/seeds/`) restent valides et prêts pour le serveur cible.
- **Le testeur d'API refuse une URL :**
  - Par protection réseau anti-SSRF, seules les URLs publiques HTTPS/HTTP, les domaines enregistrés dans les déploiements de la plateforme et la sonde locale `/api/health` sont autorisés. Les plages privées (`10.x`, `172.16.x`, `192.168.x`) et adresses de métadonnées cloud sont bloquées par défaut.
- **Une commande est refusée dans le Shell `exec` :**
  - Utilisez une commande simple de la liste blanche sans chaînage (`;`, `&&`, `|`). Par exemple, lancez `ps` ou `ls -la` séparément.
