import type { TargetArch } from '../dockerService.ts';

export type StackTemplateId =
  | 'nestjs-node'
  | 'nextjs-node'
  | 'python-fastapi'
  | 'go-microservice'
  | 'java-springboot'
  | 'laravel-php'
  | 'react-vite'
  | 'vue-vite'
  | 'angular-spa'
  | 'react-native'
  | 'postgres-redis'
  | 'wordpress-hardened';

export type StackKind = 'backend' | 'frontend' | 'infra';

export interface DeployTemplateInfo {
  id: StackTemplateId;
  kind: StackKind;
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
    kind: 'backend',
    name: 'NestJS 12.7 / API TypeScript',
    stackLabel: 'Node 26.15 LTS + TypeScript + PostgreSQL 18 + Redis 8.2',
    description:
      'Architecture officielle @nestjs/cli (NestJS 12.7), API REST modulaire, tests unitaires et build multi-arch.',
    defaultPort: 3000,
    healthPath: '/health',
    dbEngine: 'postgres',
    recommendedCpu: '1.0',
    recommendedMemoryMb: 1024,
    runtimeImage: 'node:26-alpine',
    technologies: ['NestJS 12.7', 'Node 26.15 LTS', 'TypeScript', 'PostgreSQL 18', 'Redis 8.2'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
    codeqlLanguage: 'javascript-typescript',
  },
  {
    id: 'laravel-php',
    kind: 'backend',
    name: 'Laravel 13.44 / PHP 8.5',
    stackLabel: 'PHP-FPM 8.5.14 + Laravel 13.44 + MariaDB 11.4 + Redis 8.2',
    description:
      'Squelette officiel laravel/laravel (Laravel 13.44) avec .env.example standard, Artisan, config/, storage/, bootstrap/cache/, lang/, Vite + Tailwind v4, PHPUnit 12, Pint, Nginx + PHP-FPM 8.5 + MariaDB 11.4 + Redis 8.2.',
    defaultPort: 8000,
    healthPath: '/api/health',
    dbEngine: 'mysql',
    recommendedCpu: '1.0',
    recommendedMemoryMb: 1024,
    runtimeImage: 'php:8.5-fpm-alpine',
    technologies: ['Laravel 13.44', 'PHP 8.5.14', 'PHPUnit 12', 'MariaDB 11.4', 'Redis 8.2'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
    codeqlLanguage: null,
  },
  {
    id: 'python-fastapi',
    kind: 'backend',
    name: 'Python 3.15 / FastAPI 0.168',
    stackLabel: 'Python 3.15.3 + FastAPI 0.168.0 + Uvicorn + PostgreSQL 18',
    description:
      'Structure officielle FastAPI « Bigger Applications » (routers, dependencies, core, tests pytest) avec conteneur non-root.',
    defaultPort: 8000,
    healthPath: '/health',
    dbEngine: 'postgres',
    recommendedCpu: '1.0',
    recommendedMemoryMb: 1024,
    runtimeImage: 'python:3.15-slim',
    technologies: ['FastAPI 0.168.0', 'Python 3.15.3', 'Pydantic v2', 'PostgreSQL 18', 'Redis 8.2'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
    codeqlLanguage: 'python',
  },
  {
    id: 'go-microservice',
    kind: 'backend',
    name: 'Go 1.27 Microservice',
    stackLabel: 'Go 1.27.5 Distroless + PostgreSQL 18 + Redis 8.2',
    description:
      'Structure Go officielle (go mod init, cmd/, internal/), binaire statique compilé multi-arch sur Distroless nonroot.',
    defaultPort: 8080,
    healthPath: '/health',
    dbEngine: 'postgres',
    recommendedCpu: '0.5',
    recommendedMemoryMb: 512,
    runtimeImage: 'gcr.io/distroless/static-debian13:nonroot',
    technologies: ['Go 1.27.5', 'Distroless Debian 13', 'slog', 'PostgreSQL 18', 'ARM64'],
    targetArchitectures: ['linux/amd64', 'linux/arm64', 'linux/arm/v7'],
    codeqlLanguage: 'go',
  },
  {
    id: 'java-springboot',
    kind: 'backend',
    name: 'Java 25 LTS / Spring Boot 4.2.1',
    stackLabel: 'JDK 25 LTS + Spring Boot 4.2.1 + Maven + PostgreSQL 18',
    description:
      'Projet issu de Spring Initializr (Spring Boot 4.2.1 / Spring Framework 7, Actuator, Validation, JUnit 5, Maven multi-stage).',
    defaultPort: 8080,
    healthPath: '/actuator/health',
    dbEngine: 'postgres',
    recommendedCpu: '2.0',
    recommendedMemoryMb: 2048,
    runtimeImage: 'eclipse-temurin:25-jre-alpine',
    technologies: ['Spring Boot 4.2.1', 'Java 25 LTS', 'Actuator', 'Maven', 'PostgreSQL 18'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
    codeqlLanguage: 'java-kotlin',
  },
  {
    id: 'nextjs-node',
    kind: 'frontend',
    name: 'Next.js 16.5 / React 19.3',
    stackLabel: 'Node 26.15 LTS + Next.js 16.5.3 + React 19.3.1 + Tailwind v4',
    description:
      'Application générée avec create-next-app (App Router, TypeScript, Tailwind v4, output standalone) prête pour la production.',
    defaultPort: 3000,
    healthPath: '/api/health',
    dbEngine: 'postgres',
    recommendedCpu: '1.0',
    recommendedMemoryMb: 1024,
    runtimeImage: 'node:26-alpine',
    technologies: ['Next.js 16.5.3', 'React 19.3.1', 'Node 26.15 LTS', 'Tailwind v4', 'TypeScript'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
    codeqlLanguage: 'javascript-typescript',
  },
  {
    id: 'react-vite',
    kind: 'frontend',
    name: 'React 19.3 / Vite TypeScript',
    stackLabel: 'React 19.3.1 + Vite 8 + TypeScript + Nginx',
    description:
      'Application SPA officielle create-vite (react-ts) avec build statique servi par Nginx non-root.',
    defaultPort: 8080,
    healthPath: '/health',
    dbEngine: 'none',
    recommendedCpu: '0.5',
    recommendedMemoryMb: 512,
    runtimeImage: 'nginx:1.27-alpine',
    technologies: ['React 19.3.1', 'Vite 8', 'TypeScript', 'Nginx'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
    codeqlLanguage: 'javascript-typescript',
  },
  {
    id: 'vue-vite',
    kind: 'frontend',
    name: 'Vue 3.5 / Vite TypeScript',
    stackLabel: 'Vue 3.5.47 + Vite 8 + TypeScript + Nginx',
    description:
      'Application SPA officielle create-vue (TypeScript, SFC) avec build statique servi par Nginx non-root.',
    defaultPort: 8080,
    healthPath: '/health',
    dbEngine: 'none',
    recommendedCpu: '0.5',
    recommendedMemoryMb: 512,
    runtimeImage: 'nginx:1.27-alpine',
    technologies: ['Vue 3.5.47', 'Vite 8', 'TypeScript', 'Nginx'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
    codeqlLanguage: 'javascript-typescript',
  },
  {
    id: 'angular-spa',
    kind: 'frontend',
    name: 'Angular 21 SPA',
    stackLabel: 'Angular 21 + TypeScript + Nginx',
    description:
      'Application SPA officielle @angular/cli (ng new) avec build production servi par Nginx non-root.',
    defaultPort: 8080,
    healthPath: '/health',
    dbEngine: 'none',
    recommendedCpu: '0.5',
    recommendedMemoryMb: 512,
    runtimeImage: 'nginx:1.27-alpine',
    technologies: ['Angular 21', 'TypeScript', 'RxJS', 'Nginx'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
    codeqlLanguage: 'javascript-typescript',
  },
  {
    id: 'react-native',
    kind: 'frontend',
    name: 'React Native / Expo Mobile',
    stackLabel: 'React Native 0.89 + Expo SDK 58 (58.1.4) + TypeScript (iOS / Android)',
    description:
      'Application mobile cross-platform iOS / Android générée avec create-expo-app (TypeScript, Metro) avec export Web statique servi par Nginx non-root.',
    defaultPort: 8080,
    healthPath: '/health',
    dbEngine: 'none',
    recommendedCpu: '1.0',
    recommendedMemoryMb: 1024,
    runtimeImage: 'nginx:1.27-alpine',
    technologies: ['React Native 0.89', 'Expo SDK 58', 'TypeScript', 'iOS / Android', 'Nginx'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
    codeqlLanguage: 'javascript-typescript',
  },
  {
    id: 'postgres-redis',
    kind: 'infra',
    name: 'PostgreSQL 18 + Redis 8.2',
    stackLabel: 'Cluster Données Souverain',
    description:
      'Socle base de données relationnelle PostgreSQL 18 + cache Redis 8.2 sur réseau interne isolé sans exposition publique.',
    defaultPort: 5432,
    healthPath: '/health',
    dbEngine: 'postgres',
    recommendedCpu: '2.0',
    recommendedMemoryMb: 2048,
    runtimeImage: 'postgres:18.7-alpine',
    technologies: ['PostgreSQL 18', 'Redis 8.2', 'Réseau Isolé'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
    codeqlLanguage: null,
  },
  {
    id: 'wordpress-hardened',
    kind: 'backend',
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

export const OFFICIAL_STACK_IDS: StackTemplateId[] = [
  'laravel-php',
  'nestjs-node',
  'python-fastapi',
  'java-springboot',
  'go-microservice',
  'nextjs-node',
  'react-vite',
  'vue-vite',
  'angular-spa',
  'react-native',
];

export function getTemplateById(id?: string | null): DeployTemplateInfo {
  return STACK_TEMPLATES.find((t) => t.id === id) || STACK_TEMPLATES[0];
}

export function getTemplateKind(id?: string | null): 'backend' | 'frontend' {
  const tpl = getTemplateById(id);
  return tpl.kind === 'frontend' ? 'frontend' : 'backend';
}
