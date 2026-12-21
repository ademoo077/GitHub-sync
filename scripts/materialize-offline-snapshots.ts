/**
 * Matérialise les snapshots hors-ligne initiaux dans server/templates/stacks/<id>/
 * lorsque Docker n'est pas disponible sur la machine courante.
 *
 * Marque explicitement chaque manifest.json avec :
 *   generationMode: "offline-snapshot"
 *   needsDockerRefresh: true
 *
 * Sur un hôte équipé de Docker, exécutez `npm run templates:refresh` pour
 * remplacer ces snapshots par la sortie brute des générateurs officiels.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scaffoldLaravelProject } from '../server/templates/laravelScaffold.ts';
import { getTemplateById } from '../server/templates/stackTemplates.ts';
import {
  EXCLUDED_DIR_NAMES,
  EXCLUDED_FILE_NAMES,
  STACK_GENERATOR_SPECS,
  type TemplateManifest,
} from './refresh-templates.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, 'server', 'templates', 'stacks');

async function writeTree(baseDir: string, files: Record<string, string>): Promise<string[]> {
  await fs.rm(baseDir, { recursive: true, force: true });
  await fs.mkdir(baseDir, { recursive: true });
  const paths: string[] = [];
  for (const [rel, content] of Object.entries(files)) {
    const cleanRel = rel.replace(/^\/+/, '');
    const full = path.join(baseDir, cleanRel);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, content, 'utf-8');
    paths.push(cleanRel);
  }
  return paths.sort();
}

async function writeManifest(stackId: string, baseDir: string, files: string[]) {
  const spec = STACK_GENERATOR_SPECS.find((s) => s.id === stackId);
  if (!spec) throw new Error(`Spec introuvable pour ${stackId}`);
  const manifest: TemplateManifest = {
    id: spec.id,
    name: spec.name,
    kind: spec.kind,
    source: spec.source,
    version: spec.version,
    dockerImage: spec.dockerImage,
    generatorCommand: spec.generatorCommand,
    generatedAt: new Date().toISOString(),
    generationMode: 'offline-snapshot',
    needsDockerRefresh: true,
    excludedPatterns: [...Array.from(EXCLUDED_DIR_NAMES), ...Array.from(EXCLUDED_FILE_NAMES)],
    files: files.filter((f) => f !== 'manifest.json').sort(),
  };
  await fs.writeFile(path.join(baseDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf-8');
}

async function materializeLaravel(): Promise<void> {
  const baseDir = path.join(OUT_DIR, 'laravel-php');
  await fs.rm(baseDir, { recursive: true, force: true });
  await fs.mkdir(baseDir, { recursive: true });
  const files: string[] = [];
  const tpl = getTemplateById('laravel-php');
  await scaffoldLaravelProject({
    write: async (relPath, content) => {
      const cleanRel = relPath.replace(/^\/+/, '');
      const full = path.join(baseDir, cleanRel);
      await fs.mkdir(path.dirname(full), { recursive: true });
      await fs.writeFile(full, content, 'utf-8');
      files.push(cleanRel);
    },
    name: 'Laravel',
    slug: 'laravel-app',
    domain: 'localhost',
    template: tpl,
    environment: 'local',
    hostPort: 8000,
  });
  const rootGitignore = `/.phpunit.cache
/node_modules
/public/build
/public/hot
/public/storage
/storage/*.key
/storage/pail
/vendor
.env
.env.backup
.env.production
.phpactor.json
.phpunit.result.cache
Homestead.json
Homestead.yaml
npm-debug.log
yarn-error.log
auth.json
/.fleet
/.idea
/.nova
/.vscode
/.zed
`;
  await fs.writeFile(path.join(baseDir, '.gitignore'), rootGitignore, 'utf-8');
  files.push('.gitignore');
  await writeManifest('laravel-php', baseDir, Array.from(new Set(files)));
}

const OTHER_STACKS: Record<string, Record<string, string>> = {
  'nestjs-node': {
    '.env.example': `NODE_ENV=development
PORT=3000
DATABASE_URL=postgresql://postgres:@localhost:5432/app?schema=public
REDIS_URL=redis://localhost:6379
`,
    '.gitignore': `/dist
/node_modules
/build
.env
.env.*
!.env.example
*.log
.DS_Store
`,
    '.prettierrc': `{
  "singleQuote": true,
  "trailingComma": "all"
}
`,
    'nest-cli.json': JSON.stringify(
      {
        $schema: 'https://json.schemastore.org/nest-cli',
        collection: '@nestjs/schematics',
        sourceRoot: 'src',
        compilerOptions: { deleteOutDir: true },
      },
      null,
      2
    ) + '\n',
    'package.json': JSON.stringify(
      {
        name: 'nestjs-app',
        version: '0.1.0',
        description: 'NestJS 12.7 / Node 26 LTS starter',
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
          '@nestjs/common': '^12.7.0',
          '@nestjs/config': '^4.0.2',
          '@nestjs/core': '^12.7.0',
          '@nestjs/platform-express': '^12.7.0',
          '@nestjs/swagger': '^12.0.0',
          '@prisma/client': '^6.10.0',
          'class-transformer': '^0.5.1',
          'class-validator': '^0.14.1',
          'reflect-metadata': '^0.2.2',
          rxjs: '^7.8.2',
        },
        devDependencies: {
          '@nestjs/cli': '^12.7.0',
          '@nestjs/schematics': '^12.0.0',
          '@types/express': '^5.0.6',
          '@types/node': '^26.0.0',
          prisma: '^6.10.0',
          typescript: '^6.0.0',
        },
      },
      null,
      2
    ) + '\n',
    'tsconfig.json': JSON.stringify(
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
    ) + '\n',
    'tsconfig.build.json': JSON.stringify(
      {
        extends: './tsconfig.json',
        exclude: ['node_modules', 'test', 'dist', '**/*spec.ts'],
      },
      null,
      2
    ) + '\n',
    'src/main.ts': `import { ValidationPipe } from '@nestjs/common';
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
    }),
  );

  const config = new DocumentBuilder()
    .setTitle(process.env.APP_NAME || 'NestJS API')
    .setDescription('API REST NestJS 12.7 / Node 26 LTS')
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document);

  const port = Number(process.env.PORT || 3000);
  await app.listen(port, '0.0.0.0');
}
void bootstrap();
`,
    'src/app.module.ts': `import { Module } from '@nestjs/common';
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
`,
    'src/app.controller.ts': `import { Body, Controller, Get, Post } from '@nestjs/common';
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
`,
    'src/app.service.ts': `import { Injectable } from '@nestjs/common';

@Injectable()
export class AppService {
  getInfo() {
    return {
      service: process.env.APP_NAME || 'nestjs-app',
      stack: 'NestJS 12.7 / Node 26 LTS',
      timestamp: new Date().toISOString(),
    };
  }
}
`,
    'src/dto/echo.dto.ts': `import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class CreateAuditEntryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  action!: string;
}
`,
    'src/health/health.controller.ts': `import { Controller, Get } from '@nestjs/common';

@Controller('health')
export class HealthController {
  @Get()
  check() {
    return {
      status: 'ok',
      node: process.version,
      arch: process.arch,
    };
  }
}
`,
    'prisma/schema.prisma': `generator client {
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
`,
    'test/health.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('HealthController exposes /health route and ValidationPipe is strict', () => {
  const healthSrc = fs.readFileSync(new URL('../src/health/health.controller.ts', import.meta.url), 'utf-8');
  const mainSrc = fs.readFileSync(new URL('../src/main.ts', import.meta.url), 'utf-8');
  assert.match(healthSrc, /@Controller\\('health'\\)/);
  assert.match(mainSrc, /forbidNonWhitelisted:\\s*true/);
});
`,
  },
  'python-fastapi': {
    '.env.example': `APP_NAME=FastAPI Service
