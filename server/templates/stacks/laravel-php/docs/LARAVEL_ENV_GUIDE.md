# Guide d'environnement Laravel — Laravel

Documentation alignée sur la référence officielle Laravel et [laravel.wiki](https://www.laravel.wiki/).

## 1. Structure complète du projet

```text
├── app/
│   ├── Console/Commands/       # Commandes Artisan personnalisées (app:health)
│   ├── Http/
│   │   ├── Controllers/        # Contrôleurs web & API (Api/AuditLogController, HealthController)
│   │   ├── Middleware/         # Middlewares HTTP (SecurityHeadersMiddleware)
│   │   ├── Requests/           # Validation FormRequest (AuditEntryRequest)
│   │   └── Resources/          # Transformation JSON (AuditLogResource)
│   ├── Models/                 # Modèles Eloquent (User, ServiceAuditLog)
│   ├── Policies/               # Règles d'autorisation (ServiceAuditLogPolicy)
│   ├── Providers/              # Service Providers (AppServiceProvider)
│   └── Services/               # Couche métier (AuditLogService)
├── bootstrap/
│   ├── app.php                 # Point d'entrée Laravel (routing, middlewares, exceptions JSON API)
│   ├── providers.php           # Enregistrement des providers
│   └── cache/                  # Cache framework (ignoré par Git)
├── config/                     # app, auth, broadcasting, cache, cors, database, filesystems,
│                               # hashing, logging, mail, queue, sanctum, services, session, view
├── database/
│   ├── factories/              # UserFactory
│   ├── migrations/             # users, cache, jobs, personal_access_tokens, service_audit_logs
│   └── seeders/                # DatabaseSeeder
├── docker/nginx/default.conf   # Configuration Nginx FastCGI -> PHP-FPM (app:9000)
├── docs/LARAVEL_ENV_GUIDE.md   # Ce guide
├── lang/                       # Traductions fr/ (défaut) et en/ (fallback)
├── public/                     # Racine HTTP (index.php, .htaccess, robots.txt)
├── resources/                  # Blade views, CSS Tailwind v4, JS Vite/Axios
├── routes/                     # web.php, api.php, console.php, channels.php
├── storage/                    # app/private, app/public, framework/{cache,sessions,testing,views}, logs
├── tests/                      # TestCase.php, Unit/, Feature/ (PHPUnit 12, SQLite :memory:)
├── artisan                     # CLI Artisan
├── composer.json               # Dépendances PHP, Laravel 13, Sanctum, Pint, PHPUnit
├── package.json & vite.config.js # Assets front-end Vite + Tailwind v4
├── phpunit.xml                 # Configuration des tests automatisés
└── pint.json                   # Règles de formatage Laravel Pint
```

## 2. Démarrage rapide (Local)

```bash
composer install
cp .env.example .env
php artisan key:generate
php artisan migrate --seed
npm install && npm run build
php artisan serve
```

## 3. Démarrage Docker Compose (Production / LAN)

Le stack Docker généré comprend 4 services isolés :
- **`web`** (`nginx:1.27-alpine`) : expose HTTP sur `127.0.0.1:${HOST_PORT}:${PORT}` et transfère le PHP via FastCGI vers `app:9000`.
- **`app`** (`php:8.5-fpm-alpine`) : exécute Laravel non-root (`1000:1000`) avec extensions `pdo_mysql`, `pdo_pgsql`, `mbstring`, `bcmath`, `opcache`, `pcntl`, `exif`, `intl`, `zip`.
- **`db`** (`mariadb:11.4`) : réseau interne `internal_net` uniquement.
- **`redis`** (`redis:8.2-alpine`) : cache, sessions et files de tâches (`predis`), protégé par mot de passe.

```bash
cp .env.example .env
# Renseignez APP_KEY (php artisan key:generate --show), DB_PASSWORD, DB_ROOT_PASSWORD et REDIS_PASSWORD
docker compose up -d --build
docker compose exec app php artisan migrate --force
```

## 4. Référence des variables `.env`

Le fichier `.env.example` suit exactement le modèle officiel Laravel (`sqlite`, `SESSION_DRIVER=database`, `QUEUE_CONNECTION=database`, `CACHE_STORE=database`, `REDIS_CLIENT=phpredis`, `APP_LOCALE=en`). Lors d'un déploiement Docker via SecOps & Git Sync, le coffre chiffré génère un `.env` d'exécution séparé configuré pour **MariaDB 11.4** et **Redis 8.2** (`predis`).

| Groupe | Variables principales | Rôle |
| --- | --- | --- |
| Application | `APP_NAME`, `APP_ENV`, `APP_KEY`, `APP_DEBUG`, `APP_URL`, `APP_LOCALE`, `APP_FALLBACK_LOCALE`, `APP_FAKER_LOCALE` | Identité, environnement, clé AES-256-CBC, mode debug et locales |
| Maintenance / CLI | `APP_MAINTENANCE_DRIVER`, `APP_MAINTENANCE_STORE`, `PHP_CLI_SERVER_WORKERS`, `BCRYPT_ROUNDS` | Maintenance, workers `artisan serve` et coût bcrypt |
| Logs | `LOG_CHANNEL`, `LOG_STACK`, `LOG_DEPRECATIONS_CHANNEL`, `LOG_LEVEL` | Journalisation Monolog dans `storage/logs/laravel.log` |
| Base de données | `DB_CONNECTION`, `DB_HOST`, `DB_PORT`, `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD` | SQLite par défaut en local ; MariaDB/MySQL/PostgreSQL en production |
| Sessions / Cache / Queues | `SESSION_DRIVER`, `SESSION_LIFETIME`, `SESSION_ENCRYPT`, `SESSION_PATH`, `SESSION_DOMAIN`, `QUEUE_CONNECTION`, `CACHE_STORE` | `database` en local ; `redis` en conteneurisé |
| Broadcasting / Storage / Redis | `BROADCAST_CONNECTION`, `FILESYSTEM_DISK`, `MEMCACHED_HOST`, `REDIS_CLIENT`, `REDIS_HOST`, `REDIS_PASSWORD`, `REDIS_PORT` | Diffusion, stockage et cache Redis/Memcached |
| Mail / AWS / Vite | `MAIL_*`, `AWS_*`, `VITE_APP_NAME` | Envoi d'e-mails, stockage S3 et variable front-end Vite |

> **Règle d'or Laravel :** appelez `env()` uniquement dans les fichiers `config/*.php`. Dans le code applicatif, utilisez toujours `config('cle.sous_cle')` afin que `php artisan config:cache` fonctionne correctement.

## 5. Commandes de qualité, tests et optimisation production

```bash
# Vérifications qualité
./vendor/bin/pint --test
php artisan app:health
php artisan test

# Optimisation production (à exécuter à chaque déploiement)
php artisan optimize:clear
php artisan optimize
# (inclut config:cache, event:cache, route:cache, view:cache)
```

## 6. Extension modulaire (optionnel)

Pour une architecture modulaire par domaine (HMVC), consultez [laravel.wiki](https://www.laravel.wiki/) et envisagez `composer require nwidart/laravel-modules` afin d'organiser les fonctionnalités métier sous `Modules/`.

## 7. Références

- Documentation Miroir SPA : [https://www.laravel.wiki/](https://www.laravel.wiki/)
- Documentation officielle : [https://laravel.com/docs](https://laravel.com/docs)
