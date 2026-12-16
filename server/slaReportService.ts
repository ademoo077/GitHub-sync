import fs from 'node:fs/promises';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { getBackupsOverview } from './backupService.ts';
import { getInfraOverview } from './infraNetworkService.ts';
import {
  listPlatforms,
  probePlatform,
  runSecurityAudit,
  type HostedPlatform,
  type SlaProbeSample,
} from './securityService.ts';

function getWorkspacesRoot(): string {
  return process.env.SECOPS_WORKSPACES_ROOT
    ? path.resolve(process.env.SECOPS_WORKSPACES_ROOT)
    : path.resolve(process.cwd(), '.git-sync-workspaces');
}
function getSlaHistoryFile(): string {
  return path.join(getWorkspacesRoot(), 'sla-history.json');
}
const CREST_IMAGE_PATH = path.resolve(process.cwd(), 'public', 'assets', 'aistudio', 'image_3c51aca1.png');

export type SlaPeriod = '24h' | '7d' | '30d';

export interface SlaIncident {
  id: string;
  platformId: string;
  platformName: string;
  startedAt: string;
  endedAt: string;
  durationMinutes: number;
  cause: string;
}

export interface SlaDailyPoint {
  date: string;
  checks: number;
  uptimePct: number | null;
  avgLatencyMs: number | null;
}

export interface PlatformSlaSummary {
  platformId: string;
  name: string;
  url: string;
  environment: HostedPlatform['environment'];
  totalChecks: number;
  successfulChecks: number;
  failedChecks: number;
  uptimePct: number | null;
  avgLatencyMs: number | null;
  p95LatencyMs: number | null;
  downtimeMinutes: number;
  tlsValid: boolean | null;
  tlsDaysRemaining: number | null;
  headersPresent: number;
  headersTotal: number;
  lastCheckedAt: string | null;
  dailySeries: SlaDailyPoint[];
}

export interface SlaDashboardSummary {
  generatedAt: string;
  period: SlaPeriod;
  globalUptimePct: number | null;
  avgLatencyMs: number | null;
  totalChecks: number;
  totalIncidents: number;
  sslCompliantCount: number;
  totalHttpsPlatforms: number;
  platforms: PlatformSlaSummary[];
  incidents: SlaIncident[];
  dailyTrend: SlaDailyPoint[];
}

let slaTimer: NodeJS.Timeout | null = null;

async function readSlaSamples(): Promise<SlaProbeSample[]> {
  try {
    const raw = await fs.readFile(getSlaHistoryFile(), 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SlaProbeSample[]) : [];
  } catch {
    return [];
  }
}

function periodMs(period: SlaPeriod): number {
  if (period === '24h') return 24 * 60 * 60 * 1000;
  if (period === '7d') return 7 * 24 * 60 * 60 * 1000;
  return 30 * 24 * 60 * 60 * 1000;
}

function percentile95(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
  return sorted[idx];
}

function buildDailyBuckets(daysCount: number, samples: SlaProbeSample[]): SlaDailyPoint[] {
  const buckets: SlaDailyPoint[] = [];
  const today = new Date();
  for (let i = daysCount - 1; i >= 0; i -= 1) {
    const d = new Date(today);
    d.setUTCDate(today.getUTCDate() - i);
    const key = d.toISOString().slice(0, 10);
    const daySamples = samples.filter((s) => s.timestamp.slice(0, 10) === key);
    if (daySamples.length === 0) {
      buckets.push({ date: key, checks: 0, uptimePct: null, avgLatencyMs: null });
    } else {
      const okCount = daySamples.filter((s) => s.reachable).length;
      const avgLat = Math.round(
        daySamples.reduce((acc, s) => acc + s.latencyMs, 0) / daySamples.length
      );
      buckets.push({
        date: key,
        checks: daySamples.length,
        uptimePct: Number(((okCount / daySamples.length) * 100).toFixed(2)),
        avgLatencyMs: avgLat,
      });
    }
  }
  return buckets;
}

