import type { DeployTemplateInfo } from './stackTemplates.ts';

export type ScaffoldWriter = (relPath: string, content: string) => Promise<void>;

export interface LaravelEnvOptions {
  name: string;
  slug: string;
  domain: string;
  environment?: string;
  containerPort?: number;
  hostPort?: number;
}

/**
 * Generates the exact official Laravel .env.example template.
 * Production Docker Compose variables are injected separately via the encrypted vault runtime .env.
 */
export function buildLaravelEnvExample(_opts?: LaravelEnvOptions): string {
  return `APP_NAME=Laravel
APP_ENV=local
APP_KEY=
APP_DEBUG=true
APP_URL=http://localhost

APP_LOCALE=en
APP_FALLBACK_LOCALE=en
APP_FAKER_LOCALE=en_US

APP_MAINTENANCE_DRIVER=file
# APP_MAINTENANCE_STORE=database
# PHP_CLI_SERVER_WORKERS=4

BCRYPT_ROUNDS=12

LOG_CHANNEL=stack
LOG_STACK=single
LOG_DEPRECATIONS_CHANNEL=null
LOG_LEVEL=debug

DB_CONNECTION=sqlite
# DB_HOST=127.0.0.1
# DB_PORT=3306
# DB_DATABASE=laravel
# DB_USERNAME=root
# DB_PASSWORD=

SESSION_DRIVER=database
SESSION_LIFETIME=120
SESSION_ENCRYPT=false
SESSION_PATH=/
SESSION_DOMAIN=null

BROADCAST_CONNECTION=log
FILESYSTEM_DISK=local
QUEUE_CONNECTION=database

CACHE_STORE=database
# CACHE_PREFIX=

MEMCACHED_HOST=127.0.0.1

REDIS_CLIENT=phpredis
REDIS_HOST=127.0.0.1
REDIS_PASSWORD=null
REDIS_PORT=6379

MAIL_MAILER=log
MAIL_SCHEME=null
MAIL_HOST=127.0.0.1
MAIL_PORT=2525
MAIL_USERNAME=null
MAIL_PASSWORD=null
MAIL_FROM_ADDRESS="hello@example.com"
MAIL_FROM_NAME="\${APP_NAME}"

AWS_ACCESS_KEY_ID=
AWS_SECRET_ACCESS_KEY=
AWS_DEFAULT_REGION=us-east-1
AWS_BUCKET=
AWS_USE_PATH_STYLE_ENDPOINT=false

VITE_APP_NAME="\${APP_NAME}"
`;
}

