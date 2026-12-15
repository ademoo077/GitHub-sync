import fs from 'node:fs/promises';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { getHostTelemetry } from './securityService.ts';

const CREST_IMAGE_PATH = path.resolve(
  process.cwd(),
  'public',
  'assets',
  'aistudio',
  'image_3c51aca1.png'
);

interface TableSpec {
  headers: string[];
  colWidths: number[];
  rows: string[][];
}

export async function generatePlatformDocumentationPdf(): Promise<Buffer> {
  let crestBuffer: Buffer | null = null;
  try {
    crestBuffer = await fs.readFile(CREST_IMAGE_PATH);
  } catch {
    crestBuffer = null;
  }

  const host = getHostTelemetry();
  const generatedAt = new Date().toLocaleString('fr-FR');

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 42,
      bufferPages: true,
      info: {
        Title: "Documentation Complète de la Plateforme SecOps & Git Sync — Wilaya d'Alger",
        Author: "Cellule Technique de Numérisation — Wilaya d'Alger",
        Subject:
          'Manuel complet d’architecture, d’exploitation SecOps, de déploiement multi-plateformes, Docker, Bases de données et Observabilité Backend',
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const margin = 42;
    const pageWidth = doc.page.width - margin * 2;
    const bottomLimit = doc.page.height - 54;

    const colors = {
      cyan: '#0891B2',
      cyanSoft: '#ECFEFF',
      navy: '#0C121D',
      dark: '#0F172A',
      text: '#1E293B',
      muted: '#475569',
      border: '#CBD5E1',
      zebra: '#F8FAFC',
      emerald: '#047857',
      amber: '#B45309',
    };

    let y = margin;

    const ensureSpace = (needed: number) => {
      if (y + needed > bottomLimit) {
        doc.addPage();
        y = margin;
      }
    };

    const addHeading = (num: string, title: string, subtitle?: string) => {
      ensureSpace(subtitle ? 58 : 42);
      y += 6;
      doc.rect(margin, y + 2, 4, 16).fill(colors.cyan);
      doc
        .fillColor(colors.cyan)
        .font('Helvetica-Bold')
        .fontSize(10)
        .text(num, margin + 12, y + 2, { continued: true })
        .fillColor(colors.dark)
        .fontSize(12.5)
        .text(`  ${title}`);
      y += 20;
      if (subtitle) {
        doc.fillColor(colors.muted).font('Helvetica').fontSize(8.8).text(subtitle, margin + 12, y, {
          width: pageWidth - 12,
        });
        y = doc.y + 4;
      }
      doc
        .moveTo(margin, y)
        .lineTo(margin + pageWidth, y)
        .strokeColor(colors.border)
        .lineWidth(0.75)
        .stroke();
      y += 10;
    };

    const addSubHeading = (title: string) => {
      ensureSpace(26);
      doc.fillColor(colors.dark).font('Helvetica-Bold').fontSize(10).text(title, margin, y);
      y = doc.y + 4;
    };

    const addParagraph = (text: string) => {
      doc.font('Helvetica').fontSize(9.2);
      const h = doc.heightOfString(text, { width: pageWidth, lineGap: 2 });
      ensureSpace(h + 8);
      doc.fillColor(colors.text).text(text, margin, y, { width: pageWidth, lineGap: 2 });
      y = doc.y + 7;
    };

    const addBullets = (items: string[]) => {
      for (const item of items) {
        doc.font('Helvetica').fontSize(9);
        const h = doc.heightOfString(item, { width: pageWidth - 16, lineGap: 1.5 });
        ensureSpace(h + 5);
        doc.fillColor(colors.cyan).font('Helvetica-Bold').fontSize(9).text('•', margin + 4, y);
        doc
          .fillColor(colors.text)
          .font('Helvetica')
          .fontSize(9)
          .text(item, margin + 16, y, { width: pageWidth - 16, lineGap: 1.5 });
        y = doc.y + 4;
      }
      y += 3;
    };

    const addCallout = (title: string, body: string, accent = colors.cyan) => {
      doc.font('Helvetica').fontSize(8.8);
      const bodyH = doc.heightOfString(body, { width: pageWidth - 24, lineGap: 1.5 });
      const totalH = bodyH + 26;
      ensureSpace(totalH + 8);
      doc
        .rect(margin, y, pageWidth, totalH)
        .fill('#F8FAFC')
        .strokeColor(colors.border)
        .lineWidth(0.7)
        .stroke();
      doc.rect(margin, y, 3.5, totalH).fill(accent);
      doc
        .fillColor(accent)
        .font('Helvetica-Bold')
        .fontSize(9)
        .text(title, margin + 12, y + 7, { width: pageWidth - 20 });
      doc
        .fillColor(colors.text)
        .font('Helvetica')
        .fontSize(8.8)
        .text(body, margin + 12, y + 20, { width: pageWidth - 24, lineGap: 1.5 });
      y += totalH + 10;
    };

    const addTable = (spec: TableSpec) => {
      const paddingX = 6;
      const paddingY = 5;

      const drawHeader = () => {
        const headerH = 20;
        doc.rect(margin, y, pageWidth, headerH).fill(colors.navy);
        let x = margin;
        spec.headers.forEach((hText, idx) => {
          doc
            .fillColor('#FFFFFF')
            .font('Helvetica-Bold')
            .fontSize(8.2)
            .text(hText, x + paddingX, y + 6, { width: spec.colWidths[idx] - paddingX * 2 });
          x += spec.colWidths[idx];
        });
        y += headerH;
      };

      ensureSpace(44);
      drawHeader();

      spec.rows.forEach((row, rIdx) => {
        doc.font('Helvetica').fontSize(8.2);
        let maxH = 14;
        row.forEach((cell, idx) => {
          const cellH = doc.heightOfString(cell, {
            width: spec.colWidths[idx] - paddingX * 2,
            lineGap: 1.2,
          });
          if (cellH > maxH) maxH = cellH;
        });
        const rowH = maxH + paddingY * 2;

        if (y + rowH > bottomLimit) {
          doc.addPage();
          y = margin;
          drawHeader();
        }

        if (rIdx % 2 === 1) {
          doc.rect(margin, y, pageWidth, rowH).fill(colors.zebra);
        } else {
          doc.rect(margin, y, pageWidth, rowH).fill('#FFFFFF');
        }
        doc
          .rect(margin, y, pageWidth, rowH)
          .strokeColor(colors.border)
          .lineWidth(0.45)
          .stroke();

        let x = margin;
        row.forEach((cell, idx) => {
          doc
            .fillColor(idx === 0 ? colors.dark : colors.text)
            .font(idx === 0 ? 'Helvetica-Bold' : 'Helvetica')
            .fontSize(8.2)
            .text(cell, x + paddingX, y + paddingY, {
              width: spec.colWidths[idx] - paddingX * 2,
              lineGap: 1.2,
            });
          x += spec.colWidths[idx];
        });
        y += rowH;
      });
      y += 10;
    };

    // =========================================================================
    // COVER / HEADER BANNER
    // =========================================================================
    doc
      .rect(margin, y, pageWidth, 108)
      .fill('#F8FAFC')
      .strokeColor(colors.border)
      .lineWidth(0.9)
      .stroke();
    doc.rect(margin, y, pageWidth, 4).fill(colors.cyan);

    if (crestBuffer) {
      try {
        doc.image(crestBuffer, margin + 14, y + 18, { fit: [68, 68] });
      } catch {
        // ignore image parse issues
      }
    }

    const titleX = crestBuffer ? margin + 96 : margin + 16;
    const titleW = pageWidth - (titleX - margin) - 16;
    doc
      .fillColor(colors.cyan)
      .font('Helvetica-Bold')
      .fontSize(8.5)
      .text("RÉPUBLIQUE ALGÉRIENNE DÉMOCRATIQUE ET POPULAIRE · WILAYA D'ALGER", titleX, y + 16, {
        width: titleW,
      });
    doc
      .fillColor(colors.dark)
      .font('Helvetica-Bold')
      .fontSize(14)
      .text('SecOps & Git Sync — Manuel Complet de la Plateforme', titleX, y + 31, {
        width: titleW,
      });
    const subtitleY = Math.max(y + 52, doc.y + 4);
    doc
      .fillColor(colors.muted)
      .font('Helvetica')
      .fontSize(9.2)
      .text(
        'Cellule Technique de Numérisation · Architecture, Sécurité, Déploiement Multi-Plateformes, Studio Docker, Bases de données & Observabilité Backend',
        titleX,
        subtitleY,
        { width: titleW }
      );
    doc
      .fontSize(8)
      .text(
        `Édition générée le ${generatedAt} · Hôte : ${host.hostname}`,
        titleX,
        Math.max(y + 88, doc.y + 5),
        { width: titleW }
      );

    y += 124;

    // Summary Cards
    const summaryCards = [
      { label: 'Stacks Supportées', val: '8 Modèles' },
      { label: 'Moteurs Migrations', val: '5 Frameworks' },
      { label: 'Rôles RBAC', val: 'SecOps & Dev' },
      { label: 'Sécurité', val: 'Zero-Shell / SSRF' },
    ];
    const cardW = (pageWidth - 24) / 4;
    summaryCards.forEach((c, idx) => {
      const cx = margin + idx * (cardW + 8);
      doc.rect(cx, y, cardW, 44).fill('#FFFFFF').strokeColor(colors.border).lineWidth(0.6).stroke();
      doc.fillColor(colors.muted).font('Helvetica').fontSize(7.8).text(c.label, cx + 9, y + 8);
      doc.fillColor(colors.dark).font('Helvetica-Bold').fontSize(11).text(c.val, cx + 9, y + 22);
    });
    y += 58;

    // Table of Contents Box
    addCallout(
      'SOMMAIRE DÉTAILLÉ DE LA DOCUMENTATION',
      [
        '1. Présentation générale, architecture technique & contrôle d’accès RBAC',
        '2. Supervision Plateformes, Sondes HTTP/TLS, Nginx/SSL, Pare-feu & Rapports SLA (SecOps)',
        '3. Déploiement Multi-Plateformes 1-Clic, Blue/Green, Coffre .env, Multi-Serveurs & MinIO S3',
        '4. Studio Docker complet : Conteneurs, Topologie SVG, Buildx Multi-Arch, Compose & Sauvegardes',
        '5. Bases de données & Migrations 1-Clic (Prisma, TypeORM, Alembic, Artisan, Flyway), Seeds & SQL/Redis',
        '6. Débogage & Observabilité Backend : Métriques CPU/RAM, Shell exec, Logs SSE & Testeur OpenAPI',
        '7. Synchronisation Git Bidirectionnelle, Éditeur de fichiers, Diff & Journal d’Audit',
        '8. Référence complète de l’API REST, Garanties de sécurité & Protocole de vérification',
      ].join('\n'),
      colors.cyan
    );

    // =========================================================================
    // CHAPTER 1
    // =========================================================================
    addHeading(
      'CHAPITRE 1',
      'Présentation Générale, Architecture & Contrôle d’Accès (RBAC)',
      'Vue d’ensemble du système unifié destiné au Responsable SecOps et au Développeur Backend.'
    );
    addParagraph(
      'SecOps & Git Sync est la console officielle de la Cellule Technique de Numérisation de la Wilaya d’Alger. Elle réunit dans un seul poste de pilotage la supervision sécurité des plateformes publiques, l’orchestration de déploiements multi-plateformes, le studio Docker complet (conteneurs, Buildx multi-architecture, Compose), la gestion des bases de données et migrations, l’observabilité backend en temps réel et la synchronisation Git bidirectionnelle avec GitHub.'
    );

    addSubHeading('1.1 Architecture technique en couches');
    addBullets([
      'Interface Client (React 19 + Vite 8 + Tailwind CSS v4) : console responsive thème sombre obsidienne/clair, jeton d’authentification conservé uniquement en mémoire JavaScript (aucun stockage persistant de jeton côté navigateur).',
      'Serveur Applicatif & API REST (Express 5 + Node.js TypeScript sur port 3000) : point d’entrée unique servant l’interface compilée et les routes /api/* protégées par authentification Bearer.',
      'Couche Services Métier Modulaire : services spécialisés pour l’authentification (authService), la sécurité et sondes TLS (securityService), l’infrastructure Nginx/SSL/pare-feu (infraNetworkService), les sauvegardes (backupService), les rapports SLA PDF/CSV (slaReportService), le déploiement multi-stack & coffre .env (deployPlatformService, envVaultService, nodesAndStorageService), Docker & Buildx (dockerService), les bases de données (dbStudioService), l’observabilité (observabilityService) et Git (gitService).',
      'Espaces de travail confinés (.git-sync-workspaces/) : stockage structuré des dépôts clonés, dépôts bare simulés, archives de sauvegarde, coffre chiffré, historique des migrations et configuration d’équipe.',
    ]);

    addSubHeading('1.2 Matrice des rôles et permissions (RBAC)');
    addTable({
      headers: ['Module / Capacité', 'Responsable SecOps (secops-lead)', 'Développeur Backend (backend-dev)'],
      colWidths: [185, 163, 163],
      rows: [
        [
          'Plateformes, Sondes HTTP/TLS & Audit',
          'Accès complet : ajout d’URLs, sondes en direct, remédiation 1-clic',
          'Masqué / Bloqué côté API (HTTP 403)',
        ],
        [
          'Nginx / Traefik, SSL Certbot & Pare-feu',
          'Accès complet : inspection routes, certificats et ports exposés',
          'Masqué / Bloqué côté API (HTTP 403)',
        ],
        [
          'Rapports SLA Officiels (PDF / CSV)',
          'Accès complet : tableaux SLA, incidents et exports officiels',
          'Masqué / Bloqué côté API (HTTP 403)',
        ],
        [
          'Multi-Serveurs SSH & Stockage MinIO S3',
          'Accès complet : nœuds Ed25519/WireGuard et réplication S3',
          'Masqué / Bloqué côté API (HTTP 403)',
        ],
        [
          'Gestion d’équipe & Comptes',
          'Création, activation/désactivation, changement de rôle et suppression',
          'Masqué / Bloqué côté API (HTTP 403)',
        ],
        [
          'Déploiement 1-Clic, Blue/Green & Coffre .env',
          'Accès complet',
          'Accès complet et autonome',
        ],
        [
          'Studio Docker, Buildx Multi-Arch & Compose',
          'Accès complet',
          'Accès complet : création/édition/redémarrage conteneurs et images',
        ],
        [
          'DB, Migrations, Seeds & Console SQL/Redis',
          'Accès complet',
          'Accès complet sur tous les dépôts déployés',
        ],
        [
          'Observabilité, Shell Exec, Logs SSE & API Tester',
          'Accès complet',
          'Accès complet : diagnostic conteneurs et test OpenAPI',
        ],
        [
          'Sauvegardes DB & Volumes + Git Sync + Journal',
          'Accès complet',
          'Accès complet : code, diff, sync, rollback et documentation',
        ],
      ],
    });

    // =========================================================================
    // CHAPTER 2
    // =========================================================================
    addHeading(
      'CHAPITRE 2',
      'Supervision Plateformes, Réseau, SSL & Rapports SLA (SecOps)',
      'Réservé au rôle Responsable SecOps pour gouverner la posture sécurité et la disponibilité des services.'
    );
    addSubHeading('2.1 Sondes HTTP/TLS & Inspection des en-têtes défensifs');
    addBullets([
      'Disponibilité & Latence : vérifie le code retour HTTP, le temps de réponse en ms et suit l’historique continu (sla-history.json).',
      'Inspection TLS/SSL : contrôle le protocole négocié (ex. TLSv1.3), l’émetteur du certificat et déclenche une alerte lorsque la date d’expiration approche (<= 7 jours).',
      'Matrice des 6 en-têtes défensifs : Strict-Transport-Security (HSTS), Content-Security-Policy (CSP), X-Content-Type-Options, X-Frame-Options, Referrer-Policy et Permissions-Policy.',
      'Télémétrie Hôte & Audit de durcissement : mesure charge CPU, cœurs, mémoire utilisée, uptime, et propose une remédiation 1-clic (.gitignore durci, génération de SECURITY.md, isolation réseau internal: true des bases Compose).',
    ]);

    addSubHeading('2.2 Reverse Proxy, Certbot SSL, Pare-feu & Rapports SLA');
    addBullets([
      'Infra, Proxy & Pare-feu : détecte les hôtes virtuels Nginx/Traefik, les certificats Let’s Encrypt/Certbot, les ports d’écoute système et signale toute exposition risquée sur 0.0.0.0.',
      'SLA & Rapports Officiels : calcule le taux de disponibilité global, la latence moyenne et P95, détecte automatiquement les fenêtres d’incident sur 24h, 7j ou 30j, et exporte des rapports PDF officiels et journaux CSV.',
    ]);

    // =========================================================================
    // CHAPTER 3
    // =========================================================================
    addHeading(
      'CHAPITRE 3',
      'Déploiement Multi-Plateformes, Blue/Green & Coffre .env',
      'Outils de mise en production rapide et sécurisée disponibles pour le Développeur Backend et le SecOps.'
    );

    addSubHeading('3.1 Catalogue 1-Clic Multi-Stacks, Scaffolding & Création Auto GitHub');
    addTable({
      headers: ['Modèle (Stack)', 'Runtime / Framework (Dernières versions)', 'Scaffolding & Ressources'],
      colWidths: [130, 185, 196],
      rows: [
        ['NestJS 11 / Node 22', 'NestJS 11 · TypeScript 5.8 · Prisma 6 · Swagger', '1 vCPU / 512 Mo · src/, prisma/schema.prisma, package.json complet'],
        ['Laravel 12 / PHP 8.4', 'Laravel 12 · PHP 8.4 FPM + Sanctum · Tailwind 4', '1 vCPU / 512 Mo · composer.json, artisan, routes/api.php, migrations'],
        ['Next.js 15 / React 19', 'Next.js 15.3 Standalone · React 19.1 · Tailwind 4', '1 vCPU / 512 Mo · next.config.ts, src/app/api/health, TypeScript 5.8'],
        ['FastAPI / Python 3.13', 'FastAPI 0.115 · Uvicorn 0.34 · SQLAlchemy 2 · Alembic', '1 vCPU / 512 Mo · app/main.py, requirements.txt, alembic.ini'],
        ['Go 1.24 Microservice', 'Go 1.24 · slog · Image Distroless Debian 12', '0.5 vCPU / 256 Mo · go.mod, cmd/server/main.go graceful shutdown'],
        ['Spring Boot 3.4', 'Java 21 LTS · Spring Boot 3.4.4 · Flyway · OpenAPI', '2 vCPU / 1024 Mo · pom.xml, Application.java, V1__init.sql'],
        ['PostgreSQL 17 + Redis', 'PostgreSQL 17 Alpine + Redis 7.4 isolés', '1 vCPU / 768 Mo · init/01-schema.sql & réseau interne'],
        ['WordPress 6.7 Durci', 'WordPress 6.7 / PHP 8.4 + MariaDB 11.4', '1 vCPU / 512 Mo · wp-hardening.php & réseau DB interne'],
      ],
    });

    addSubHeading('3.2 Création Auto GitHub, Pipelines CI/CD, Previews PR & Déploiement SSH Réel');
    addBullets([
      'Création automatique de dépôt GitHub : lors du déploiement 1-Clic (ou via + Ajouter -> Créer sur GitHub), l’API GitHub crée le dépôt privé ou public, initialise le code complet du framework et pousse la branche main avec .github/workflows/ci-cd.yml.',
      'Pipelines CI/CD & Environnements de Preview PR : génération automatique de workflows GitHub Actions adaptés à chaque stack (lint, tests unitaires, Buildx Docker, déploiement PR/production), suivi en direct des runs, déclenchement workflow_dispatch et environnements de prévisualisation PR isolés (pr-<N>.domaine) pilotés automatiquement par webhook pull_request (opened/synchronize/closed).',
      'Déploiement SSH réel & Bascule Blue/Green : transfert sécurisé (tar + SFTP) vers les nœuds Linux enregistrés via clé Ed25519 OpenSSH chiffrée et vérification TOFU d’empreinte hôte, exécution réelle docker compose up -d --build sur les slots :port (blue) et :port+100 (green), vérification HTTP /health avec rollback automatique en cas d’échec, et réécriture + rechargement réel Nginx (/etc/nginx/conf.d/<slug>.conf) ou Traefik (/etc/traefik/dynamic/<slug>.yml).',
      'Coffre .env chiffré (AES-256-GCM) & MinIO S3 : gestion isolée par environnement (staging/production), scanner anti-fuite pré-push et réplication S3/MinIO des sauvegardes.',
    ]);

    // =========================================================================
    // CHAPTER 4
    // =========================================================================
    addHeading(
      'CHAPITRE 4',
      'Studio Docker Complet, Buildx Multi-Arch, Compose & Sauvegardes',
      'Création, modification et orchestration complète des conteneurs, images multi-architectures et sauvegardes.'
    );
    addBullets([
      'Détection multi-couches & Topologie SVG : interroge en priorité /var/run/docker.sock, sinon la CLI docker, sinon analyse les fichiers docker-compose.yml et interfaces hôtes pour tracer le graphe interactif Hôte -> Réseaux -> Conteneurs & Ports.',
      'Création et Édition de conteneurs : formulaire modal dédié pour créer ou modifier un conteneur (image, ports public->privé, variables d’environnement, limites vCPU et RAM Mo, réseaux attachés, redémarrage automatique après Git Sync).',
      'Studio Images & Buildx Multi-Arch : sélection de presets Dockerfile par stack, sélection des plateformes cibles (linux/amd64, linux/arm64, linux/arm/v7), génération de fichier docker-bake.hcl et lancement de build multi-plateformes.',
      'Éditeur docker-compose.yml guidé : édition directe du fichier du dépôt avec insertion en 1 clic de blocs durcis (+ PostgreSQL 17, + Redis 7.4, + RabbitMQ 4.0, + Worker Queue Node 22).',
      'Sauvegardes DB & Volumes : création de snapshots manuels ou planifiés avec calcul d’empreinte SHA-256 et restauration contrôlée.',
    ]);

    // =========================================================================
    // CHAPTER 5
    // =========================================================================
    addHeading(
      'CHAPITRE 5',
      'Bases de Données, Migrations 1-Clic, Seeds & Console SQL/Redis',
      'Boîte à outils dédiée au Développeur Backend pour gérer schémas, jeux d’essai et requêtes.'
    );
    addTable({
      headers: ['Framework', 'Stack associée', 'Commandes / Squelette généré'],
      colWidths: [95, 130, 286],
      rows: [
        ['Prisma 6', 'NestJS 11 / Node 22', 'prisma/schema.prisma + prisma/migrations/ · npx prisma migrate deploy / status / reset'],
        ['TypeORM', 'NestJS 11 / TypeScript 5.8', 'src/migrations/ · npx typeorm migration:run / show / revert'],
        ['Alembic', 'FastAPI 0.115 / Python 3.13', 'alembic.ini + alembic/versions/ · alembic upgrade head / current / downgrade -1'],
        ['Artisan', 'Laravel 12 / PHP 8.4', 'database/migrations/ · php artisan migrate --force / status / rollback / db:seed'],
        ['Flyway', 'Spring Boot 3.4 / Java 21', 'src/main/resources/db/migration/V1__init.sql · flyway migrate / info / undo'],
      ],
    });
    addBullets([
      'Gestion des Seeds de test (database/seeds/) : création, édition, suppression et exécution directe de scripts SQL/JS confinés au répertoire seeds du dépôt.',
      'Console SQL & Redis rapide : prise en charge de PostgreSQL, MySQL et Redis. Lorsque le serveur cible est joignable et les CLI installées (psql, mysql, redis-cli), les requêtes s’exécutent en direct avec identifiants transmis par variables d’environnement (PGPASSWORD, MYSQL_PWD, REDISCLI_AUTH). Sinon, le moteur sandbox persistant permet de valider CREATE TABLE, INSERT, SELECT, SHOW TABLES, \\dt, PING, SET, GET, INCR, DEL, KEYS et INFO.',
    ]);

    // =========================================================================
    // CHAPTER 6
    // =========================================================================
    addHeading(
      'CHAPITRE 6',
      'Débogage & Observabilité Backend en Temps Réel',
      'Instrumentation temps réel des conteneurs, shell interactif sécurisé, streaming de logs et testeur d’API.'
    );
    addBullets([
      'Métriques CPU / RAM par conteneur : suivi continu (docker stats ou repli télémétrie hôte) avec pourcentage CPU, RAM utilisée/limite, I/O réseau RX/TX et nombre de processus (PIDs).',
      'Streaming des Logs en temps réel (SSE) : flux Server-Sent Events authentifié par en-tête Bearer via ReadableStream (sans token en URL), avec contrôles Démarrer, Pause/Reprise et Vider.',
      'Shell / Terminal conteneur (exec) : exécution de commandes de diagnostic (accessible aussi directement depuis la liste des conteneurs via le bouton « Shell & Live »).',
      'Inspecteur & Testeur OpenAPI / Swagger : détection automatique de openapi.yaml / swagger.json (ou génération en 1 clic d’un modèle complet), pré-remplissage des endpoints et exécution HTTP avec mesure de latence (ms), en-têtes et aperçu JSON.',
    ]);

    addCallout(
      'LISTE BLANCHE DU SHELL CONTENEUR (EXEC) & GARDE-FOUS',
      'Commandes autorisées : ls, pwd, whoami, id, uname, ps, df, free, uptime, cat, head, tail, grep, find, which, env, printenv, node, npm, npx, python, python3, pip, php, artisan, go, java, curl, wget, netstat, ss, ip, ping, prisma, alembic.\nLes opérateurs d’enchaînement ou redirection (; | && ` $() > <) sont bloqués et les variables sensibles (*PASSWORD*, *TOKEN*, *SECRET*, *KEY*) sont automatiquement masquées.',
      colors.amber
    );

    // =========================================================================
    // CHAPTER 7
    // =========================================================================
    addHeading(
      'CHAPITRE 7',
      'Git Sync Bidirectionnel, Éditeur de Fichiers & Journal d’Audit',
      'Contrôle bidirectionnel des dépôts entre le serveur déployé et GitHub avec filet de sécurité.'
    );
    addBullets([
      'Synchronisation 2 Sens : Fetch distant, Pull (GitHub -> Serveur), Push (Serveur -> GitHub) et Synchroniser (cycle complet avec tag automatique backup/pre-sync-*).',
      'Résolution de conflits & Stratégies : choix entre rebase-autostash, merge ou ff-only ; résolution guidée par fichier (« Garder Serveur » ou « Garder GitHub ») et rollback vers tout tag de snapshot.',
      '6 Workflows automatisés & Webhooks PR : branche tampon Pull Request, protection des chemins critiques (.env, secrets), webhooks GitHub push & pull_request vérifiés par HMAC-SHA256 (déploiement et nettoyage automatique des Previews PR), hooks post-pull et redémarrage automatique des conteneurs liés.',
      'Éditeur serveur & Diff colorisé : modification directe des fichiers du dépôt sur le serveur et inspection ligne par ligne des différences avant Push.',
      'Journal d’audit consolidé : traçabilité complète des synchronisations avec filtres par sens, statut et recherche plein texte.',
    ]);

    // =========================================================================
    // CHAPTER 8
    // =========================================================================
    addHeading(
      'CHAPITRE 8',
      'Référence Complète des Endpoints API REST',
      'Inventaire des routes exposées par le serveur Express 5 (port 3000). Toutes les routes hors /api/health, /api/auth/session|setup|login et /api/webhook/github requièrent un en-tête Authorization: Bearer.'
    );
    addTable({
      headers: ['Domaine', 'Méthodes & Endpoints principaux', 'Accès'],
      colWidths: [115, 296, 100],
      rows: [
        ['Santé & Auth', 'GET /api/health · GET /api/auth/session · POST /api/auth/setup|login|logout', 'Public / Session'],
        ['Équipe RBAC', 'GET|POST /api/auth/users · PATCH|DELETE /api/auth/users/:id', 'SecOps Lead'],
        ['Plateformes & Audit', 'GET|POST|DELETE /api/platforms · POST /api/platforms/:id/probe · GET /api/security/audit · POST /api/security/remediate', 'SecOps Lead'],
        ['Infra & SLA', 'GET /api/infra/overview · GET /api/sla/dashboard · GET /api/sla/export.pdf|csv', 'SecOps Lead'],
        ['Déploiement & Blue/Green', 'GET /api/deploy/templates|deployments|hardening · POST /api/deploy/provision · POST /api/deploy/deployments/:id/blue-green|rollback', 'SecOps & Dev'],
        ['CI/CD & Previews PR', 'GET|POST /api/cicd/:repoId/workflow(/generate) · GET|POST /api/cicd/:repoId/actions/runs|dispatch · GET|POST|DELETE /api/cicd/previews', 'SecOps & Dev'],
        ['Coffre .env & Scan', 'GET|PUT|DELETE /api/vault/:repoId/:env · POST /api/vault/:repoId/scan-leaks', 'SecOps & Dev'],
        ['Nœuds SSH & MinIO S3', 'GET|POST|DELETE /api/nodes · POST /api/nodes/:id/test|regenerate-key|exec-check · GET|PUT /api/storage/minio · POST .../test|sync', 'SecOps Lead'],
        ['Docker & Buildx', 'GET /api/docker/overview|images|logs · POST /api/docker/containers · POST /api/docker/images/build · GET|PUT /api/docker/compose/:repoId', 'SecOps & Dev'],
        ['Sauvegardes', 'GET /api/backups · POST /api/backups/targets/:id/run · POST /api/backups/records/:id/restore', 'SecOps & Dev'],
        ['DB & Migrations', 'GET /api/db-studio/:repoId · POST /api/db-studio/:repoId/migrations · PUT|DELETE|POST /api/db-studio/:repoId/seeds · POST /api/db-studio/console', 'SecOps & Dev'],
        ['Observabilité & API', 'GET /api/observability/metrics · POST /api/observability/containers/:id/exec · GET .../logs/stream · GET|POST /api/observability/openapi/:repoId · POST /api/observability/api-test', 'SecOps & Dev'],
        ['Git Sync & Webhooks', 'GET|POST|DELETE /api/repos · POST /api/repos/:id/link-github|fetch|pull|push|sync|rollback · POST /api/webhook/github · GET /api/docs/platform.pdf', 'SecOps & Dev'],
      ],
    });

    // =========================================================================
    // CHAPTER 9
    // =========================================================================
    addHeading(
      'CHAPITRE 9',
      'Garanties de Sécurité, Auto-Vérification & Dépannage',
      'Mécanismes de durcissement natifs et protocole de contrôle opérationnel.'
    );
    addSubHeading('9.1 Garanties de sécurité par conception');
    addBullets([
      'Authentification robuste : mots de passe hachés par scrypt avec sel aléatoire et comparaison en temps constant (timingSafeEqual) ; sessions gérées par jetons opaques en mémoire.',
      'Exécution sans shell : toutes les commandes Git, Docker, Buildx, migrations et clients SQL/Redis utilisent execFile avec tableaux d’arguments stricts (shell: false), éliminant toute injection de commande.',
      'Confinement strict du système de fichiers : chaque accès aux dépôts, fichiers Docker Compose, seeds ou sauvegardes est résolu et vérifié à l’intérieur de .git-sync-workspaces/.',
      'Protection réseau anti-SSRF : les sondes HTTP/TLS et le testeur d’API bloquent les adresses loopback, réseaux privés RFC1918, liens locaux (169.254.169.254) et résolutions DNS internes (avec exception contrôlée pour la sonde /api/health interne et les domaines enregistrés).',
      'Webhooks signés : validation cryptographique HMAC-SHA256 sur X-Hub-Signature-256.',
    ]);

    addSubHeading('9.2 Protocole d’auto-vérification en 7 points (Guide & Vérification)');
    addParagraph(
      'Depuis l’interface (onglet Déployer -> Guide & Vérification, ou raccourci latéral « Guide & Vérification Dev »), cliquez sur « Lancer l’auto-vérification complète » pour contrôler en temps réel : (1) GET /api/health, (2) GET /api/repos, (3) GET /api/docker/overview, (4) GET /api/observability/metrics, (5) GET /api/db-studio/:repoId, (6) Redis PING sur la console DB et (7) requête HTTP réelle vers /api/health via le testeur d’API.'
    );

    addSubHeading('9.3 Dépannage rapide');
    addBullets([
      'Mode compose-fallback / host-telemetry affiché : vérifiez que /var/run/docker.sock est monté dans le conteneur et que la CLI docker est présente dans le PATH.',
      'Mode workspace-tracker / workspace-sandbox dans DB Studio : les outils CLI (prisma, alembic, php, flyway, psql, mysql, redis-cli) ou la base cible ne sont pas encore installés/joignables localement ; les fichiers générés restent prêts pour le déploiement.',
      'Requête refusée par le Testeur d’API : utilisez une URL publique HTTPS/HTTP, un domaine enregistré dans Déploiements, ou l’endpoint /api/health du serveur.',
    ]);

    // =========================================================================
    // PAGINATED FOOTER ON EVERY PAGE
    // =========================================================================
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      const prevBottomMargin = doc.page.margins.bottom;
      doc.page.margins.bottom = 12;
      const footerY = doc.page.height - 32;
      doc
        .moveTo(margin, footerY - 6)
        .lineTo(margin + pageWidth, footerY - 6)
        .strokeColor(colors.border)
        .lineWidth(0.5)
        .stroke();
      doc
        .fillColor(colors.muted)
        .font('Helvetica')
        .fontSize(7.8)
        .text(
          "SecOps & Git Sync — Cellule Technique de Numérisation · Wilaya d'Alger",
          margin,
          footerY,
          { width: pageWidth * 0.72, lineBreak: false }
        );
      doc
        .fillColor(colors.muted)
        .font('Helvetica-Bold')
        .fontSize(7.8)
        .text(`Page ${i + 1} / ${range.count}`, margin + pageWidth * 0.72, footerY, {
          width: pageWidth * 0.28,
          align: 'right',
          lineBreak: false,
        });
      doc.page.margins.bottom = prevBottomMargin;
    }

    doc.end();
  });
}