APP_ENV=local
PORT=8000
DATABASE_URL=postgresql://postgres:@localhost:5432/app
REDIS_URL=redis://localhost:6379/0
`,
    '.gitignore': `__pycache__/
*.py[cod]
.venv/
venv/
.pytest_cache/
.ruff_cache/
.env
.env.*
!.env.example
`,
    'pyproject.toml': `[project]
name = "fastapi-app"
version = "0.1.0"
description = "FastAPI Bigger Applications official layout"
requires-python = ">=3.15"

[tool.ruff]
line-length = 100

[tool.pytest.ini_options]
pythonpath = ["."]
testpaths = ["tests"]
`,
    'requirements.txt': `fastapi>=0.168.0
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
`,
    'app/__init__.py': '',
    'app/core/__init__.py': '',
    'app/core/config.py': `from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    app_name: str = "FastAPI Service"
    app_env: str = "local"
    port: int = 8000

    class Config:
        env_file = ".env"
        extra = "ignore"


settings = Settings()
`,
    'app/dependencies.py': `from fastapi import Header, HTTPException


async def get_token_header(x_token: str | None = Header(default=None)):
    if x_token is not None and not x_token.strip():
        raise HTTPException(status_code=400, detail="X-Token header invalid")
    return x_token
`,
    'app/internal/__init__.py': '',
    'app/internal/admin.py': `from fastapi import APIRouter

