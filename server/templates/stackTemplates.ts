import type { TargetArch } from '../dockerService.ts';

export type StackTemplateId =
  | 'nestjs-node'
  | 'nextjs-node'
  | 'python-fastapi'
  | 'go-microservice'
  | 'java-springboot'
  | 'laravel-php'
  | 'postgres-redis'
  | 'wordpress-hardened';

export interface DeployTemplateInfo {
  id: StackTemplateId;
  name: string;
  stackLabel: string;
  description: string;
  defaultPort: number;
  healthPath: string;
  dbEngine: 'postgres' | 'mysql' | 'none';
  recommendedCpu: string;
  recommendedMemoryMb: number;
  runtimeImage: string;
  technologies: string[];
  targetArchitectures: TargetArch[];
  codeqlLanguage: 'javascript-typescript' | 'python' | 'go' | 'java-kotlin' | null;
}

export const STACK_TEMPLATES: DeployTemplateInfo[] = [
  {
    id: 'nestjs-node',
    name: 'NestJS 12 / API TypeScript',
    stackLabel: 'Node 26 LTS + TypeScript 6 + PostgreSQL 18 + Redis 8.2',
    description:
      'Architecture modulaire NestJS 12 (Swagger OpenAPI, Prisma 6, ValidationPipe strict), cache Redis 8.2, tests unitaires et build multi-arch.',
    defaultPort: 3000,
    healthPath: '/health',
    dbEngine: 'postgres',
    recommendedCpu: '1.0',
    recommendedMemoryMb: 1024,
    runtimeImage: 'node:26-alpine',
    technologies: ['NestJS 12', 'Node 26 LTS', 'TypeScript 6', 'PostgreSQL 18', 'Redis 8.2'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
    codeqlLanguage: 'javascript-typescript',
  },
  {
    id: 'laravel-php',
    name: 'Laravel 13 / PHP 8.5',
    stackLabel: 'PHP-FPM 8.5 + Laravel 13 + MariaDB 11.4 + Redis 8.2',
    description:
      'Squelette Laravel 13 complet (Composer 2, Artisan, Sanctum 4, FormRequest validation, PHPUnit 12, Pint, Vite 8 + Tailwind v4) durci derrière Nginx.',
    defaultPort: 8000,
    healthPath: '/api/health',
    dbEngine: 'mysql',
    recommendedCpu: '1.0',
    recommendedMemoryMb: 1024,
    runtimeImage: 'php:8.5-fpm-alpine',
    technologies: ['Laravel 13', 'PHP 8.5', 'PHPUnit 12', 'MariaDB 11.4', 'Redis 8.2'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
    codeqlLanguage: null, // PHP n'est pas supporté nativement par GitHub CodeQL
  },
  {
    id: 'nextjs-node',
    name: 'Next.js 16.5 / React 19.3 Full-Stack',
    stackLabel: 'Node 26 LTS + React 19.3 + Tailwind v4 + PostgreSQL 18',
    description:
      'Portail web App Router Next.js 16.5 standalone avec React 19.3, TypeScript 6, /api/health, validation stricte et PostgreSQL 18.',
    defaultPort: 3000,
    healthPath: '/api/health',
    dbEngine: 'postgres',
    recommendedCpu: '1.0',
    recommendedMemoryMb: 1024,
    runtimeImage: 'node:26-alpine',
    technologies: ['Next.js 16.5', 'React 19.3', 'Node 26 LTS', 'Tailwind v4', 'PostgreSQL 18'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
    codeqlLanguage: 'javascript-typescript',
  },
  {
    id: 'python-fastapi',
    name: 'Python 3.15 / FastAPI 0.165',
    stackLabel: 'Python 3.15 + FastAPI 0.165 + Uvicorn + PostgreSQL 18',
    description:
      'Microservice API REST async FastAPI 0.165 avec Pydantic v2, SQLAlchemy 2, Alembic, Ruff, pytest et conteneur non-root.',
    defaultPort: 8000,
    healthPath: '/health',
    dbEngine: 'postgres',
    recommendedCpu: '1.0',
    recommendedMemoryMb: 1024,
    runtimeImage: 'python:3.15-slim',
    technologies: ['FastAPI 0.165', 'Python 3.15', 'SQLAlchemy 2', 'PostgreSQL 18', 'Redis 8.2'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
    codeqlLanguage: 'python',
  },
  {
    id: 'go-microservice',
    name: 'Go 1.27 Microservice',
    stackLabel: 'Go 1.27 Distroless + PostgreSQL 18 + Redis 8.2',
    description:
      'Binaire statique haute performance Go 1.27 (slog, graceful shutdown, validation JSON, tests unitaires) compilé multi-arch sur Distroless nonroot.',
    defaultPort: 8080,
    healthPath: '/health',
    dbEngine: 'postgres',
    recommendedCpu: '0.5',
    recommendedMemoryMb: 512,
    runtimeImage: 'gcr.io/distroless/static-debian13:nonroot',
    technologies: ['Go 1.27', 'Distroless Debian 13', 'slog', 'PostgreSQL 18', 'ARM64'],
    targetArchitectures: ['linux/amd64', 'linux/arm64', 'linux/arm/v7'],
    codeqlLanguage: 'go',
  },
  {
    id: 'java-springboot',
    name: 'Java 25 LTS / Spring Boot 4.2',
    stackLabel: 'JDK 25 LTS + Spring Boot 4.2.0 + Flyway + PostgreSQL 18',
    description:
      'Backend entreprise JVM 25 LTS avec Spring Boot 4.2.0, Actuator, validation Bean Validation, JUnit 5, Flyway et Maven multi-stage.',
    defaultPort: 8080,
    healthPath: '/actuator/health',
    dbEngine: 'postgres',
    recommendedCpu: '2.0',
    recommendedMemoryMb: 2048,
    runtimeImage: 'eclipse-temurin:25-jre-alpine',
    technologies: ['Spring Boot 4.2.0', 'Java 25 LTS', 'Flyway', 'Actuator', 'PostgreSQL 18'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
    codeqlLanguage: 'java-kotlin',
  },
  {
    id: 'postgres-redis',
    name: 'PostgreSQL 18 + Redis 8.2',
    stackLabel: 'Cluster Données Souverain',
    description:
      'Socle base de données relationnelle PostgreSQL 18 + cache Redis 8.2 sur réseau interne isolé sans exposition publique.',
    defaultPort: 5432,
    healthPath: '/health',
    dbEngine: 'postgres',
    recommendedCpu: '2.0',
    recommendedMemoryMb: 2048,
    runtimeImage: 'postgres:18-alpine',
    technologies: ['PostgreSQL 18', 'Redis 8.2', 'Réseau Isolé'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
    codeqlLanguage: null,
  },
  {
    id: 'wordpress-hardened',
    name: 'WordPress 6.7 Durci',
    stackLabel: 'WP 6.7 PHP 8.4 Non-Root + MariaDB 11.4',
    description:
      'Site institutionnel WordPress 6.7 durci (cap_drop ALL, en-têtes CSP/HSTS, DB isolée et backup auto).',
    defaultPort: 8080,
    healthPath: '/wp-login.php',
    dbEngine: 'mysql',
    recommendedCpu: '1.0',
    recommendedMemoryMb: 1024,
    runtimeImage: 'wordpress:6-php8.4-fpm-alpine',
    technologies: ['WordPress 6.7', 'PHP 8.4', 'MariaDB 11.4', 'CSP/HSTS'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
    codeqlLanguage: null,
  },
];

export function getTemplateById(id?: string | null): DeployTemplateInfo {
  return STACK_TEMPLATES.find((t) => t.id === id) || STACK_TEMPLATES[0];
}