function detectIncidents(platform: HostedPlatform, samples: SlaProbeSample[]): SlaIncident[] {
  const ordered = [...samples].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  const incidents: SlaIncident[] = [];
  let currentStart: SlaProbeSample | null = null;
  let lastBad: SlaProbeSample | null = null;

  for (const s of ordered) {
    if (!s.reachable) {
      if (!currentStart) currentStart = s;
      lastBad = s;
    } else if (currentStart && lastBad) {
      const startMs = Date.parse(currentStart.timestamp);
      const endMs = Date.parse(s.timestamp);
      incidents.push({
        id: `inc-${platform.id}-${startMs}`,
        platformId: platform.id,
        platformName: platform.name,
        startedAt: currentStart.timestamp,
        endedAt: s.timestamp,
        durationMinutes: Math.max(1, Math.round((endMs - startMs) / 60000)),
        cause:
          lastBad.statusCode && lastBad.statusCode >= 500
            ? `Erreur HTTP ${lastBad.statusCode}`
            : 'Service injoignable / Timeout',
      });
      currentStart = null;
      lastBad = null;
    }
  }

  if (currentStart && lastBad) {
    const startMs = Date.parse(currentStart.timestamp);
    incidents.push({
      id: `inc-${platform.id}-${startMs}`,
      platformId: platform.id,
      platformName: platform.name,
      startedAt: currentStart.timestamp,
      endedAt: lastBad.timestamp,
      durationMinutes: Math.max(5, Math.round((Date.now() - startMs) / 60000)),
      cause:
        lastBad.statusCode && lastBad.statusCode >= 500
          ? `Erreur HTTP ${lastBad.statusCode} (en cours)`
          : 'Service hors ligne (en cours)',
    });
  }

  return incidents;
}

export async function getSlaDashboard(period: SlaPeriod = '7d'): Promise<SlaDashboardSummary> {
  const [platforms, allSamples] = await Promise.all([listPlatforms(), readSlaSamples()]);
  const cutoff = Date.now() - periodMs(period);
  const windowSamples = allSamples.filter((s) => {
    const ts = Date.parse(s.timestamp);
    return !Number.isNaN(ts) && ts >= cutoff;
  });

  const daysForChart = period === '24h' ? 2 : period === '7d' ? 7 : 30;
  const platformSummaries: PlatformSlaSummary[] = [];
  const allIncidents: SlaIncident[] = [];

  for (const plat of platforms) {
    let samples = windowSamples.filter((s) => s.platformId === plat.id);
    if (samples.length === 0 && plat.lastProbe) {
      samples = [
        {
          platformId: plat.id,
          platformName: plat.name,
          timestamp: plat.lastProbe.checkedAt,
          reachable: plat.lastProbe.reachable,
          statusCode: plat.lastProbe.statusCode,
          latencyMs: plat.lastProbe.latencyMs,
          tlsValid: plat.lastProbe.tlsValid,
          tlsDaysRemaining: plat.lastProbe.tlsDaysRemaining,
          headersPresent: plat.lastProbe.headers.filter((h) => h.present).length,
          headersTotal: plat.lastProbe.headers.length,
        },
      ];
    }

    const totalChecks = samples.length;
    const successfulChecks = samples.filter((s) => s.reachable).length;
    const failedChecks = totalChecks - successfulChecks;
    const latencies = samples.map((s) => s.latencyMs);
    const incidents = detectIncidents(plat, samples);
    allIncidents.push(...incidents);

    const downtimeMinutes = incidents.reduce((acc, inc) => acc + inc.durationMinutes, 0);

    platformSummaries.push({
      platformId: plat.id,
      name: plat.name,
      url: plat.url,
      environment: plat.environment,
      totalChecks,
      successfulChecks,
      failedChecks,
      uptimePct: totalChecks > 0 ? Number(((successfulChecks / totalChecks) * 100).toFixed(2)) : null,
      avgLatencyMs:
        latencies.length > 0
          ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
          : null,
      p95LatencyMs: percentile95(latencies),
      downtimeMinutes,
      tlsValid: plat.lastProbe?.tlsValid ?? null,
      tlsDaysRemaining: plat.lastProbe?.tlsDaysRemaining ?? null,
      headersPresent: plat.lastProbe?.headers.filter((h) => h.present).length ?? 0,
      headersTotal: plat.lastProbe?.headers.length ?? 6,
      lastCheckedAt: plat.lastProbe?.checkedAt ?? null,
      dailySeries: buildDailyBuckets(daysForChart, samples),
    });
  }

  const totalChecks = platformSummaries.reduce((a, p) => a + p.totalChecks, 0);
  const totalSuccess = platformSummaries.reduce((a, p) => a + p.successfulChecks, 0);
  const validLatencies = platformSummaries
    .map((p) => p.avgLatencyMs)
    .filter((v): v is number => v !== null);
  const httpsPlatforms = platformSummaries.filter((p) => p.url.startsWith('https://'));
  const sslCompliantCount = httpsPlatforms.filter(
    (p) => p.tlsValid === true && (p.tlsDaysRemaining === null || p.tlsDaysRemaining > 7)
  ).length;

  return {
    generatedAt: new Date().toISOString(),
    period,
    globalUptimePct: totalChecks > 0 ? Number(((totalSuccess / totalChecks) * 100).toFixed(2)) : null,
    avgLatencyMs:
      validLatencies.length > 0
        ? Math.round(validLatencies.reduce((a, b) => a + b, 0) / validLatencies.length)
        : null,
    totalChecks,
    totalIncidents: allIncidents.length,
    sslCompliantCount,
    totalHttpsPlatforms: httpsPlatforms.length,
    platforms: platformSummaries,
    incidents: allIncidents.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)),
    dailyTrend: buildDailyBuckets(daysForChart, windowSamples),
  };
}