router = APIRouter()


@router.get("/info")
async def read_admin_info():
    return {"admin": True, "status": "ready"}
`,
    'app/routers/__init__.py': '',
    'app/routers/items.py': `from fastapi import APIRouter
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/v1/items", tags=["items"])


class ItemPayload(BaseModel):
    name: str = Field(min_length=1, max_length=120)


@router.get("")
async def list_items():
    return []


@router.post("", status_code=201)
async def create_item(payload: ItemPayload):
    return {"created": True, "name": payload.name}
`,
    'app/routers/users.py': `from fastapi import APIRouter

router = APIRouter(prefix="/api/v1/users", tags=["users"])


@router.get("/me")
async def read_current_user():
    return {"username": "anonymous"}
`,
    'app/main.py': `import platform
from fastapi import FastAPI
from pydantic import BaseModel, Field
from app.core.config import settings
from app.internal import admin
from app.routers import items, users

app = FastAPI(title=settings.app_name, version="1.0.0")
app.include_router(users.router)
app.include_router(items.router)
app.include_router(admin.router, prefix="/api/v1/admin", tags=["admin"])


class AuditEntryRequest(BaseModel):
    action: str = Field(min_length=1, max_length=120)


@app.get("/health")
def health():
    return {
        "status": "ok",
        "python": platform.python_version(),
        "arch": platform.machine(),
    }


@app.get("/api/v1/info")
def info():
    return {
        "service": settings.app_name,
        "env": settings.app_env,
        "stack": "FastAPI 0.168 / Python 3.15",
    }


@app.post("/api/v1/audit", status_code=201)
def record_audit(payload: AuditEntryRequest):
    return {"accepted": True, "action": payload.action}
`,
    'tests/__init__.py': '',
    'tests/test_health.py': `from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_health():
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


def test_audit_validation():
    bad = client.post("/api/v1/audit", json={"action": ""})
    assert bad.status_code == 422
    ok = client.post("/api/v1/audit", json={"action": "deploy-check"})
    assert ok.status_code == 201
`,
  },
  'java-springboot': {
    '.env.example': `SERVER_PORT=8080
SPRING_APPLICATION_NAME=springboot-service
SPRING_DATASOURCE_URL=jdbc:postgresql://localhost:5432/app
SPRING_DATASOURCE_USERNAME=postgres
SPRING_DATASOURCE_PASSWORD=
`,
    '.gitattributes': `*.java text eol=lf
*.xml text eol=lf
*.yml text eol=lf
`,
    '.gitignore': `target/
.mvn/wrapper/maven-wrapper.jar
.env
.env.*
!.env.example
*.class
*.log
.idea/
`,
    'pom.xml': `<project xmlns="http://maven.apache.org/POM/4.0.0"
         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">
  <modelVersion>4.0.0</modelVersion>
  <groupId>dz.wilaya</groupId>
  <artifactId>springboot-service</artifactId>
  <version>1.0.0</version>
  <parent>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-parent</artifactId>
    <version>4.2.1</version>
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
`,
    'src/main/java/dz/wilaya/service/Application.java': `package dz.wilaya.service;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.Map;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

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
        "stack", "Spring Boot 4.2.1 / Java 25 LTS",
        "arch", System.getProperty("os.arch"));
  }

  @PostMapping("/api/v1/audit")
  @ResponseStatus(HttpStatus.CREATED)
  public Map<String, Object> recordAudit(@Valid @RequestBody AuditPayload payload) {
    return Map.of("accepted", true, "action", payload.action());
  }
}
`,
    'src/main/resources/application.yml': `server:
  port: \${SERVER_PORT:8080}