export async function scaffoldLaravelProject(opts: {
  write: ScaffoldWriter;
  name: string;
  slug: string;
  domain: string;
  template: DeployTemplateInfo;
  environment?: string;
  hostPort?: number;
}): Promise<void> {
  const { write, name, slug, domain, template } = opts;
  const dbName = `${slug.replace(/-/g, '_')}_db`;
  const phpSafeName = name.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

  // Root metadata & editor config
  await write(
    '.editorconfig',
    `root = true

[*]
charset = utf-8
end_of_line = lf
indent_size = 4
indent_style = space
insert_final_newline = true
trim_trailing_whitespace = true

[*.md]
trim_trailing_whitespace = false

[*.{yml,yaml}]
indent_size = 2

[docker-compose*.yml]
indent_size = 2
`
  );

  await write(
    '.gitattributes',
    `* text=auto eol=lf
*.php text eol=lf diff=php
*.blade.php text eol=lf
*.css text eol=lf
*.js text eol=lf
*.json text eol=lf
*.yml text eol=lf
*.yaml text eol=lf
artisan text eol=lf
`
  );

  await write(
    '.env.example',
    buildLaravelEnvExample({
      name,
      slug,
      domain,
      environment: opts.environment || 'production',
      containerPort: template.defaultPort,
      hostPort: opts.hostPort ?? template.defaultPort,
    })
  );

  await write(
    'composer.json',
    JSON.stringify(
      {
        $schema: 'https://getcomposer.org/schema.json',
        name: `wilaya-alger/${slug}`,
        type: 'project',
        description: `${name} — Application Laravel 13 / PHP 8.5 (Cellule Technique de Numérisation · Wilaya d'Alger)`,
        keywords: ['laravel', 'framework', 'api', 'php85'],
        license: 'MIT',
        require: {
          php: '^8.4',
          'laravel/framework': '^13.0',
          'laravel/sanctum': '^4.3',
          'laravel/tinker': '^2.10',
          'predis/predis': '^2.3',
        },
        'require-dev': {
          'fakerphp/faker': '^1.24',
          'laravel/pail': '^1.2',
          'laravel/pint': '^1.22',
          'laravel/sail': '^1.41',
          'mockery/mockery': '^1.6',
          'nunomaduro/collision': '^8.6',
          'phpunit/phpunit': '^12.0',
        },
        autoload: {
          'psr-4': {
            'App\\\\': 'app/',
            'Database\\\\Factories\\\\': 'database/factories/',
            'Database\\\\Seeders\\\\': 'database/seeders/',
          },
        },
        'autoload-dev': {
          'psr-4': {
            'Tests\\\\': 'tests/',
          },
        },
        scripts: {
          'post-autoload-dump': [
            'Illuminate\\\\Foundation\\\\ComposerScripts::postAutoloadDump',
            '@php artisan package:discover --ansi',
          ],
          'post-update-cmd': [
            '@php artisan vendor:publish --tag=laravel-assets --ansi --force',
          ],
          'post-root-package-install': [
            "@php -r \"file_exists('.env') || copy('.env.example', '.env');\"",
          ],
          'post-create-project-cmd': [
            '@php artisan key:generate --ansi',
            "@php -r \"file_exists('database/database.sqlite') || touch('database/database.sqlite');\"",
            '@php artisan migrate --graceful --ansi',
          ],
          dev: [
            'Composer\\\\Config::disableProcessTimeout',
            '@php artisan serve',
          ],
          test: [
            '@php artisan config:clear --ansi',
            '@php artisan test',
          ],
          lint: './vendor/bin/pint --test',
        },
        extra: {
          laravel: {
            'dont-discover': [],
          },
        },
        config: {
          'optimize-autoloader': true,
          'preferred-install': 'dist',
          'sort-packages': true,
          'allow-plugins': {
            'pestphp/pest-plugin': true,
            'php-http/discovery': true,
          },
        },
        'minimum-stability': 'stable',
        'prefer-stable': true,
      },
      null,
      2
    ) + '\n'
  );

  await write(
    'package.json',
    JSON.stringify(
      {
        name: slug,
        private: true,
        type: 'module',
        scripts: {
          dev: 'vite',
          build: 'vite build',
        },
        devDependencies: {
          '@tailwindcss/vite': '^4.3.5',
          axios: '^1.8.2',
          'laravel-vite-plugin': '^2.0.0',
          tailwindcss: '^4.3.5',
          vite: '^8.4.0',
        },
      },
      null,
      2
    ) + '\n'
  );

  await write(
    'vite.config.js',
    `import { defineConfig } from 'vite';
import laravel from 'laravel-vite-plugin';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
    plugins: [
        laravel({
            input: ['resources/css/app.css', 'resources/js/app.js'],
            refresh: true,
        }),
        tailwindcss(),
    ],
    server: {
        watch: {
            ignored: ['**/storage/framework/views/**'],
        },
    },
});
`
  );

  await write(
    'pint.json',
    JSON.stringify(
      {
        preset: 'laravel',
        rules: {
          concat_space: { spacing: 'none' },
        },
      },
      null,
      2
    ) + '\n'
  );

  await write(
    'artisan',
    `#!/usr/bin/env php
<?php

use Illuminate\\Foundation\\Application;
use Symfony\\Component\\Console\\Input\\ArgvInput;

define('LARAVEL_START', microtime(true));

// Register the Composer autoloader...
require __DIR__.'/vendor/autoload.php';

// Bootstrap Laravel and handle the command...
/** @var Application $app */
$app = require_once __DIR__.'/bootstrap/app.php';

$status = $app->handleCommand(new ArgvInput);

exit($status);
`
  );

  // Public entry point & web server files
  await write(
    'public/index.php',
    `<?php

use Illuminate\\Foundation\\Application;
use Illuminate\\Http\\Request;

define('LARAVEL_START', microtime(true));

// Determine if the application is in maintenance mode...
if (file_exists($maintenance = __DIR__.'/../storage/framework/maintenance.php')) {
    require $maintenance;
}

// Register the Composer autoloader...
require __DIR__.'/../vendor/autoload.php';

// Bootstrap Laravel and handle the request...
/** @var Application $app */
$app = require_once __DIR__.'/../bootstrap/app.php';

$app->handleRequest(Request::capture());
`
  );

  await write(
    'public/.htaccess',
    `<IfModule mod_rewrite.c>
    <IfModule mod_negotiation.c>
        Options -MultiViews -Indexes
    </IfModule>

    RewriteEngine On

    # Handle Authorization Header
    RewriteCond %{HTTP:Authorization} .
    RewriteRule .* - [E=HTTP_AUTHORIZATION:%{HTTP:Authorization}]

    # Handle X-XSRF-Token Header
    RewriteCond %{HTTP:x-xsrf-token} .
    RewriteRule .* - [E=HTTP_X_XSRF_TOKEN:%{HTTP:X-XSRF-Token}]

    # Redirect Trailing Slashes If Not A Folder...
    RewriteCond %{REQUEST_FILENAME} !-d
    RewriteCond %{REQUEST_URI} (.+)/$
    RewriteRule ^ %1 [L,R=301]

    # Send Requests To Front Controller...
    RewriteCond %{REQUEST_FILENAME} !-d
    RewriteCond %{REQUEST_FILENAME} !-f
    RewriteRule ^ index.php [L]
</IfModule>
`
  );

  await write(
    'public/robots.txt',
    `User-agent: *
Disallow:
`
  );

  // Bootstrap
  await write(
    'bootstrap/app.php',
    `<?php

use App\\Http\\Middleware\\SecurityHeadersMiddleware;
use Illuminate\\Foundation\\Application;
use Illuminate\\Foundation\\Configuration\\Exceptions;
use Illuminate\\Foundation\\Configuration\\Middleware;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        channels: __DIR__.'/../routes/channels.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        $middleware->append(SecurityHeadersMiddleware::class);
        $middleware->statefulApi();
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->shouldRenderJsonWhen(
            fn (\\Illuminate\\Http\\Request $request) => $request->is('api/*') || $request->expectsJson()
        );
    })->create();
`
  );

  await write(
    'bootstrap/providers.php',
    `<?php

return [
    App\\Providers\\AppServiceProvider::class,
];
`
  );

  await write(
    'bootstrap/cache/.gitignore',
    `*
!.gitignore
`
  );

  // App layer
  await write(
    'app/Providers/AppServiceProvider.php',
    `<?php

namespace App\\Providers;

use Illuminate\\Support\\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        //
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        //
    }
}
`
  );

  await write(
    'app/Models/User.php',
    `<?php

namespace App\\Models;

use Database\\Factories\\UserFactory;
use Illuminate\\Database\\Eloquent\\Factories\\HasFactory;
use Illuminate\\Foundation\\Auth\\User as Authenticatable;
use Illuminate\\Notifications\\Notifiable;
use Laravel\\Sanctum\\HasApiTokens;

class User extends Authenticatable
{
    /** @use HasFactory<UserFactory> */
    use HasApiTokens, HasFactory, Notifiable;

    /**
     * The attributes that are mass assignable.
     *
     * @var list<string>
     */
    protected $fillable = [
        'name',
        'email',
        'password',
    ];

    /**
     * The attributes that should be hidden for serialization.
     *
     * @var list<string>
     */
    protected $hidden = [
        'password',
        'remember_token',
    ];

    /**
     * Get the attributes that should be cast.
     *
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'email_verified_at' => 'datetime',
            'password' => 'hashed',
        ];
    }
}
`
  );

  await write(
    'app/Models/ServiceAuditLog.php',
    `<?php

namespace App\\Models;

use Illuminate\\Database\\Eloquent\\Model;

class ServiceAuditLog extends Model
{
    protected $table = 'service_audit_logs';

    /**
     * @var list<string>
     */
    protected $fillable = [
        'action',
        'actor',
        'context',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'context' => 'array',
        ];
    }
}
`
  );

  await write(
    'app/Http/Controllers/Controller.php',
    `<?php

namespace App\\Http\\Controllers;

abstract class Controller
{
    //
}
`
  );

  await write(
    'app/Http/Controllers/HealthController.php',
    `<?php

namespace App\\Http\\Controllers;

use Illuminate\\Http\\JsonResponse;
use Illuminate\\Support\\Facades\\DB;

class HealthController extends Controller
{
    public function __invoke(): JsonResponse
    {
        $dbStatus = 'unknown';
        try {
            DB::connection()->getPdo();
            $dbStatus = 'connected';
        } catch (\\Throwable) {
            $dbStatus = 'unavailable';
        }

        return response()->json([
            'status' => 'ok',
            'service' => '${slug}',
            'framework' => 'Laravel '.app()->version(),
            'php' => PHP_VERSION,
            'database' => $dbStatus,
        ]);
    }
}
`
  );

  await write(
    'app/Console/Commands/AppHealthCommand.php',
    `<?php

namespace App\\Console\\Commands;

use Illuminate\\Console\\Command;
use Illuminate\\Support\\Facades\\DB;

class AppHealthCommand extends Command
{
    protected $signature = 'app:health';

    protected $description = 'Vérifie l\\'état de l\\'application Laravel et la connexion base de données';

    public function handle(): int
    {
        $this->info('Service : '.config('app.name'));
        $this->info('Environnement : '.app()->environment());
        $this->info('Laravel : '.app()->version().' · PHP : '.PHP_VERSION);

        try {
            DB::connection()->getPdo();
            $this->info('Base de données : connectée');

            return self::SUCCESS;
        } catch (\\Throwable $e) {
            $this->warn('Base de données : indisponible ('.$e->getMessage().')');

            return self::SUCCESS;
        }
    }
}
`
  );

  await write(
    'app/Services/AuditLogService.php',
    `<?php

namespace App\\Services;

use App\\Models\\ServiceAuditLog;
use Illuminate\\Database\\Eloquent\\Collection;

class AuditLogService
{
    /**
     * @return Collection<int, ServiceAuditLog>
     */
    public function latest(int $limit = 50): Collection
    {
        return ServiceAuditLog::query()
            ->latest()
            ->limit(max(1, min($limit, 200)))
            ->get();
    }

    /**
     * @param  array<string, mixed>|null  $context
     */
    public function record(string $action, ?string $actor = null, ?array $context = null): ServiceAuditLog
    {
        return ServiceAuditLog::query()->create([
            'action' => $action,
            'actor' => $actor,
            'context' => $context,
        ]);
    }
}
`
  );

  await write(
    'app/Policies/ServiceAuditLogPolicy.php',
    `<?php

namespace App\\Policies;

use App\\Models\\ServiceAuditLog;
use App\\Models\\User;

class ServiceAuditLogPolicy
{
    public function viewAny(?User $user): bool
    {
        return true;
    }

    public function view(?User $user, ServiceAuditLog $log): bool
    {
        return true;
    }

    public function create(?User $user): bool
    {
        return true;
    }

    public function delete(User $user, ServiceAuditLog $log): bool
    {
        return false;
    }
}
`
  );

  await write(
    'app/Http/Resources/AuditLogResource.php',
    `<?php

namespace App\\Http\\Resources;

use App\\Models\\ServiceAuditLog;
use Illuminate\\Http\\Request;
use Illuminate\\Http\\Resources\\Json\\JsonResource;

/**
 * @mixin ServiceAuditLog
 */
class AuditLogResource extends JsonResource
{
    /**
     * @return array<string, mixed>
     */
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->id,
            'action' => $this->action,
            'actor' => $this->actor,
            'context' => $this->context,
            'created_at' => $this->created_at?->toISOString(),
            'updated_at' => $this->updated_at?->toISOString(),
        ];
    }
}
`
  );

  await write(
    'app/Http/Controllers/Api/AuditLogController.php',
    `<?php

namespace App\\Http\\Controllers\\Api;

use App\\Http\\Controllers\\Controller;
use App\\Http\\Requests\\AuditEntryRequest;
use App\\Http\\Resources\\AuditLogResource;
use App\\Services\\AuditLogService;
use Illuminate\\Http\\JsonResponse;

class AuditLogController extends Controller
{
    public function __construct(
        private readonly AuditLogService $auditLogService
    ) {}

    public function index(): JsonResponse
    {
        $entries = $this->auditLogService->latest(50);

        return response()->json([
            'data' => AuditLogResource::collection($entries),
        ]);
    }

    public function store(AuditEntryRequest $request): JsonResponse
    {
        $validated = $request->validated();

        $entry = $this->auditLogService->record(
            action: $validated['action'],
            actor: $request->user()?->email,
            context: $validated['context'] ?? null,
        );

        return response()->json([
            'accepted' => true,
            'data' => new AuditLogResource($entry),
        ], 201);
    }
}
`
  );

  await write(
    'app/Http/Requests/AuditEntryRequest.php',
    `<?php

namespace App\\Http\\Requests;

use Illuminate\\Foundation\\Http\\FormRequest;

class AuditEntryRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'action' => ['required', 'string', 'max:120'],
            'context' => ['nullable', 'array'],
        ];
    }
}
`
  );

  await write(
    'app/Http/Middleware/SecurityHeadersMiddleware.php',
    `<?php

namespace App\\Http\\Middleware;

use Closure;
use Illuminate\\Http\\Request;
use Symfony\\Component\\HttpFoundation\\Response;

class SecurityHeadersMiddleware
{
    /**
     * @param  Closure(Request): (Response)  $next
     */
    public function handle(Request $request, Closure $next): Response
    {
        $response = $next($request);

        $response->headers->set('X-Content-Type-Options', 'nosniff');
        $response->headers->set('X-Frame-Options', 'SAMEORIGIN');
        $response->headers->set('Referrer-Policy', 'strict-origin-when-cross-origin');
        $response->headers->set('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');

        if ($request->isSecure()) {
            $response->headers->set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
        }

        return $response;
    }
}
`
  );

  // Complete standard Laravel config/ directory
  await write(
    'config/app.php',
    `<?php

return [
    'name' => env('APP_NAME', '${phpSafeName}'),
    'env' => env('APP_ENV', 'production'),
    'debug' => (bool) env('APP_DEBUG', false),
    'url' => env('APP_URL', 'https://${domain}'),
    'timezone' => env('APP_TIMEZONE', 'Africa/Algiers'),
    'locale' => env('APP_LOCALE', 'en'),
    'fallback_locale' => env('APP_FALLBACK_LOCALE', 'en'),
    'faker_locale' => env('APP_FAKER_LOCALE', 'en_US'),
    'cipher' => 'AES-256-CBC',
    'key' => env('APP_KEY'),
    'previous_keys' => [
        ...array_filter(
            explode(',', (string) env('APP_PREVIOUS_KEYS', ''))
        ),
    ],
    'maintenance' => [
        'driver' => env('APP_MAINTENANCE_DRIVER', 'file'),
        'store' => env('APP_MAINTENANCE_STORE', 'database'),
    ],
];
`
  );

  await write(
    'config/auth.php',
    `<?php

return [
    'defaults' => [
        'guard' => env('AUTH_GUARD', 'web'),
        'passwords' => env('AUTH_PASSWORD_BROKER', 'users'),
    ],

    'guards' => [
        'web' => [
            'driver' => 'session',
            'provider' => 'users',
        ],
    ],

    'providers' => [
        'users' => [
            'driver' => 'eloquent',
            'model' => env('AUTH_MODEL', App\\Models\\User::class),
        ],
    ],

    'passwords' => [
        'users' => [
            'provider' => 'users',
            'table' => env('AUTH_PASSWORD_RESET_TOKEN_TABLE', 'password_reset_tokens'),
            'expire' => 60,
            'throttle' => 60,
        ],
    ],

    'password_timeout' => env('AUTH_PASSWORD_TIMEOUT', 10800),
];
`
  );

  await write(
    'config/cache.php',
    `<?php

use Illuminate\\Support\\Str;

return [
    'default' => env('CACHE_STORE', 'database'),

    'stores' => [
        'array' => [
            'driver' => 'array',
            'serialize' => false,
        ],

        'database' => [
            'driver' => 'database',
            'connection' => env('DB_CACHE_CONNECTION'),
            'table' => env('DB_CACHE_TABLE', 'cache'),
            'lock_connection' => env('DB_CACHE_LOCK_CONNECTION'),
            'lock_table' => env('DB_CACHE_LOCK_TABLE'),
        ],

        'file' => [
            'driver' => 'file',
            'path' => storage_path('framework/cache/data'),
            'lock_path' => storage_path('framework/cache/data'),
        ],

        'redis' => [
            'driver' => 'redis',
            'connection' => env('REDIS_CACHE_CONNECTION', 'cache'),
            'lock_connection' => env('REDIS_CACHE_LOCK_CONNECTION', 'default'),
        ],
    ],

    'prefix' => env('CACHE_PREFIX', Str::slug((string) env('APP_NAME', 'laravel'), '_').'_cache_'),
];
`
  );

  await write(
    'config/cors.php',
    `<?php

return [
    'paths' => ['api/*', 'sanctum/csrf-cookie'],
    'allowed_methods' => ['*'],
    'allowed_origins' => array_filter(explode(',', (string) env('CORS_ALLOWED_ORIGINS', '*'))),
    'allowed_origins_patterns' => [],
    'allowed_headers' => ['*'],
    'exposed_headers' => [],
    'max_age' => 0,
    'supports_credentials' => (bool) env('CORS_SUPPORTS_CREDENTIALS', false),
];
`
  );

  await write(
    'config/database.php',
    `<?php

use Illuminate\\Support\\Str;

return [
    'default' => env('DB_CONNECTION', 'sqlite'),

    'connections' => [
        'sqlite' => [
            'driver' => 'sqlite',
            'url' => env('DB_URL'),
            'database' => env('DB_DATABASE', database_path('database.sqlite')),
            'prefix' => '',
            'foreign_key_constraints' => env('DB_FOREIGN_KEYS', true),
            'busy_timeout' => null,
            'journal_mode' => null,
            'synchronous' => null,
        ],

        'mysql' => [
            'driver' => 'mysql',
            'url' => env('DB_URL'),
            'host' => env('DB_HOST', '127.0.0.1'),
            'port' => env('DB_PORT', '3306'),
            'database' => env('DB_DATABASE', env('DB_NAME', '${dbName}')),
            'username' => env('DB_USERNAME', env('DB_USER', 'app_user')),
            'password' => env('DB_PASSWORD', ''),
            'unix_socket' => env('DB_SOCKET', ''),
            'charset' => env('DB_CHARSET', 'utf8mb4'),
            'collation' => env('DB_COLLATION', 'utf8mb4_unicode_ci'),
            'prefix' => '',
            'prefix_indexes' => true,
            'strict' => true,
            'engine' => null,
            'options' => extension_loaded('pdo_mysql') ? array_filter([
                PDO::MYSQL_ATTR_SSL_CA => env('MYSQL_ATTR_SSL_CA'),
            ]) : [],
        ],

        'mariadb' => [
            'driver' => 'mariadb',
            'url' => env('DB_URL'),
            'host' => env('DB_HOST', '127.0.0.1'),
            'port' => env('DB_PORT', '3306'),
            'database' => env('DB_DATABASE', env('DB_NAME', '${dbName}')),
            'username' => env('DB_USERNAME', env('DB_USER', 'app_user')),
            'password' => env('DB_PASSWORD', ''),
            'unix_socket' => env('DB_SOCKET', ''),
            'charset' => env('DB_CHARSET', 'utf8mb4'),
            'collation' => env('DB_COLLATION', 'utf8mb4_unicode_ci'),
            'prefix' => '',
            'prefix_indexes' => true,
            'strict' => true,
            'engine' => null,
            'options' => extension_loaded('pdo_mysql') ? array_filter([
                PDO::MYSQL_ATTR_SSL_CA => env('MYSQL_ATTR_SSL_CA'),
            ]) : [],
        ],

        'pgsql' => [
            'driver' => 'pgsql',
            'url' => env('DB_URL'),
            'host' => env('DB_HOST', '127.0.0.1'),
            'port' => env('DB_PORT', '5432'),
            'database' => env('DB_DATABASE', env('DB_NAME', '${dbName}')),
            'username' => env('DB_USERNAME', env('DB_USER', 'app_user')),
            'password' => env('DB_PASSWORD', ''),
            'charset' => env('DB_CHARSET', 'utf8'),
            'prefix' => '',
            'prefix_indexes' => true,
            'search_path' => 'public',
            'sslmode' => 'prefer',
        ],

        'sqlsrv' => [
            'driver' => 'sqlsrv',
            'url' => env('DB_URL'),
            'host' => env('DB_HOST', 'localhost'),
            'port' => env('DB_PORT', '1433'),
            'database' => env('DB_DATABASE', env('DB_NAME', '${dbName}')),
            'username' => env('DB_USERNAME', env('DB_USER', 'app_user')),
            'password' => env('DB_PASSWORD', ''),
            'charset' => env('DB_CHARSET', 'utf8'),
            'prefix' => '',
            'prefix_indexes' => true,
        ],
    ],

    'migrations' => [
        'table' => 'migrations',
        'update_date_on_publish' => true,
    ],

    'redis' => [
        'client' => env('REDIS_CLIENT', 'phpredis'),

        'options' => [
            'cluster' => env('REDIS_CLUSTER', 'redis'),
            'prefix' => env('REDIS_PREFIX', Str::slug((string) env('APP_NAME', 'laravel'), '_').'_database_'),
        ],

        'default' => [
            'url' => env('REDIS_URL'),
            'host' => env('REDIS_HOST', '127.0.0.1'),
            'username' => env('REDIS_USERNAME'),
            'password' => env('REDIS_PASSWORD'),
            'port' => env('REDIS_PORT', '6379'),
            'database' => env('REDIS_DB', '0'),
        ],

        'cache' => [
            'url' => env('REDIS_URL'),
            'host' => env('REDIS_HOST', '127.0.0.1'),
            'username' => env('REDIS_USERNAME'),
            'password' => env('REDIS_PASSWORD'),
            'port' => env('REDIS_PORT', '6379'),
            'database' => env('REDIS_CACHE_DB', '1'),
        ],
    ],
];
`
  );

  await write(
    'config/filesystems.php',
    `<?php

return [
    'default' => env('FILESYSTEM_DISK', 'local'),

    'disks' => [
        'local' => [
            'driver' => 'local',
            'root' => storage_path('app/private'),
            'serve' => true,
            'throw' => false,
            'report' => false,
        ],

        'public' => [
            'driver' => 'local',
            'root' => storage_path('app/public'),
            'url' => env('APP_URL').'/storage',
            'visibility' => 'public',
            'throw' => false,
            'report' => false,
        ],

        's3' => [
            'driver' => 's3',
            'key' => env('AWS_ACCESS_KEY_ID'),
            'secret' => env('AWS_SECRET_ACCESS_KEY'),
            'region' => env('AWS_DEFAULT_REGION'),
            'bucket' => env('AWS_BUCKET'),
            'url' => env('AWS_URL'),
            'endpoint' => env('AWS_ENDPOINT'),
            'use_path_style_endpoint' => env('AWS_USE_PATH_STYLE_ENDPOINT', false),
            'throw' => false,
            'report' => false,
        ],
    ],

    'links' => [
        public_path('storage') => storage_path('app/public'),
    ],
];
`
  );

  await write(
    'config/logging.php',
    `<?php

use Monolog\\Handler\\NullHandler;
use Monolog\\Handler\\StreamHandler;
use Monolog\\Handler\\SyslogUdpHandler;
use Monolog\\Processor\\PsrLogMessageProcessor;

return [
    'default' => env('LOG_CHANNEL', 'stack'),

    'deprecations' => [
        'channel' => env('LOG_DEPRECATIONS_CHANNEL', 'null'),
        'trace' => env('LOG_DEPRECATIONS_TRACE', false),
    ],

    'channels' => [
        'stack' => [
            'driver' => 'stack',
            'channels' => explode(',', (string) env('LOG_STACK', 'single')),
            'ignore_exceptions' => false,
        ],

        'single' => [
            'driver' => 'single',
            'path' => storage_path('logs/laravel.log'),
            'level' => env('LOG_LEVEL', 'debug'),
            'replace_placeholders' => true,
        ],

        'daily' => [
            'driver' => 'daily',
            'path' => storage_path('logs/laravel.log'),
            'level' => env('LOG_LEVEL', 'debug'),
            'days' => env('LOG_DAILY_DAYS', 14),
            'replace_placeholders' => true,
        ],

        'stderr' => [
            'driver' => 'monolog',
            'level' => env('LOG_LEVEL', 'debug'),
            'handler' => StreamHandler::class,
            'formatter' => env('LOG_STDERR_FORMATTER'),
            'with' => [
                'stream' => 'php://stderr',
            ],
            'processors' => [PsrLogMessageProcessor::class],
        ],

        'syslog' => [
            'driver' => 'syslog',
            'level' => env('LOG_LEVEL', 'debug'),
            'facility' => env('LOG_SYSLOG_FACILITY', LOG_USER),
            'replace_placeholders' => true,
        ],

        'errorlog' => [
            'driver' => 'errorlog',
            'level' => env('LOG_LEVEL', 'debug'),
            'replace_placeholders' => true,
        ],

        'null' => [
            'driver' => 'monolog',
            'handler' => NullHandler::class,
        ],

        'emergency' => [
            'path' => storage_path('logs/laravel.log'),
        ],
    ],
];
`
  );

  await write(
    'config/broadcasting.php',
    `<?php

return [
    'default' => env('BROADCAST_CONNECTION', 'log'),

    'connections' => [
        'log' => [
            'driver' => 'log',
        ],

        'null' => [
            'driver' => 'null',
        ],
    ],
];
`
  );

  await write(
    'config/hashing.php',
    `<?php

return [
    'driver' => env('HASH_DRIVER', 'bcrypt'),

    'bcrypt' => [
        'rounds' => env('BCRYPT_ROUNDS', 12),
        'verify' => env('HASH_VERIFY', true),
        'limit' => env('BCRYPT_LIMIT'),
    ],

    'argon' => [
        'memory' => env('ARGON_MEMORY', 65536),
        'threads' => env('ARGON_THREADS', 1),
        'time' => env('ARGON_TIME', 4),
        'verify' => env('HASH_VERIFY', true),
    ],
];
`
  );

  await write(
    'config/view.php',
    `<?php

return [
    'paths' => [
        resource_path('views'),
    ],

    'compiled' => env(
        'VIEW_COMPILED_PATH',
        realpath(storage_path('framework/views'))
    ),
];
`
  );

  await write(
    'config/mail.php',
    `<?php

return [
    'default' => env('MAIL_MAILER', 'log'),

    'mailers' => [
        'smtp' => [
            'transport' => 'smtp',
            'scheme' => env('MAIL_SCHEME'),
            'url' => env('MAIL_URL'),
            'host' => env('MAIL_HOST', '127.0.0.1'),
            'port' => env('MAIL_PORT', 2525),
            'username' => env('MAIL_USERNAME'),
            'password' => env('MAIL_PASSWORD'),
            'timeout' => null,
            'local_domain' => env('MAIL_EHLO_DOMAIN', parse_url((string) env('APP_URL', 'http://localhost'), PHP_URL_HOST)),
        ],

        'log' => [
            'transport' => 'log',
            'channel' => env('MAIL_LOG_CHANNEL'),
        ],

        'array' => [
            'transport' => 'array',
        ],

        'failover' => [
            'transport' => 'failover',
            'mailers' => ['smtp', 'log'],
            'retry_after' => 60,
        ],
    ],

    'from' => [
        'address' => env('MAIL_FROM_ADDRESS', 'noreply@${domain}'),
        'name' => env('MAIL_FROM_NAME', '${phpSafeName}'),
    ],
];
`
  );

  await write(
    'config/queue.php',
    `<?php

return [
    'default' => env('QUEUE_CONNECTION', 'database'),

    'connections' => [
        'sync' => [
            'driver' => 'sync',
        ],

        'database' => [
            'driver' => 'database',
            'connection' => env('DB_QUEUE_CONNECTION'),
            'table' => env('DB_QUEUE_TABLE', 'jobs'),
            'queue' => env('DB_QUEUE', 'default'),
            'retry_after' => (int) env('DB_QUEUE_RETRY_AFTER', 90),
            'after_commit' => false,
        ],

        'redis' => [
            'driver' => 'redis',
            'connection' => env('REDIS_QUEUE_CONNECTION', 'default'),
            'queue' => env('REDIS_QUEUE', 'default'),
            'retry_after' => (int) env('REDIS_QUEUE_RETRY_AFTER', 90),
            'block_for' => null,
            'after_commit' => false,
        ],
    ],

    'batching' => [
        'database' => env('DB_CONNECTION', 'sqlite'),
        'table' => 'job_batches',
    ],

    'failed' => [
        'driver' => env('QUEUE_FAILED_DRIVER', 'database-uuids'),
        'database' => env('DB_CONNECTION', 'sqlite'),
        'table' => 'failed_jobs',
    ],
];
`
  );

  await write(
    'config/sanctum.php',
    `<?php

use Laravel\\Sanctum\\Sanctum;

return [
    'stateful' => explode(',', (string) env('SANCTUM_STATEFUL_DOMAINS', sprintf(
        '%s%s',
        'localhost,localhost:3000,127.0.0.1,127.0.0.1:8000,::1',
        Sanctum::currentApplicationUrlWithPort()
    ))),

    'guard' => ['web'],

    'expiration' => null,

    'token_prefix' => env('SANCTUM_TOKEN_PREFIX', ''),

    'middleware' => [
        'authenticate_session' => Laravel\\Sanctum\\Http\\Middleware\\AuthenticateSession::class,
        'encrypt_cookies' => Illuminate\\Cookie\\Middleware\\EncryptCookies::class,
        'validate_csrf_token' => Illuminate\\Foundation\\Http\\Middleware\\ValidateCsrfToken::class,
    ],
];
`
  );

  await write(
    'config/services.php',
    `<?php

return [
    'postmark' => [
        'token' => env('POSTMARK_TOKEN'),
    ],

    'ses' => [
        'key' => env('AWS_ACCESS_KEY_ID'),
        'secret' => env('AWS_SECRET_ACCESS_KEY'),
        'region' => env('AWS_DEFAULT_REGION', 'eu-west-1'),
    ],
];
`
  );

  await write(
    'config/session.php',
    `<?php

use Illuminate\\Support\\Str;

return [
    'driver' => env('SESSION_DRIVER', 'database'),
    'lifetime' => (int) env('SESSION_LIFETIME', 120),
    'expire_on_close' => env('SESSION_EXPIRE_ON_CLOSE', false),
    'encrypt' => env('SESSION_ENCRYPT', false),
    'files' => storage_path('framework/sessions'),
    'connection' => env('SESSION_CONNECTION'),
    'table' => env('SESSION_TABLE', 'sessions'),
    'store' => env('SESSION_STORE'),
    'lottery' => [2, 100],
    'cookie' => env(
        'SESSION_COOKIE',
        Str::slug((string) env('APP_NAME', 'laravel'), '_').'_session'
    ),
    'path' => env('SESSION_PATH', '/'),
    'domain' => env('SESSION_DOMAIN'),
    'secure' => env('SESSION_SECURE_COOKIE'),
    'http_only' => env('SESSION_HTTP_ONLY', true),
    'same_site' => env('SESSION_SAME_SITE', 'lax'),
    'partitioned' => env('SESSION_PARTITIONED_COOKIE', false),
];
`
  );

  // Database layer
  await write(
    'database/.gitignore',
    `*.sqlite
*.sqlite-journal
`
  );

  await write(
    'database/factories/UserFactory.php',
    `<?php

namespace Database\\Factories;

use App\\Models\\User;
use Illuminate\\Database\\Eloquent\\Factories\\Factory;
use Illuminate\\Support\\Facades\\Hash;
use Illuminate\\Support\\Str;

/**
 * @extends Factory<User>
 */
class UserFactory extends Factory
{
    protected static ?string $password;

    /**
     * @return array<string, mixed>
     */
    public function definition(): array
    {
        return [
            'name' => fake()->name(),
            'email' => fake()->unique()->safeEmail(),
            'email_verified_at' => now(),
            'password' => static::$password ??= Hash::make('password'),
            'remember_token' => Str::random(10),
        ];
    }

    public function unverified(): static
    {
        return $this->state(fn (array $attributes) => [
            'email_verified_at' => null,
        ]);
    }
}
`
  );

  await write(
    'database/migrations/0001_01_01_000000_create_users_table.php',
    `<?php

use Illuminate\\Database\\Migrations\\Migration;
use Illuminate\\Database\\Schema\\Blueprint;
use Illuminate\\Support\\Facades\\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('users', function (Blueprint $table) {
            $table->id();
            $table->string('name');
            $table->string('email')->unique();
            $table->timestamp('email_verified_at')->nullable();
            $table->string('password');
            $table->rememberToken();
            $table->timestamps();
        });

        Schema::create('password_reset_tokens', function (Blueprint $table) {
            $table->string('email')->primary();
            $table->string('token');
            $table->timestamp('created_at')->nullable();
        });

        Schema::create('sessions', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->foreignId('user_id')->nullable()->index();
            $table->string('ip_address', 45)->nullable();
            $table->text('user_agent')->nullable();
            $table->longText('payload');
            $table->integer('last_activity')->index();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('users');
        Schema::dropIfExists('password_reset_tokens');
        Schema::dropIfExists('sessions');
    }
};
`
  );

  await write(
    'database/migrations/0001_01_01_000001_create_cache_table.php',
    `<?php

use Illuminate\\Database\\Migrations\\Migration;
use Illuminate\\Database\\Schema\\Blueprint;
use Illuminate\\Support\\Facades\\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('cache', function (Blueprint $table) {
            $table->string('key')->primary();
            $table->mediumText('value');
            $table->integer('expiration');
        });

        Schema::create('cache_locks', function (Blueprint $table) {
            $table->string('key')->primary();
            $table->string('owner');
            $table->integer('expiration');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('cache');
        Schema::dropIfExists('cache_locks');
    }
};
`
  );

  await write(
    'database/migrations/0001_01_01_000002_create_jobs_table.php',
    `<?php

use Illuminate\\Database\\Migrations\\Migration;
use Illuminate\\Database\\Schema\\Blueprint;
use Illuminate\\Support\\Facades\\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('jobs', function (Blueprint $table) {
            $table->id();
            $table->string('queue')->index();
            $table->longText('payload');
            $table->unsignedTinyInteger('attempts');
            $table->unsignedInteger('reserved_at')->nullable();
            $table->unsignedInteger('available_at');
            $table->unsignedInteger('created_at');
        });

        Schema::create('job_batches', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('name');
            $table->integer('total_jobs');
            $table->integer('pending_jobs');
            $table->integer('failed_jobs');
            $table->longText('failed_job_ids');
            $table->mediumText('options')->nullable();
            $table->integer('cancelled_at')->nullable();
            $table->integer('created_at');
            $table->integer('finished_at')->nullable();
        });

        Schema::create('failed_jobs', function (Blueprint $table) {
            $table->id();
            $table->string('uuid')->unique();
            $table->text('connection');
            $table->text('queue');
            $table->longText('payload');
            $table->longText('exception');
            $table->timestamp('failed_at')->useCurrent();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('jobs');
        Schema::dropIfExists('job_batches');
        Schema::dropIfExists('failed_jobs');
    }
};
`
  );

  await write(
    'database/migrations/2026_01_01_000000_create_personal_access_tokens_table.php',
    `<?php

use Illuminate\\Database\\Migrations\\Migration;
use Illuminate\\Database\\Schema\\Blueprint;
use Illuminate\\Support\\Facades\\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('personal_access_tokens', function (Blueprint $table) {
            $table->id();
            $table->morphs('tokenable');
            $table->string('name');
            $table->string('token', 64)->unique();
            $table->text('abilities')->nullable();
            $table->timestamp('last_used_at')->nullable();
            $table->timestamp('expires_at')->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('personal_access_tokens');
    }
};
`
  );

  await write(
    'database/migrations/2026_01_01_000001_create_service_audit_logs_table.php',
    `<?php

use Illuminate\\Database\\Migrations\\Migration;
use Illuminate\\Database\\Schema\\Blueprint;
use Illuminate\\Support\\Facades\\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('service_audit_logs', function (Blueprint $table) {
            $table->id();
            $table->string('action', 120);
            $table->string('actor')->nullable();
            $table->json('context')->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('service_audit_logs');
    }
};
`
  );

  await write(
    'database/seeders/DatabaseSeeder.php',
    `<?php

namespace Database\\Seeders;

use Illuminate\\Database\\Seeder;

class DatabaseSeeder extends Seeder
{
    /**
     * Seed the application's database.
     */
    public function run(): void
    {
        // Données initiales du service ${phpSafeName}
    }
}
`
  );

  // Resources (Vite + Tailwind v4 + Blade)
  await write(
    'resources/css/app.css',
    `@import "tailwindcss";

@source '../../vendor/laravel/framework/src/Illuminate/Pagination/resources/views/*.blade.php';
@source '../../storage/framework/views/*.php';
@source '../**/*.blade.php';
@source '../**/*.js';
`
  );

  await write(
    'resources/js/bootstrap.js',
    `import axios from 'axios';

window.axios = axios;
window.axios.defaults.headers.common['X-Requested-With'] = 'XMLHttpRequest';
`
  );

  await write(
    'resources/js/app.js',
    `import './bootstrap';
`
  );

  await write(
    'resources/views/welcome.blade.php',
    `<!DOCTYPE html>
<html lang="{{ str_replace('_', '-', app()->getLocale()) }}">
    <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>{{ config('app.name', '${name}') }}</title>
        @if (file_exists(public_path('build/manifest.json')) || file_exists(public_path('hot')))
            @vite(['resources/css/app.css', 'resources/js/app.js'])
        @endif
    </head>
    <body style="font-family: system-ui, sans-serif; background: #0b1120; color: #f1f5f9; padding: 3rem;">
        <main style="max-width: 720px; margin: 0 auto;">
            <h1 style="font-size: 2rem; font-weight: 700; margin-bottom: 0.5rem;">{{ config('app.name') }}</h1>
            <p style="color: #94a3b8; margin-bottom: 1.5rem;">
                Laravel {{ app()->version() }} · PHP {{ PHP_VERSION }} · Domaine : <code>${domain}</code>
            </p>
            <div style="display: flex; gap: 1rem; flex-wrap: wrap;">
                <a href="/api/health" style="color: #38bdf8;">/api/health</a>
                <a href="/api/v1/info" style="color: #38bdf8;">/api/v1/info</a>
                <a href="/up" style="color: #38bdf8;">/up</a>
            </div>
        </main>
    </body>
</html>
`
  );

  // Routes
  await write(
    'routes/web.php',
    `<?php

use Illuminate\\Support\\Facades\\Route;

Route::get('/', function () {
    return view('welcome');
});
`
  );

  await write(
    'routes/api.php',
    `<?php

use App\\Http\\Controllers\\Api\\AuditLogController;
use App\\Http\\Controllers\\HealthController;
use Illuminate\\Http\\Request;
use Illuminate\\Support\\Facades\\Route;

Route::get('/health', HealthController::class);

Route::prefix('v1')->group(function (): void {
    Route::get('/info', function () {
        return response()->json([
            'service' => config('app.name'),
            'slug' => '${slug}',
            'domain' => '${domain}',
            'laravel' => app()->version(),
            'php' => PHP_VERSION,
            'environment' => app()->environment(),
        ]);
    });

    Route::get('/audit', [AuditLogController::class, 'index']);
    Route::post('/audit', [AuditLogController::class, 'store']);

    Route::middleware('auth:sanctum')->get('/user', function (Request $request) {
        return $request->user();
    });
});
`
  );

  await write(
    'routes/console.php',
    `<?php

use Illuminate\\Foundation\\Inspiring;
use Illuminate\\Support\\Facades\\Artisan;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

Artisan::command('app:status', function () {
    $this->info('${phpSafeName} — Laravel '.app()->version().' (PHP '.PHP_VERSION.') opérationnel');
})->purpose('Afficher le statut du service');
`
  );

  await write(
    'routes/channels.php',
    `<?php

use Illuminate\\Support\\Facades\\Broadcast;

Broadcast::channel('App.Models.User.{id}', function ($user, $id) {
    return (int) $user->id === (int) $id;
});
`
  );

  // Localization files (French default + English fallback)
  await write(
    'lang/fr/auth.php',
    `<?php

return [
    'failed' => 'Ces identifiants ne correspondent pas à nos enregistrements.',
    'password' => 'Le mot de passe fourni est incorrect.',
    'throttle' => 'Tentatives de connexion trop nombreuses. Veuillez réessayer dans :seconds secondes.',
];
`
  );

  await write(
    'lang/fr/pagination.php',
    `<?php

return [
    'previous' => '&laquo; Précédent',
    'next' => 'Suivant &raquo;',
];
`
  );

  await write(
    'lang/fr/passwords.php',
    `<?php

return [
    'reset' => 'Votre mot de passe a été réinitialisé.',
    'sent' => 'Nous avons envoyé par e-mail le lien de réinitialisation de votre mot de passe.',
    'throttled' => 'Veuillez patienter avant de réessayer.',
    'token' => 'Ce jeton de réinitialisation de mot de passe est invalide.',
    'user' => 'Aucun utilisateur n\\'a été trouvé avec cette adresse e-mail.',
];
`
  );

  await write(
    'lang/fr/validation.php',
    `<?php

return [
    'required' => 'Le champ :attribute est obligatoire.',
    'string' => 'Le champ :attribute doit être une chaîne de caractères.',
    'array' => 'Le champ :attribute doit être un tableau.',
    'max' => [
        'string' => 'Le texte de :attribute ne peut pas contenir plus de :max caractères.',
    ],
];
`
  );

  await write(
    'lang/en/auth.php',
    `<?php

return [
    'failed' => 'These credentials do not match our records.',
    'password' => 'The provided password is incorrect.',
    'throttle' => 'Too many login attempts. Please try again in :seconds seconds.',
];
`
  );

  await write(
    'lang/en/pagination.php',
    `<?php

return [
    'previous' => '&laquo; Previous',
    'next' => 'Next &raquo;',
];
`
  );

  await write(
    'lang/en/passwords.php',
    `<?php

return [
    'reset' => 'Your password has been reset.',
    'sent' => 'We have emailed your password reset link.',
    'throttled' => 'Please wait before retrying.',
    'token' => 'This password reset token is invalid.',
    'user' => "We can't find a user with that email address.",
];
`
  );

  await write(
    'lang/en/validation.php',
    `<?php

return [
    'required' => 'The :attribute field is required.',
    'string' => 'The :attribute field must be a string.',
    'array' => 'The :attribute field must be an array.',
    'max' => [
        'string' => 'The :attribute field must not be greater than :max characters.',
    ],
];
`
  );

  // Storage directory skeleton (exact Laravel layout)
  const ignoreAll = `*
!.gitignore
`;
  const storageGitignores = [
    ['storage/app/.gitignore', `*
!private/
!public/
!.gitignore
`],
    ['storage/app/private/.gitignore', ignoreAll],
    ['storage/app/public/.gitignore', ignoreAll],
    ['storage/framework/.gitignore', `compiled.php
config.php
down
events.scanned.php
maintenance.php
routes.php
routes.scanned.php
schedule-*
services.json
`],
    ['storage/framework/cache/.gitignore', `*
!data/
!.gitignore
`],
    ['storage/framework/cache/data/.gitignore', ignoreAll],
    ['storage/framework/sessions/.gitignore', ignoreAll],
    ['storage/framework/testing/.gitignore', ignoreAll],
    ['storage/framework/views/.gitignore', ignoreAll],
    ['storage/logs/.gitignore', ignoreAll],
  ] as const;

  for (const [relPath, content] of storageGitignores) {
    await write(relPath, content);
  }

  // PHPUnit configuration & Test Suite
  await write(
    'phpunit.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<phpunit xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
         xsi:noNamespaceSchemaLocation="vendor/phpunit/phpunit/phpunit.xsd"
         bootstrap="vendor/autoload.php"
         colors="true">
    <testsuites>
        <testsuite name="Unit">
            <directory>tests/Unit</directory>
        </testsuite>
        <testsuite name="Feature">
            <directory>tests/Feature</directory>
        </testsuite>
    </testsuites>
    <source>
        <include>
            <directory>app</directory>
        </include>
    </source>
    <php>
        <env name="APP_ENV" value="testing"/>
        <env name="APP_MAINTENANCE_DRIVER" value="file"/>
        <env name="BCRYPT_ROUNDS" value="4"/>
        <env name="CACHE_STORE" value="array"/>
        <env name="DB_CONNECTION" value="sqlite"/>
        <env name="DB_DATABASE" value=":memory:"/>
        <env name="MAIL_MAILER" value="array"/>
        <env name="PULSE_ENABLED" value="false"/>
        <env name="QUEUE_CONNECTION" value="sync"/>
        <env name="SESSION_DRIVER" value="array"/>
        <env name="TELESCOPE_ENABLED" value="false"/>
    </php>
</phpunit>
`
  );

  await write(
    'tests/TestCase.php',
    `<?php

namespace Tests;

use Illuminate\\Foundation\\Testing\\TestCase as BaseTestCase;

abstract class TestCase extends BaseTestCase
{
    //
}
`
  );

  await write(
    'tests/Unit/ExampleTest.php',
    `<?php

namespace Tests\\Unit;

use PHPUnit\\Framework\\TestCase;

class ExampleTest extends TestCase
{
    public function test_that_true_is_true(): void
    {
        $this->assertTrue(true);
    }
}
`
  );

  await write(
    'tests/Feature/HealthTest.php',
    `<?php

namespace Tests\\Feature;

use Illuminate\\Foundation\\Testing\\RefreshDatabase;
use Tests\\TestCase;

class HealthTest extends TestCase
{
    use RefreshDatabase;

    public function test_health_endpoint_returns_ok(): void
    {
        $response = $this->getJson('/api/health');

        $response
            ->assertOk()
            ->assertJson([
                'status' => 'ok',
                'service' => '${slug}',
            ]);
    }

    public function test_audit_endpoint_validates_and_persists_entry(): void
    {
        $this->postJson('/api/v1/audit', [])
            ->assertUnprocessable();

        $this->postJson('/api/v1/audit', [
            'action' => 'deploy-check',
            'context' => ['source' => 'phpunit'],
        ])
            ->assertCreated()
            ->assertJson([
                'accepted' => true,
            ]);

        $this->assertDatabaseHas('service_audit_logs', [
            'action' => 'deploy-check',
        ]);
    }
}
`
  );

  // Nginx FastCGI configuration so Docker Compose serves Laravel HTTP properly
  await write(
    'docker/nginx/default.conf',
    `server {
    listen ${template.defaultPort};
    server_name _;
    root /var/www/html/public;
    index index.php;

    charset utf-8;
    client_max_body_size 32M;

    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;

    location / {
        try_files $uri $uri/ /index.php?$query_string;
    }

    location = /favicon.ico { access_log off; log_not_found off; }
    location = /robots.txt  { access_log off; log_not_found off; }

    error_page 404 /index.php;

    location ~ \\.php$ {
        fastcgi_pass app:9000;
        fastcgi_param SCRIPT_FILENAME $realpath_root$fastcgi_script_name;
        include fastcgi_params;
        fastcgi_hide_header X-Powered-By;
    }

    location ~ /\\.(?!well-known).* {
        deny all;
    }
}
`
  );

  // Comprehensive environment & architecture guide referencing laravel.wiki
  await write(
    'docs/LARAVEL_ENV_GUIDE.md',
    `# Guide d'environnement Laravel — ${name}

Documentation alignée sur la référence officielle Laravel et [laravel.wiki](https://www.laravel.wiki/).

## 1. Structure complète du projet

\`\`\`text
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
\`\`\`

## 2. Démarrage rapide (Local)

\`\`\`bash
composer install
cp .env.example .env
php artisan key:generate
php artisan migrate --seed
npm install && npm run build
php artisan serve
\`\`\`

## 3. Démarrage Docker Compose (Production / LAN)

Le stack Docker généré comprend 4 services isolés :
- **\`web\`** (\`nginx:1.27-alpine\`) : expose HTTP sur \`127.0.0.1:\${HOST_PORT}:\${PORT}\` et transfère le PHP via FastCGI vers \`app:9000\`.
- **\`app\`** (\`php:8.5-fpm-alpine\`) : exécute Laravel non-root (\`1000:1000\`) avec extensions \`pdo_mysql\`, \`pdo_pgsql\`, \`mbstring\`, \`bcmath\`, \`opcache\`, \`pcntl\`, \`exif\`, \`intl\`, \`zip\`.
- **\`db\`** (\`mariadb:11.4\`) : réseau interne \`internal_net\` uniquement.
- **\`redis\`** (\`redis:8.2-alpine\`) : cache, sessions et files de tâches (\`predis\`), protégé par mot de passe.

\`\`\`bash
cp .env.example .env
# Renseignez APP_KEY (php artisan key:generate --show), DB_PASSWORD, DB_ROOT_PASSWORD et REDIS_PASSWORD
docker compose up -d --build
docker compose exec app php artisan migrate --force
\`\`\`

## 4. Référence des variables \`.env\`

Le fichier \`.env.example\` suit exactement le modèle officiel Laravel (\`sqlite\`, \`SESSION_DRIVER=database\`, \`QUEUE_CONNECTION=database\`, \`CACHE_STORE=database\`, \`REDIS_CLIENT=phpredis\`, \`APP_LOCALE=en\`). Lors d'un déploiement Docker via SecOps & Git Sync, le coffre chiffré génère un \`.env\` d'exécution séparé configuré pour **MariaDB 11.4** et **Redis 8.2** (\`predis\`).

| Groupe | Variables principales | Rôle |
| --- | --- | --- |
| Application | \`APP_NAME\`, \`APP_ENV\`, \`APP_KEY\`, \`APP_DEBUG\`, \`APP_URL\`, \`APP_LOCALE\`, \`APP_FALLBACK_LOCALE\`, \`APP_FAKER_LOCALE\` | Identité, environnement, clé AES-256-CBC, mode debug et locales |
| Maintenance / CLI | \`APP_MAINTENANCE_DRIVER\`, \`APP_MAINTENANCE_STORE\`, \`PHP_CLI_SERVER_WORKERS\`, \`BCRYPT_ROUNDS\` | Maintenance, workers \`artisan serve\` et coût bcrypt |
| Logs | \`LOG_CHANNEL\`, \`LOG_STACK\`, \`LOG_DEPRECATIONS_CHANNEL\`, \`LOG_LEVEL\` | Journalisation Monolog dans \`storage/logs/laravel.log\` |
| Base de données | \`DB_CONNECTION\`, \`DB_HOST\`, \`DB_PORT\`, \`DB_DATABASE\`, \`DB_USERNAME\`, \`DB_PASSWORD\` | SQLite par défaut en local ; MariaDB/MySQL/PostgreSQL en production |
| Sessions / Cache / Queues | \`SESSION_DRIVER\`, \`SESSION_LIFETIME\`, \`SESSION_ENCRYPT\`, \`SESSION_PATH\`, \`SESSION_DOMAIN\`, \`QUEUE_CONNECTION\`, \`CACHE_STORE\` | \`database\` en local ; \`redis\` en conteneurisé |
| Broadcasting / Storage / Redis | \`BROADCAST_CONNECTION\`, \`FILESYSTEM_DISK\`, \`MEMCACHED_HOST\`, \`REDIS_CLIENT\`, \`REDIS_HOST\`, \`REDIS_PASSWORD\`, \`REDIS_PORT\` | Diffusion, stockage et cache Redis/Memcached |
| Mail / AWS / Vite | \`MAIL_*\`, \`AWS_*\`, \`VITE_APP_NAME\` | Envoi d'e-mails, stockage S3 et variable front-end Vite |

> **Règle d'or Laravel :** appelez \`env()\` uniquement dans les fichiers \`config/*.php\`. Dans le code applicatif, utilisez toujours \`config('cle.sous_cle')\` afin que \`php artisan config:cache\` fonctionne correctement.

## 5. Commandes de qualité, tests et optimisation production

\`\`\`bash
# Vérifications qualité
./vendor/bin/pint --test
php artisan app:health
php artisan test

# Optimisation production (à exécuter à chaque déploiement)
php artisan optimize:clear
php artisan optimize
# (inclut config:cache, event:cache, route:cache, view:cache)
\`\`\`

## 6. Extension modulaire (optionnel)

Pour une architecture modulaire par domaine (HMVC), consultez [laravel.wiki](https://www.laravel.wiki/) et envisagez \`composer require nwidart/laravel-modules\` afin d'organiser les fonctionnalités métier sous \`Modules/\`.

## 7. Références

- Documentation Miroir SPA : [https://www.laravel.wiki/](https://www.laravel.wiki/)
- Documentation officielle : [https://laravel.com/docs](https://laravel.com/docs)
`
  );
}
