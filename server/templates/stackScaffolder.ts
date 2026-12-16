import fs from 'node:fs/promises';
import path from 'node:path';
import { getDockerfilePreset } from '../dockerService.ts';
import type { DeployTemplateInfo } from './stackTemplates.ts';

async function writeScaffoldFile(repoDir: string, relPath: string, content: string): Promise<void> {
  const fullPath = path.join(repoDir, relPath);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, content, 'utf-8');
}

export async function scaffoldStackFiles(opts: {
  repoDir: string;
  name: string;
  slug: string;
  domain: string;
  template: DeployTemplateInfo;
}): Promise<string[]> {
  const { repoDir, name, slug, domain, template } = opts;
  const created: string[] = [];

  const write = async (relPath: string, content: string) => {
    await writeScaffoldFile(repoDir, relPath, content);
    created.push(relPath);
  };

  // Governance & Dependabot baseline in every generated repository
  await write(
    '.github/CODEOWNERS',
    `# Approbation SecOps obligatoire pour les workflows, Dockerfiles et politiques de sécurité
/.github/ @secops-lead
/Dockerfile @secops-lead
/docker-compose*.yml @secops-lead
/SECURITY.md @secops-lead
* @backend-team
`
  );

  await write(
    '.dockerignore',
    `.git
.gitignore
.env
.env.*
!.env.example
node_modules
.next
dist
vendor
.venv
__pycache__
.pytest_cache
target
backups
*.log
*.pem
*.key
`
  );

  if (
    template.id === 'nestjs-node' ||
    template.id === 'nextjs-node' ||
    template.id === 'python-fastapi' ||
    template.id === 'go-microservice' ||
    template.id === 'java-springboot' ||
    template.id === 'laravel-php'
  ) {
    await write('Dockerfile', getDockerfilePreset(template.id));
  }

  if (template.id === 'nestjs-node') {
    await write(
      'package.json',
      JSON.stringify(
        {
          name: slug,
          version: '1.0.0',
          description: `${name} — API NestJS 12 / Node 26 LTS (Cellule Technique de Numérisation · Wilaya d'Alger)`,
          private: true,
          engines: { node: '>=22.12.0' },
          scripts: {
            build: 'nest build',
            start: 'node dist/main.js',
            'start:dev': 'nest start --watch',
            'start:prod': 'node dist/main.js',
            lint: 'tsc --noEmit',
            test: 'node --test test/*.test.mjs',
            'prisma:generate': 'prisma generate',
            'prisma:migrate': 'prisma migrate deploy',
          },
          dependencies: {
            '@nestjs/common': '^12.0.0',
            '@nestjs/config': '^4.0.2',
            '@nestjs/core': '^12.0.0',
            '@nestjs/platform-express': '^12.0.0',
            '@nestjs/swagger': '^12.0.0',
            '@prisma/client': '^6.10.0',
            'class-transformer': '^0.5.1',
            'class-validator': '^0.14.1',
            'reflect-metadata': '^0.2.2',
            rxjs: '^7.8.2',
          },
          devDependencies: {
            '@nestjs/cli': '^12.0.0',
            '@nestjs/schematics': '^12.0.0',
            '@types/express': '^5.0.6',
            '@types/node': '^26.0.0',
            prisma: '^6.10.0',
            typescript: '^6.0.0',
          },
        },
        null,
        2
      ) + '\n'
    );

    await write(
      'nest-cli.json',
      JSON.stringify(
        {
          $schema: 'https://json.schemastore.org/nest-cli',
          collection: '@nestjs/schematics',
          sourceRoot: 'src',
          compilerOptions: { deleteOutDir: true },
        },
        null,
        2
      ) + '\n'
    );

    await write(
      'tsconfig.json',
      JSON.stringify(
        {
          compilerOptions: {
            module: 'commonjs',
            declaration: true,
            removeComments: true,
            emitDecoratorMetadata: true,
            experimentalDecorators: true,
            allowSyntheticDefaultImports: true,
            target: 'ES2024',
            sourceMap: true,
            outDir: './dist',
            baseUrl: './',
            incremental: true,
            skipLibCheck: true,
            strict: true,
          },
        },
        null,
        2
      ) + '\n'
    );

    await write(
      'src/main.ts',
      `import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    })
  );

  const config = new DocumentBuilder()
    .setTitle('${name}')
    .setDescription('API officielle déployée via SecOps & Git Sync (NestJS 12 / Node 26 LTS)')
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document);

  const port = Number(process.env.PORT || ${template.defaultPort});
  await app.listen(port, '0.0.0.0');
}
void bootstrap();
`
    );

    await write(
      'src/dto/echo.dto.ts',
      `import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class CreateAuditEntryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  action!: string;
}
`
    );

    await write(
      'src/app.module.ts',
      `import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { HealthController } from './health/health.controller';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true })],
  controllers: [AppController, HealthController],
  providers: [AppService],
})
export class AppModule {}
`
    );

    await write(
      'src/app.controller.ts',
      `import { Body, Controller, Get, Post } from '@nestjs/common';
import { AppService } from './app.service';
import { CreateAuditEntryDto } from './dto/echo.dto';

@Controller('api/v1')
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get('info')
  getInfo() {
    return this.appService.getInfo();
  }

  @Post('audit')
  recordAudit(@Body() dto: CreateAuditEntryDto) {
    return {
      accepted: true,
      action: dto.action,
      timestamp: new Date().toISOString(),
    };
  }
}
`
    );

    await write(
      'src/app.service.ts',
      `import { Injectable } from '@nestjs/common';

@Injectable()
export class AppService {
  getInfo() {
    return {
      service: '${name}',
      slug: '${slug}',
      stack: 'NestJS 12 / Node 26 LTS',
      domain: '${domain}',
      timestamp: new Date().toISOString(),
    };
  }
}
`
    );

    await write(
      'src/health/health.controller.ts',
      `import { Controller, Get } from '@nestjs/common';

@Controller('health')
export class HealthController {
  @Get()
  check() {
    return {
      status: 'ok',
      service: '${slug}',
      arch: process.arch,
      node: process.version,
    };
  }
}
`
    );

    await write(
      'test/health.test.mjs',
      `import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('HealthController exposes /health route and ValidationPipe is strict', () => {
  const healthSrc = fs.readFileSync(new URL('../src/health/health.controller.ts', import.meta.url), 'utf-8');
  const mainSrc = fs.readFileSync(new URL('../src/main.ts', import.meta.url), 'utf-8');
  assert.match(healthSrc, /@Controller\\('health'\\)/);
  assert.match(mainSrc, /forbidNonWhitelisted:\\s*true/);
});
`
    );

    await write(
      'prisma/schema.prisma',
      `generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model ServiceAuditLog {
  id        String   @id @default(cuid())
  action    String
  actor     String?
  createdAt DateTime @default(now())
}
`
    );
  } else if (template.id === 'laravel-php') {
    await write(
      'composer.json',
      JSON.stringify(
        {
          name: `wilaya-alger/${slug}`,
          type: 'project',
          description: `${name} — Application Laravel 13 / PHP 8.5`,
          keywords: ['laravel', 'framework', 'php84'],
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
            'laravel/pint': '^1.22',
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
            test: '@php artisan test',
            lint: './vendor/bin/pint --test',
          },
          minimum_stability: 'stable',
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
      'artisan',
      `#!/usr/bin/env php
<?php

use Illuminate\\Foundation\\Application;
use Symfony\\Component\\Console\\Input\\ArgvInput;

define('LARAVEL_START', microtime(true));

require __DIR__.'/vendor/autoload.php';

/** @var Application $app */
$app = require_once __DIR__.'/bootstrap/app.php';

$status = $app->handleCommand(new ArgvInput);

exit($status);
`
    );

    await write(
      'public/index.php',
      `<?php

use Illuminate\\Foundation\\Application;
use Illuminate\\Http\\Request;

define('LARAVEL_START', microtime(true));

require __DIR__.'/../vendor/autoload.php';

/** @var Application $app */
$app = require_once __DIR__.'/../bootstrap/app.php';

$app->handleRequest(Request::capture());
`
    );

    await write(
      'bootstrap/app.php',
      `<?php

use Illuminate\\Foundation\\Application;
use Illuminate\\Foundation\\Configuration\\Exceptions;
use Illuminate\\Foundation\\Configuration\\Middleware;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware) {
        // Middlewares de sécurité & Sanctum
    })
    ->withExceptions(function (Exceptions $exceptions) {
        // Gestionnaire d'exceptions centralisé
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
      'app/Providers/AppServiceProvider.php',
      `<?php

namespace App\\Providers;

use Illuminate\\Support\\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    public function register(): void {}

    public function boot(): void {}
}
`
    );

    await write(
      'app/Http/Controllers/Controller.php',
      `<?php

namespace App\\Http\\Controllers;

abstract class Controller {}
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

    public function rules(): array
    {
        return [
            'action' => ['required', 'string', 'max:120'],
        ];
    }
}
`
    );

    await write(
      'app/Http/Controllers/HealthController.php',
      `<?php

namespace App\\Http\\Controllers;

use Illuminate\\Http\\JsonResponse;

class HealthController extends Controller
{
    public function __invoke(): JsonResponse
    {
        return response()->json([
            'status' => 'ok',
            'service' => '${slug}',
            'framework' => 'Laravel 13',
            'php' => PHP_VERSION,
        ]);
    }
}
`
    );

    await write(
      'config/app.php',
      `<?php

return [
    'name' => env('APP_NAME', '${name}'),
    'env' => env('APP_ENV', 'production'),
    'debug' => (bool) env('APP_DEBUG', false),
    'url' => env('APP_URL', 'https://${domain}'),
    'timezone' => 'Africa/Algiers',
    'locale' => 'fr',
];
`
    );

    await write(
      'config/database.php',
      `<?php

return [
    'default' => env('DB_CONNECTION', 'mysql'),
    'connections' => [
        'mysql' => [
            'driver' => 'mysql',
            'host' => env('DB_HOST', 'db'),
            'port' => env('DB_PORT', '3306'),
            'database' => env('DB_NAME', '${slug.replace(/-/g, '_')}_db'),
            'username' => env('DB_USER', 'app_user'),
            'password' => env('DB_PASSWORD', ''),
            'charset' => 'utf8mb4',
            'collation' => 'utf8mb4_unicode_ci',
        ],
    ],
];
`
    );

    await write(
      'routes/web.php',
      `<?php

use Illuminate\\Support\\Facades\\Route;

Route::get('/', function () {
    return response()->json(['service' => '${name}', 'stack' => 'Laravel 13 / PHP 8.4']);
});
`
    );

    await write(
      'routes/api.php',
      `<?php

use App\\Http\\Controllers\\HealthController;
use App\\Http\\Requests\\AuditEntryRequest;
use Illuminate\\Support\\Facades\\Route;

Route::get('/health', HealthController::class);
Route::get('/v1/info', function () {
    return response()->json([
        'service' => '${name}',
        'domain' => '${domain}',
        'laravel' => '13.x',
        'php' => PHP_VERSION,
    ]);
});
Route::post('/v1/audit', function (AuditEntryRequest $request) {
    $validated = $request->validated();
    return response()->json([
        'accepted' => true,
        'action' => $validated['action'],
    ], 201);
});
`
    );

    await write(
      'routes/console.php',
      `<?php

use Illuminate\\Support\\Facades\\Artisan;

Artisan::command('app:status', function () {
    $this->info('${name} — Laravel 13 opérationnel');
});
`
    );

    await write(
      'database/migrations/2026_01_01_000001_create_service_audit_logs_table.php',
      `<?php

use Illuminate\\Database\\Migrations\\Migration;
use Illuminate\\Database\\Schema\\Blueprint;
use Illuminate\\Support\\Facades\\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('service_audit_logs', function (Blueprint $table) {
            $table->id();
            $table->string('action');
            $table->string('actor')->nullable();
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
    public function run(): void
    {
        // Données initiales du service ${name}
    }
}
`
    );

    await write(
      'tests/Feature/HealthTest.php',
      `<?php

namespace Tests\\Feature;

use PHPUnit\\Framework\\TestCase;

class HealthTest extends TestCase
{
    public function test_health_controller_exists(): void
    {
        $this->assertTrue(class_exists(\\App\\Http\\Controllers\\HealthController::class));
    }
}
`
    );

    await write(
      'phpunit.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
<phpunit xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
         xsi:noNamespaceSchemaLocation="vendor/phpunit/phpunit/phpunit.xsd"
         bootstrap="vendor/autoload.php"
         colors="true">
    <testsuites>
        <testsuite name="Feature">
            <directory>tests/Feature</directory>
        </testsuite>
    </testsuites>
</phpunit>
`
    );
  } else if (template.id === 'nextjs-node') {
    await write(
      'package.json',
      JSON.stringify(
        {
          name: slug,
          version: '1.0.0',
          private: true,
          engines: { node: '>=22.12.0' },
          scripts: {
            dev: 'next dev',
            build: 'next build',
            start: 'node .next/standalone/server.js',
            lint: 'tsc --noEmit',
            test: 'node --test test/*.test.mjs',
          },
          dependencies: {
            next: '^16.5.0',
            react: '^19.3.1',
            'react-dom': '^19.3.1',
          },
          devDependencies: {
            '@tailwindcss/postcss': '^4.3.5',
            '@types/node': '^26.0.0',
            '@types/react': '^19.3.0',
            '@types/react-dom': '^19.3.0',
            tailwindcss: '^4.3.5',
            typescript: '^6.0.0',
          },
        },
        null,
        2
      ) + '\n'
    );

    await write(
      'next.config.ts',
      `import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
};

export default nextConfig;
`
    );

    await write(
      'tsconfig.json',
      JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2024',
            lib: ['dom', 'dom.iterable', 'esnext'],
            allowJs: true,
            skipLibCheck: true,
            strict: true,
            noEmit: true,
            esModuleInterop: true,
            module: 'esnext',
            moduleResolution: 'bundler',
            resolveJsonModule: true,
            isolatedModules: true,
            jsx: 'preserve',
            incremental: true,
            plugins: [{ name: 'next' }],
          },
          include: ['next-env.d.ts', '**/*.ts', '**/*.tsx'],
          exclude: ['node_modules'],
        },
        null,
        2
      ) + '\n'
    );

    await write(
      'src/app/layout.tsx',
      `import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: '${name}',
  description: 'Portail Next.js 16.5 / React 19.3 déployé via SecOps & Git Sync',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <body>{children}</body>
    </html>
  );
}
`
    );

    await write(
      'src/app/page.tsx',
      `export default function HomePage() {
  return (
    <main style={{ padding: '2rem', fontFamily: 'system-ui, sans-serif' }}>
      <h1>${name}</h1>
      <p>Next.js 16.5 + React 19.3 · Node 26 LTS · Domaine : ${domain}</p>
    </main>
  );
}
`
    );

    await write(
      'src/app/api/health/route.ts',
      `import { NextResponse } from 'next/server';

export async function GET() {
  return NextResponse.json({
    status: 'ok',
    service: '${slug}',
    stack: 'Next.js 16.5 / React 19.3',
    node: process.version,
    arch: process.arch,
  });
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { action?: unknown } | null;
  if (!body || typeof body.action !== 'string' || !body.action.trim()) {
    return NextResponse.json({ error: 'Champ action requis.' }, { status: 400 });
  }
  return NextResponse.json({ accepted: true, action: body.action.trim().slice(0, 120) }, { status: 201 });
}
`
    );

    await write(
      'test/health.test.mjs',
      `import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('Next.js API health route validates input and exposes GET /api/health', () => {
  const src = fs.readFileSync(new URL('../src/app/api/health/route.ts', import.meta.url), 'utf-8');
  assert.match(src, /export async function GET/);
  assert.match(src, /status:\\s*400/);
});
`
    );
  } else if (template.id === 'python-fastapi') {
    await write(
      'requirements.txt',
      `fastapi>=0.165.0
uvicorn[standard]>=0.35.0
pydantic>=2.11.0
pydantic-settings>=2.9.0
sqlalchemy>=2.0.40
alembic>=1.15.0
psycopg[binary]>=3.2.6
redis>=6.0.0
pytest>=8.3.5
ruff>=0.11.0
httpx>=0.28.1
`
    );

    await write(
      'pyproject.toml',
      `[project]
name = "${slug}"
version = "1.0.0"
description = "${name} — API FastAPI 0.165 / Python 3.15"
requires-python = ">=3.15"

[tool.ruff]
line-length = 100
`
    );

    await write('app/__init__.py', '');
    await write(
      'app/core/config.py',
      `from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    app_name: str = "${name}"
    app_domain: str = "${domain}"
    port: int = ${template.defaultPort}


settings = Settings()
`
    );
    await write(
      'app/main.py',
      `import platform
from fastapi import FastAPI
from pydantic import BaseModel, Field
from app.core.config import settings

app = FastAPI(title=settings.app_name, version="1.0.0")


class AuditEntryRequest(BaseModel):
    action: str = Field(min_length=1, max_length=120)


@app.get("${template.healthPath}")
def health():
    return {
        "status": "ok",
        "service": "${slug}",
        "python": platform.python_version(),
        "arch": platform.machine(),
    }


@app.get("/api/v1/info")
def info():
    return {
        "service": settings.app_name,
        "domain": settings.app_domain,
        "stack": "FastAPI 0.165 / Python 3.15",
    }


@app.post("/api/v1/audit", status_code=201)
def record_audit(payload: AuditEntryRequest):
    return {"accepted": True, "action": payload.action}
`
    );
    await write(
      'tests/test_health.py',
      `from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_health():
    res = client.get("${template.healthPath}")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


def test_audit_validation():
    bad = client.post("/api/v1/audit", json={"action": ""})
    assert bad.status_code == 422
    ok = client.post("/api/v1/audit", json={"action": "deploy-check"})
    assert ok.status_code == 201
`
    );
  } else if (template.id === 'go-microservice') {
    await write(
      'go.mod',
      `module ${slug}

go 1.27
`
    );
    await write(
      'cmd/server/main.go',
      `package main

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"runtime"
	"strings"
	"syscall"
	"time"
)

type auditRequest struct {
	Action string \`json:"action"\`
}

func newRouter() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET ${template.healthPath}", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{
			"status":  "ok",
			"service": "${slug}",
			"go":      runtime.Version(),
			"arch":    runtime.GOARCH,
		})
	})

	mux.HandleFunc("POST /api/v1/audit", func(w http.ResponseWriter, r *http.Request) {
		var req auditRequest
		r.Body = http.MaxBytesReader(w, r.Body, 4096)
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil || strings.TrimSpace(req.Action) == "" {
			http.Error(w, \`{"error":"champ action requis"}\`, http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		_ = json.NewEncoder(w).Encode(map[string]any{"accepted": true, "action": strings.TrimSpace(req.Action)})
	})
	return mux
}

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	port := os.Getenv("PORT")
	if port == "" {
		port = "${template.defaultPort}"
	}

	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           newRouter(),
		ReadHeaderTimeout: 5 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	go func() {
		logger.Info("service started", "port", port, "service", "${slug}")
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			logger.Error("server error", "err", err)
		}
	}()

	<-ctx.Done()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdownCtx)
}
`
    );
    await write(
      'cmd/server/main_test.go',
      `package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHealthEndpoint(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "${template.healthPath}", nil)
	rec := httptest.NewRecorder()
	newRouter().ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}
}

func TestAuditValidation(t *testing.T) {
	req := httptest.NewRequest(http.MethodPost, "/api/v1/audit", strings.NewReader(\`{"action":""}\`))
	rec := httptest.NewRecorder()
	newRouter().ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d", rec.Code)
	}
}
`
    );
  } else if (template.id === 'java-springboot') {
    await write(
      'pom.xml',
      `<project xmlns="http://maven.apache.org/POM/4.0.0"
         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">
  <modelVersion>4.0.0</modelVersion>
  <groupId>dz.wilaya</groupId>
  <artifactId>${slug}</artifactId>
  <version>1.0.0</version>
  <parent>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-parent</artifactId>
    <version>4.2.0</version>
  </parent>
  <properties>
    <java.version>25</java.version>
  </properties>
  <dependencies>
    <dependency>
      <groupId>org.springframework.boot</groupId>
      <artifactId>spring-boot-starter-web</artifactId>
    </dependency>
    <dependency>
      <groupId>org.springframework.boot</groupId>
      <artifactId>spring-boot-starter-actuator</artifactId>
    </dependency>
    <dependency>
      <groupId>org.springframework.boot</groupId>
      <artifactId>spring-boot-starter-validation</artifactId>
    </dependency>
    <dependency>
      <groupId>org.flywaydb</groupId>
      <artifactId>flyway-core</artifactId>
    </dependency>
    <dependency>
      <groupId>org.springdoc</groupId>
      <artifactId>springdoc-openapi-starter-webmvc-ui</artifactId>
      <version>3.0.0</version>
    </dependency>
    <dependency>
      <groupId>org.springframework.boot</groupId>
      <artifactId>spring-boot-starter-test</artifactId>
      <scope>test</scope>
    </dependency>
  </dependencies>
  <build>
    <plugins>
      <plugin>
        <groupId>org.springframework.boot</groupId>
        <artifactId>spring-boot-maven-plugin</artifactId>
      </plugin>
    </plugins>
  </build>
</project>
`
    );
    await write(
      'src/main/java/dz/wilaya/service/Application.java',
      `package dz.wilaya.service;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import java.util.Map;

@SpringBootApplication
@RestController
public class Application {
  public record AuditPayload(@NotBlank @Size(max = 120) String action) {}

  public static void main(String[] args) {
    SpringApplication.run(Application.class, args);
  }

  @GetMapping("/api/v1/status")
  public Map<String, String> status() {
    return Map.of(
      "service", "${slug}",
      "stack", "Spring Boot 4.2.0 / Java 25 LTS",
      "arch", System.getProperty("os.arch")
    );
  }

  @PostMapping("/api/v1/audit")
  @ResponseStatus(HttpStatus.CREATED)
  public Map<String, Object> recordAudit(@Valid @RequestBody AuditPayload payload) {
    return Map.of("accepted", true, "action", payload.action());
  }
}
`
    );
    await write(
      'src/test/java/dz/wilaya/service/ApplicationTests.java',
      `package dz.wilaya.service;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest
class ApplicationTests {
  @Autowired
  private Application app;

  @Test
  void contextLoadsAndReturnsStatus() {
    assertThat(app.status()).containsEntry("service", "${slug}");
  }
}
`
    );
    await write(
      'src/main/resources/application.yml',
      `server:
  port: \${PORT:${template.defaultPort}}
spring:
  application:
    name: ${slug}
management:
  endpoints:
    web:
      exposure:
        include: health,info
`
    );
    await write(
      'src/main/resources/db/migration/V1__init.sql',
      `CREATE TABLE IF NOT EXISTS service_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  action VARCHAR(120) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`
    );
  } else if (template.id === 'postgres-redis') {
    await write(
      'init/01-schema.sql',
      `-- Socle PostgreSQL 18 — ${name}
CREATE TABLE IF NOT EXISTS app_metadata (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`
    );
  } else if (template.id === 'wordpress-hardened') {
    await write(
      'wp-hardening.php',
      `<?php
// Règles de durcissement WordPress 6.7 / PHP 8.4
define('DISALLOW_FILE_EDIT', true);
define('DISALLOW_FILE_MODS', true);
define('FORCE_SSL_ADMIN', true);
`
    );
  }

  const archList = template.targetArchitectures.join(',');
  await write(
    'README.md',
    `# ${name}

Projet provisionné automatiquement par **SecOps & Git Sync** (*Cellule Technique de Numérisation · Wilaya d'Alger*).

- **Stack :** ${template.name} (${template.stackLabel})
- **Image de base vérifiée :** \`${template.runtimeImage}\`
- **Domaine :** \`${domain}\`
- **Port :** \`${template.defaultPort}\` · **Healthcheck :** \`${template.healthPath}\`
- **Architectures cibles :** ${template.targetArchitectures.join(', ')}

## Construire l'image à déployer

Ce projet embarque son propre \`Dockerfile\` multi-étapes (exécuté en utilisateur non-root) ainsi que \`docker-bake.hcl\`.

### 1. Build local (architecture courante)
\`\`\`bash
docker build -t ${slug}:v1.0.0 .
\`\`\`

### 2. Build multi-architecture (Docker Buildx / Bake)
\`\`\`bash
# Build et chargement local (mono-arch)
docker buildx build --platform linux/amd64 -t ${slug}:v1.0.0 --load .

# Build multi-arch (${archList}) et publication vers votre registre
docker buildx build --platform ${archList} -t registry.alger.dz/${slug}:v1.0.0 --push .

# Ou via le manifeste docker-bake.hcl généré
docker buildx bake -f docker-bake.hcl
\`\`\`

### 3. Démarrage Docker Compose durci
\`\`\`bash
cp .env.example .env
docker compose up -d --build
\`\`\`
`
  );

  return created;
}