spring:
  application:
    name: \${SPRING_APPLICATION_NAME:springboot-service}
management:
  endpoints:
    web:
      exposure:
        include: health,info
`,
    'src/main/resources/db/migration/V1__init.sql': `CREATE TABLE IF NOT EXISTS service_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  action VARCHAR(120) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`,
    'src/main/resources/static/.gitkeep': '',
    'src/main/resources/templates/.gitkeep': '',
    'src/test/java/dz/wilaya/service/ApplicationTests.java': `package dz.wilaya.service;

import static org.assertj.core.api.Assertions.assertThat;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

@SpringBootTest
class ApplicationTests {
  @Autowired
  private Application app;

  @Test
  void contextLoads() {
    assertThat(app.status()).containsKey("stack");
  }
}
`,
  },
  'go-microservice': {
    '.env.example': `PORT=8080
APP_ENV=local
DATABASE_URL=postgres://postgres:@localhost:5432/app?sslmode=disable
`,
    '.gitignore': `bin/
dist/
*.exe
*.test
*.out
.env
.env.*
!.env.example
`,
    'go.mod': `module example.com/app

go 1.27
`,
    'internal/config/config.go': `package config

import "os"

type Config struct {
	Port   string
	AppEnv string
}

func Load() Config {
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	env := os.Getenv("APP_ENV")
	if env == "" {
		env = "local"
	}
	return Config{Port: port, AppEnv: env}
}
`,
    'internal/health/handler.go': `package health

import (
	"encoding/json"
	"net/http"
	"runtime"
)

func Handler(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]string{
		"status": "ok",
		"go":     runtime.Version(),
		"arch":   runtime.GOARCH,
	})
}
`,
    'internal/health/handler_test.go': `package health

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestHandler(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/health", nil)
	rec := httptest.NewRecorder()
	Handler(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}
}
`,
    'cmd/server/main.go': `package main

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"example.com/app/internal/config"
	"example.com/app/internal/health"
)

type auditRequest struct {
	Action string \`json:"action"\`
}

func newRouter() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", health.Handler)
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
	cfg := config.Load()
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           newRouter(),
		ReadHeaderTimeout: 5 * time.Second,
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	go func() {
		logger.Info("service started", "port", cfg.Port, "env", cfg.AppEnv)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			logger.Error("server error", "err", err)
		}
	}()
	<-ctx.Done()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdownCtx)
}
`,
    'cmd/server/main_test.go': `package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestAuditValidation(t *testing.T) {
	req := httptest.NewRequest(http.MethodPost, "/api/v1/audit", strings.NewReader(\`{"action":""}\`))
	rec := httptest.NewRecorder()
	newRouter().ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d", rec.Code)
	}
}
`,
  },
  'nextjs-node': {
    '.env.example': `NEXT_PUBLIC_APP_NAME=Next.js App
PORT=3000
`,
    '.gitignore': `/node_modules
/.next/
/out/
/build
.env
.env.*
!.env.example
*.tsbuildinfo
next-env.d.ts
`,
    'next.config.ts': `import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
};

export default nextConfig;
`,
    'postcss.config.mjs': `const config = {
  plugins: {
    '@tailwindcss/postcss': {},
  },
};

export default config;
`,
    'package.json': JSON.stringify(
      {
        name: 'nextjs-app',
        version: '0.1.0',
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
          next: '^16.5.3',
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
    ) + '\n',
    'tsconfig.json': JSON.stringify(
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
          paths: { '@/*': ['./src/*'] },
        },
        include: ['next-env.d.ts', '**/*.ts', '**/*.tsx'],
        exclude: ['node_modules'],
      },
      null,
      2
    ) + '\n',
    'public/.gitkeep': '',
    'src/app/globals.css': `@import "tailwindcss";
`,
    'src/app/layout.tsx': `import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: process.env.NEXT_PUBLIC_APP_NAME || 'Next.js App',
  description: 'Next.js 16.5.3 / React 19.3.1 / Tailwind v4',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <body>{children}</body>
    </html>
  );
}
`,
    'src/app/page.tsx': `export default function HomePage() {
  return (
    <main className="min-h-screen p-8">
      <h1 className="text-2xl font-semibold">Next.js 16.5 + React 19.3</h1>
      <p className="mt-2 text-slate-600">Application prête pour le développement.</p>
    </main>
  );
}
`,
    'src/app/api/health/route.ts': `import { NextResponse } from 'next/server';

export async function GET() {
  return NextResponse.json({
    status: 'ok',
    stack: 'Next.js 16.5.3 / React 19.3.1',
    node: process.version,
    arch: process.arch,
  });
}
`,
    'test/health.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('Next.js API health route exposes GET /api/health', () => {
  const src = fs.readFileSync(new URL('../src/app/api/health/route.ts', import.meta.url), 'utf-8');
  assert.match(src, /export async function GET/);
});
`,
  },
  'react-vite': {
    '.env.example': `VITE_API_BASE_URL=http://localhost:8000