export async function probeAllPlatformsAndRecord(period: SlaPeriod = '7d'): Promise<SlaDashboardSummary> {
  const list = await listPlatforms();
  await Promise.all(list.map((p) => probePlatform(p.id).catch(() => null)));
  return getSlaDashboard(period);
}

export function startSlaProber(): void {
  if (slaTimer) return;
  slaTimer = setInterval(async () => {
    try {
      const list = await listPlatforms();
      for (const p of list) {
        await probePlatform(p.id).catch(() => {});
      }
    } catch {
      // ignore background tick
    }
  }, 5 * 60 * 1000);
  slaTimer.unref();
}

function csvCell(val: string | number | null | undefined): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (s.includes(';') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export async function generateOfficialCsvReport(period: SlaPeriod = '7d'): Promise<string> {
  const [sla, audit, infra, backups] = await Promise.all([
    getSlaDashboard(period),
    runSecurityAudit(),
    getInfraOverview(),
    getBackupsOverview(),
  ]);

  const lines: string[] = [];
  lines.push('RAPPORT OFFICIEL DE SUPERVISION & SÉCURITÉ;Cellule Technique de Numérisation — Wilaya d\'Alger');
  lines.push(`Date de génération;${new Date(sla.generatedAt).toLocaleString('fr-FR')}`);
  lines.push(`Période SLA analysée;${period === '24h' ? '24 heures' : period === '7d' ? '7 jours' : '30 jours'}`);
  lines.push(`Serveur hôte;${audit.host.hostname} (${audit.host.platform})`);
  lines.push('');

  lines.push('SECTION 1 : DISPONIBILITÉ SLA & SÉCURITÉ DES PLATEFORMES');
  lines.push('Plateforme;Environnement;URL;Disponibilité %;Sondes OK/Total;Latence Moy (ms);Latence P95 (ms);TLS Valide;Expiration TLS (jours);En-têtes défensifs');
  for (const p of sla.platforms) {
    lines.push(
      [
        p.name,
        p.environment,
        p.url,
        p.uptimePct !== null ? `${p.uptimePct}%` : 'N/A',
        `${p.successfulChecks}/${p.totalChecks}`,
        p.avgLatencyMs ?? 'N/A',
        p.p95LatencyMs ?? 'N/A',
        p.tlsValid === null ? 'HTTP' : p.tlsValid ? 'Valide' : 'Invalide',
        p.tlsDaysRemaining ?? 'N/A',
        `${p.headersPresent}/${p.headersTotal}`,
      ]
        .map(csvCell)
        .join(';')
    );
  }
  lines.push('');

  lines.push('SECTION 2 : REVERSE PROXY (NGINX/TRAEFIK) & CERTIFICATS LET\'S ENCRYPT');
  lines.push('Domaine;Moteur;Upstream;TLS Actif;Redirection HTTPS;Statut');
  for (const r of infra.routes) {
    lines.push(
      [r.domain, r.engine, r.upstream, r.tlsEnabled ? 'Oui' : 'Non', r.redirectHttps ? 'Oui' : 'Non', r.status]
        .map(csvCell)
        .join(';')
    );
  }
  lines.push('');

  lines.push('SECTION 3 : SAUVEGARDES BASES DE DONNÉES & VOLUMES');
  lines.push('Cible;Type;Mode;Déclencheur;Archive;Taille (octets);SHA-256;Date');
  for (const b of backups.records.slice(0, 20)) {
    lines.push(
      [b.targetName, b.targetType, b.mode, b.trigger, b.fileName, b.sizeBytes, b.sha256, b.createdAt]
        .map(csvCell)
        .join(';')
    );
  }
  lines.push('');

  lines.push('SECTION 4 : AUDIT SÉCURITÉ & PARE-FEU');
  lines.push('Portée;Sévérité;Cible;Constat');
  for (const f of audit.findings) {
    lines.push([f.scope, f.severity, f.targetName, f.title].map(csvCell).join(';'));
  }
  for (const w of infra.firewall.exposedPortWarnings) {
    lines.push(['firewall', 'warning', audit.host.hostname, w].map(csvCell).join(';'));
  }

  // UTF-8 BOM for clean French encoding in Excel
  return '\uFEFF' + lines.join('\r\n');
}

export async function generateOfficialPdfReport(period: SlaPeriod = '7d'): Promise<Buffer> {
  const [sla, audit, infra, backups] = await Promise.all([
    getSlaDashboard(period),
    runSecurityAudit(),
    getInfraOverview(),
    getBackupsOverview(),
  ]);

  const crestBuffer = await fs.readFile(CREST_IMAGE_PATH).catch(() => null);

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 42,
      info: {
        Title: `Rapport Officiel SecOps & SLA (${period}) — Cellule Technique de Numérisation · Wilaya d'Alger`,
        Author: "Cellule Technique de Numérisation — Wilaya d'Alger",
        Subject: 'Supervision des plateformes, SLA, SSL/Proxy, Pare-feu et Sauvegardes',
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width - 84;
    const cyan = '#0891B2';
    const dark = '#0F172A';
    const muted = '#475569';
    const border = '#CBD5E1';

    // Institutional Header Band
    doc.rect(42, 42, pageWidth, 82).fill('#F8FAFC').strokeColor(border).lineWidth(0.8).stroke();
    if (crestBuffer) {
      try {
        doc.image(crestBuffer, 54, 52, { fit: [60, 60] });
      } catch {
        // Ignore image parse error if corrupted
      }
    }

    const textStartX = crestBuffer ? 128 : 56;
    doc
      .fillColor(cyan)
      .font('Helvetica-Bold')
      .fontSize(9)
      .text("RÉPUBLIQUE ALGÉRIENNE DÉMOCRATIQUE ET POPULAIRE · WILAYA D'ALGER", textStartX, 53);
    doc
      .fillColor(dark)
      .font('Helvetica-Bold')
      .fontSize(15)
      .text('Cellule Technique de Numérisation', textStartX, 68);
    doc
      .fillColor(muted)
      .font('Helvetica')
      .fontSize(10)
      .text(
        `Rapport Officiel d'Exploitation, SLA (${period === '24h' ? '24h' : period === '7d' ? '7 jours' : '30 jours'}) & Posture Sécurité`,
        textStartX,
        89
      );
    doc
      .fontSize(8.5)
      .text(
        `Émis le ${new Date(sla.generatedAt).toLocaleString('fr-FR')} · Serveur : ${audit.host.hostname}`,
        textStartX,
        104
      );

    let y = 142;

    // Executive KPI Strip
    const kpis = [
      {
        label: 'Disponibilité SLA',
        value: sla.globalUptimePct !== null ? `${sla.globalUptimePct}%` : 'N/A',
      },
      {
        label: 'Latence Moyenne',
        value: sla.avgLatencyMs !== null ? `${sla.avgLatencyMs} ms` : 'N/A',
      },
      {
        label: 'Certificats SSL OK',
        value: `${sla.sslCompliantCount}/${sla.totalHttpsPlatforms}`,
      },
      {
        label: 'Sauvegardes SHA-256',
        value: String(backups.records.filter((r) => r.status === 'success').length),
      },
    ];
    const boxW = (pageWidth - 24) / 4;
    kpis.forEach((k, idx) => {
      const bx = 42 + idx * (boxW + 8);
      doc.rect(bx, y, boxW, 48).fill('#FFFFFF').strokeColor(border).lineWidth(0.7).stroke();
      doc.fillColor(muted).font('Helvetica').fontSize(8).text(k.label, bx + 10, y + 9);
      doc.fillColor(dark).font('Helvetica-Bold').fontSize(13).text(k.value, bx + 10, y + 23);
    });

    y += 66;

    const ensureSpace = (needed: number) => {
      if (y + needed > doc.page.height - 60) {
        doc.addPage();
        y = 48;
      }
    };

    const sectionTitle = (title: string) => {
      ensureSpace(45);
      doc.fillColor(cyan).font('Helvetica-Bold').fontSize(11).text(title, 42, y);
      y += 16;
      doc.moveTo(42, y).lineTo(42 + pageWidth, y).strokeColor(border).lineWidth(0.8).stroke();
      y += 8;
    };

    // Section 1: Platform SLA Table
    sectionTitle('1. Disponibilité SLA, Latence & Sécurité HTTP/TLS des Plateformes');
    for (const p of sla.platforms) {
      ensureSpace(34);
      const line1 = `${p.name} (${p.environment.toUpperCase()}) — ${p.url}`;
      const line2 = `SLA: ${p.uptimePct !== null ? `${p.uptimePct}%` : 'N/A'} (${p.successfulChecks}/${p.totalChecks} sondes) · Latence moy: ${p.avgLatencyMs ?? '—'} ms · TLS: ${p.tlsValid === null ? 'HTTP' : p.tlsValid ? `Valide (${p.tlsDaysRemaining ?? '?'}j)` : 'Invalide'} · En-têtes: ${p.headersPresent}/${p.headersTotal}`;
      doc.fillColor(dark).font('Helvetica-Bold').fontSize(9.5).text(line1, 46, y);
      y += 12;
      doc.fillColor(muted).font('Helvetica').fontSize(8.5).text(line2, 46, y, { width: pageWidth - 10 });
      y += 18;
    }
    if (sla.platforms.length === 0) {
      doc.fillColor(muted).font('Helvetica').fontSize(9).text('Aucune plateforme enregistrée.', 46, y);
      y += 18;
    }

    y += 8;

    // Section 2: Nginx / SSL / Firewall
    sectionTitle('2. Reverse Proxy (Nginx/Traefik), Certbot SSL & Pare-feu');
    doc
      .fillColor(dark)
      .font('Helvetica')
      .fontSize(9)
      .text(
        `Domaines Proxy détectés : ${infra.routes.length} · Certificats suivis : ${infra.certificates.length} · Ports en écoute : ${infra.listeningPorts.length} · Alertes exposition : ${infra.firewall.exposedPortWarnings.length}`,
        46,
        y
      );
    y += 16;
    for (const r of infra.routes.slice(0, 10)) {
      ensureSpace(20);
      doc
        .fillColor(muted)
        .font('Helvetica')
        .fontSize(8.5)
        .text(
          `• [${r.engine.toUpperCase()}] ${r.domain} → ${r.upstream} (TLS: ${r.tlsEnabled ? 'Actif' : 'Inactif'})`,
          48,
          y
        );
      y += 13;
    }
    for (const w of infra.firewall.exposedPortWarnings.slice(0, 6)) {
      ensureSpace(22);
      doc.fillColor('#B45309').font('Helvetica').fontSize(8.5).text(`! ${w}`, 48, y, { width: pageWidth - 12 });
      y += 14;
    }

    y += 8;

    // Section 3: Backups & Integrity
    sectionTitle('3. Sauvegardes Automatisées (Bases de données & Volumes Docker)');
    const successBackups = backups.records.filter((r) => r.status === 'success');
    if (successBackups.length === 0) {
      doc
        .fillColor(muted)
        .font('Helvetica')
        .fontSize(9)
        .text('Aucune archive générée pour le moment.', 46, y);
      y += 18;
    } else {
      for (const b of successBackups.slice(0, 10)) {
        ensureSpace(26);
        const kb = (b.sizeBytes / 1024).toFixed(1);
        doc
          .fillColor(dark)
          .font('Helvetica-Bold')
          .fontSize(8.5)
          .text(`• ${b.targetName} [${b.targetType.toUpperCase()} · ${b.trigger}]`, 46, y);
        y += 11;
        doc
          .fillColor(muted)
          .font('Helvetica')
          .fontSize(8)
          .text(
            `Archive: ${b.fileName} (${kb} Ko) · SHA-256: ${b.sha256.slice(0, 24)}... · ${new Date(b.createdAt).toLocaleString('fr-FR')}`,
            54,
            y
          );
        y += 14;
      }
    }

    y += 8;

    // Section 4: Security Audit Summary
    sectionTitle('4. Synthèse Audit de Durcissement');
    doc
      .fillColor(dark)
      .font('Helvetica')
      .fontSize(9)
      .text(
        `Contrôles conformes : ${audit.passedChecks.length} · Points d’attention ouverts : ${audit.findings.length} · Mémoire serveur : ${audit.host.memoryUsedPct}% (${audit.host.memoryUsedMb}/${audit.host.memoryTotalMb} Mo)`,
        46,
        y
      );
    y += 16;
    for (const f of audit.findings.slice(0, 10)) {
      ensureSpace(24);
      doc
        .fillColor(f.severity === 'critical' ? '#DC2626' : '#B45309')
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .text(`[${f.severity.toUpperCase()}] ${f.targetName} — ${f.title}`, 48, y, {
          width: pageWidth - 12,
        });
      y += 13;
    }

    // Footer
    ensureSpace(30);
    y = Math.max(y + 12, doc.page.height - 56);
    doc.moveTo(42, y).lineTo(42 + pageWidth, y).strokeColor(border).lineWidth(0.6).stroke();
    doc
      .fillColor(muted)
      .font('Helvetica')
      .fontSize(8)
      .text(
        "Document généré par SecOps & Git Sync — Cellule Technique de Numérisation · Wilaya d'Alger",
        42,
        y + 8,
        { align: 'center', width: pageWidth }
      );

    doc.end();
  });
}