VITE_APP_NAME=React Vite App
`,
    '.editorconfig': `root = true

[*]
charset = utf-8
end_of_line = lf
indent_style = space
indent_size = 2
insert_final_newline = true
`,
    '.gitignore': `node_modules
dist
dist-ssr
*.local
.env
.env.*
!.env.example
`,
    'index.html': `<!doctype html>
<html lang="fr">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>React + Vite + TS</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`,
    'package.json': JSON.stringify(
      {
        name: 'react-vite-app',
        private: true,
        version: '0.1.0',
        type: 'module',
        scripts: {
          dev: 'vite',
          build: 'tsc -b && vite build',
          lint: 'tsc --noEmit',
          preview: 'vite preview',
        },
        dependencies: {
          react: '^19.3.1',
          'react-dom': '^19.3.1',
        },
        devDependencies: {
          '@types/react': '^19.3.0',
          '@types/react-dom': '^19.3.0',
          '@vitejs/plugin-react': '^6.3.1',
          typescript: '^6.0.0',
          vite: '^8.0.0',
        },
      },
      null,
      2
    ) + '\n',
    'tsconfig.json': JSON.stringify(
      {
        files: [],
        references: [{ path: './tsconfig.app.json' }, { path: './tsconfig.node.json' }],
      },
      null,
      2
    ) + '\n',
    'tsconfig.app.json': JSON.stringify(
      {
        compilerOptions: {
          target: 'ES2022',
          useDefineForClassFields: true,
          lib: ['ES2022', 'DOM', 'DOM.Iterable'],
          module: 'ESNext',
          skipLibCheck: true,
          moduleResolution: 'bundler',
          allowImportingTsExtensions: true,
          isolatedModules: true,
          moduleDetection: 'force',
          noEmit: true,
          jsx: 'react-jsx',
          strict: true,
        },
        include: ['src'],
      },
      null,
      2
    ) + '\n',
    'tsconfig.node.json': JSON.stringify(
      {
        compilerOptions: {
          target: 'ES2022',
          lib: ['ES2023'],
          module: 'ESNext',
          skipLibCheck: true,
          moduleResolution: 'bundler',
          allowImportingTsExtensions: true,
          isolatedModules: true,
          moduleDetection: 'force',
          noEmit: true,
          strict: true,
        },
        include: ['vite.config.ts'],
      },
      null,
      2
    ) + '\n',
    'vite.config.ts': `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
});
`,
    'public/.gitkeep': '',
    'src/assets/.gitkeep': '',
    'src/vite-env.d.ts': `/// <reference types="vite/client" />
`,
    'src/index.css': `:root {
  font-family: system-ui, -apple-system, sans-serif;
}
body {
  margin: 0;
}
`,
    'src/App.css': `.app {
  max-width: 960px;
  margin: 0 auto;
  padding: 2rem;
}
`,
    'src/App.tsx': `import './App.css';

export function App() {
  return (
    <main className="app">
      <h1>{import.meta.env.VITE_APP_NAME || 'React 19.3 + Vite'}</h1>
      <p>API : {import.meta.env.VITE_API_BASE_URL || 'non configurée'}</p>
    </main>
  );
}

export default App;
`,
    'src/main.tsx': `import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
`,
  },
  'vue-vite': {
    '.env.example': `VITE_API_BASE_URL=http://localhost:8000
VITE_APP_NAME=Vue Vite App
`,
    '.editorconfig': `root = true

[*]
charset = utf-8
end_of_line = lf
indent_style = space
indent_size = 2
insert_final_newline = true
`,
    '.gitignore': `node_modules
dist
dist-ssr
*.local
.env
.env.*
!.env.example
`,
    'env.d.ts': `/// <reference types="vite/client" />
`,
    'index.html': `<!doctype html>
<html lang="fr">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Vue 3 + Vite + TS</title>
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="/src/main.ts"></script>
  </body>
</html>
`,
    'package.json': JSON.stringify(
      {
        name: 'vue-vite-app',
        version: '0.1.0',
        private: true,
        type: 'module',
        scripts: {
          dev: 'vite',
          build: 'vue-tsc --build && vite build',
          lint: 'vue-tsc --noEmit',
          preview: 'vite preview',
        },
        dependencies: {
          vue: '^3.5.47',
        },
        devDependencies: {
          '@vitejs/plugin-vue': '^6.0.0',
          typescript: '^6.0.0',
          vite: '^8.0.0',
          'vue-tsc': '^3.0.0',
        },
      },
      null,
      2
    ) + '\n',
    'tsconfig.json': JSON.stringify(
      {
        files: [],
        references: [{ path: './tsconfig.node.json' }, { path: './tsconfig.app.json' }],
      },
      null,
      2
    ) + '\n',
    'tsconfig.app.json': JSON.stringify(
      {
        compilerOptions: {
          composite: true,
          tsBuildInfoFile: './node_modules/.tmp/tsconfig.app.tsbuildinfo',
          lib: ['ES2022', 'DOM', 'DOM.Iterable'],
          moduleResolution: 'bundler',
          strict: true,
        },
        include: ['env.d.ts', 'src/**/*', 'src/**/*.vue'],
      },
      null,
      2
    ) + '\n',
    'tsconfig.node.json': JSON.stringify(
      {
        compilerOptions: {
          composite: true,
          tsBuildInfoFile: './node_modules/.tmp/tsconfig.node.tsbuildinfo',
          module: 'ESNext',
          moduleResolution: 'bundler',
          strict: true,
        },
        include: ['vite.config.ts'],
      },
      null,
      2
    ) + '\n',
    'vite.config.ts': `import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
});
`,
    'public/.gitkeep': '',
    'src/components/.gitkeep': '',
    'src/router/.gitkeep': '',
    'src/assets/base.css': `body {
  margin: 0;
  font-family: system-ui, -apple-system, sans-serif;
}
`,
    'src/App.vue': `<script setup lang="ts">
const appName = import.meta.env.VITE_APP_NAME || 'Vue 3.5 + Vite';
</script>

<template>
  <main style="max-width: 960px; margin: 0 auto; padding: 2rem">
    <h1>{{ appName }}</h1>
    <p>Application Vue 3.5 prête pour le développement.</p>
  </main>
</template>
`,
    'src/main.ts': `import './assets/base.css';
import { createApp } from 'vue';
import App from './App.vue';

createApp(App).mount('#app');
`,
  },
  'angular-spa': {
    '.env.example': `NG_APP_API_URL=http://localhost:8000
`,
    '.editorconfig': `root = true

[*]
charset = utf-8
indent_style = space
indent_size = 2
insert_final_newline = true
`,
    '.gitignore': `/dist
/tmp
/out-tsc
/node_modules
/.angular/cache
.env
.env.*
!.env.example
`,
    'angular.json': JSON.stringify(
      {
        $schema: './node_modules/@angular/cli/lib/config/schema.json',
        version: 1,
        newProjectRoot: 'projects',
        projects: {
          'angular-app': {
            projectType: 'application',
            root: '',
            sourceRoot: 'src',
            prefix: 'app',
            architect: {
              build: {
                builder: '@angular/build:application',
                options: {
                  outputPath: 'dist/angular-app',
                  index: 'src/index.html',
                  browser: 'src/main.ts',
                  polyfills: [],
                  tsConfig: 'tsconfig.app.json',
                  assets: [{ glob: '**/*', input: 'public' }],
                  styles: ['src/styles.css'],
                  scripts: [],
                },
              },
            },
          },
        },
      },
      null,
      2
    ) + '\n',
    'package.json': JSON.stringify(
      {
        name: 'angular-app',
        version: '0.1.0',
        private: true,
        scripts: {
          ng: 'ng',
          start: 'ng serve',
          build: 'ng build',
          lint: 'tsc --noEmit -p tsconfig.app.json',
          test: 'ng test --watch=false',
        },
        dependencies: {
          '@angular/common': '^21.0.0',
          '@angular/compiler': '^21.0.0',
          '@angular/core': '^21.0.0',
          '@angular/platform-browser': '^21.0.0',
          '@angular/router': '^21.0.0',
          rxjs: '~7.8.2',
          tslib: '^2.8.0',
        },
        devDependencies: {
          '@angular/build': '^21.0.0',
          '@angular/cli': '^21.0.0',
          '@angular/compiler-cli': '^21.0.0',
          typescript: '^5.9.0',
        },
      },
      null,
      2
    ) + '\n',
    'tsconfig.json': JSON.stringify(
      {
        compileOnSave: false,
        compilerOptions: {
          strict: true,
          noImplicitOverride: true,
          noPropertyAccessFromIndexSignature: true,
          noImplicitReturns: true,
          noFallthroughCasesInSwitch: true,
          skipLibCheck: true,
          isolatedModules: true,
          experimentalDecorators: true,
          moduleResolution: 'bundler',
          importHelpers: true,
          target: 'ES2022',
          module: 'ES2022',
        },
      },
      null,
      2
    ) + '\n',
    'tsconfig.app.json': JSON.stringify(
      {
        extends: './tsconfig.json',
        compilerOptions: { outDir: './out-tsc/app', types: [] },
        files: ['src/main.ts'],
        include: ['src/**/*.d.ts'],
      },
      null,
      2
    ) + '\n',
    'tsconfig.spec.json': JSON.stringify(
      {
        extends: './tsconfig.json',
        compilerOptions: { outDir: './out-tsc/spec', types: ['jasmine'] },
        include: ['src/**/*.spec.ts', 'src/**/*.d.ts'],
      },
      null,
      2
    ) + '\n',
    'public/.gitkeep': '',
    'src/index.html': `<!doctype html>
<html lang="fr">
  <head>
    <meta charset="utf-8" />
    <title>Angular 21 App</title>
    <base href="/" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
  </head>
  <body>
    <app-root></app-root>
  </body>
</html>
`,
    'src/styles.css': `body {
  margin: 0;
  font-family: system-ui, -apple-system, sans-serif;
}
`,
    'src/main.ts': `import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';

bootstrapApplication(App, appConfig).catch((err) => console.error(err));
`,
    'src/app/app.config.ts': `import { ApplicationConfig } from '@angular/core';
import { provideRouter } from '@angular/router';
import { routes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [provideRouter(routes)],
};
`,
    'src/app/app.routes.ts': `import { Routes } from '@angular/router';

export const routes: Routes = [];
`,
    'src/app/app.ts': `import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  protected readonly title = 'Angular 21';
}
`,
    'src/app/app.html': `<main class="container">
  <h1>{{ title }}</h1>
  <p>Application Angular 21 prête pour le développement.</p>
  <router-outlet />
</main>
`,
    'src/app/app.css': `.container {
  max-width: 960px;
  margin: 0 auto;
  padding: 2rem;
}
`,
    'src/app/app.spec.ts': `import { TestBed } from '@angular/core/testing';
import { App } from './app';

describe('App', () => {
  it('should create the app', async () => {
    await TestBed.configureTestingModule({ imports: [App] }).compileComponents();
    const fixture = TestBed.createComponent(App);
    expect(fixture.componentInstance).toBeTruthy();
  });
});
`,
  },
};

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  await materializeLaravel();
  console.log('[materialize] ✓ laravel-php');
  for (const [id, files] of Object.entries(OTHER_STACKS)) {
    const dir = path.join(OUT_DIR, id);
    const written = await writeTree(dir, files);
    await writeManifest(id, dir, written);
    console.log(`[materialize] ✓ ${id} (${written.length} fichiers)`);
  }
}

main().catch((err) => {
  console.error('[materialize] Erreur :', err);
  process.exit(1);
});
