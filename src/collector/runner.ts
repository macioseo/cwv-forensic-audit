import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium, type Browser, type Page } from 'playwright-core';
import type { CalibrationResult, LabMetrics, LayoutShiftRecord, ProfileDef, ProfileRun, UrlInput } from '../core/types.ts';
import type { Deadline } from '../core/budget.ts';
import { ensureDir, isoLocal, log, samePage, sanitize, sleep, slug } from '../core/util.ts';
import { buildInitProbeScript, WEBPERF_AUDIT_FN } from './injected/probe.ts';
import { runScenarios } from './scenarios.ts';

export function findChrome(explicit?: string): string {
  const candidates = [
    explicit,
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
  ].filter(Boolean) as string[];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  throw new Error('Google Chrome não encontrado. Defina CHROME_PATH no .env.');
}

export async function launchBrowser(chromePath: string, headed = false): Promise<{ browser: Browser; chromeVersion: string }> {
  const args = ['--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--no-default-browser-check'];
  if (!headed) args.push('--headless=new');
  const browser = await chromium.launch({ executablePath: chromePath, headless: false, args });
  const version = browser.version();
  return { browser, chromeVersion: version };
}

/** Calcula Session Windows oficiais de CLS (gap <= 1s, janela máx <= 5s, ignorando hadRecentInput). */
export function computeClsSessionWindows(shifts: LayoutShiftRecord[]) {
  const clean = shifts.filter((s) => !s.hadRecentInput && s.value > 0).sort((a, b) => a.startTime - b.startTime);
  const windows: Array<{ start: number; end: number; value: number }> = [];
  let cur: { start: number; end: number; value: number } | null = null;
  for (const s of clean) {
    if (!cur || s.startTime - cur.end > 1000 || s.startTime - cur.start > 5000) {
      cur = { start: s.startTime, end: s.startTime, value: s.value };
      windows.push(cur);
    } else {
      cur.end = s.startTime;
      cur.value = Math.round((cur.value + s.value) * 10000) / 10000;
    }
  }
  const max = windows.reduce((m, w) => (w.value > m ? w.value : m), 0);
  return { value: Math.round(max * 10000) / 10000, windows };
}

function detectAntibot(title: string, htmlSnippet: string, status: number): boolean {
  const t = `${title} ${htmlSnippet}`.toLowerCase();
  if (status === 403 || status === 429) {
    if (/just a moment|attention required|cf-browser-verification|captcha|verify you are human|access denied|datadome|perimeterx|akamai/i.test(t)) return true;
  }
  return /cf-turnstile|g-recaptcha|hcaptcha|just a moment\.\.\./i.test(t);
}

export async function runProfileAudit(opts: {
  browser: Browser;
  input: UrlInput;
  profile: ProfileDef;
  calibration: CalibrationResult;
  deadline: Deadline;
  dirs: { traces: string; screenshots: string; recorder: string };
  dateStr: string;
}): Promise<{ run: ProfileRun; headers: Record<string, string>; htmlSnippet: string }> {
  const { browser, input, profile, calibration, deadline, dirs, dateStr } = opts;
  const startedAt = isoLocal();
  const tStart = Date.now();
  const tSlug = slug(input.template);
  const cpuRate = calibration.targets[profile.id]?.rate || 1;
  const errors: string[] = [];
  let responseHeaders: Record<string, string> = {};
  let responseStatus = 200;
  let htmlSnippet = '';

  const ctx = await browser.newContext({
    viewport: profile.viewport,
    screen: profile.screen,
    deviceScaleFactor: profile.deviceScaleFactor,
    isMobile: profile.isMobile,
    hasTouch: profile.hasTouch,
    userAgent: profile.userAgent,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    ignoreHTTPSErrors: false,
  });

  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);

  await cdp.send('Emulation.setUserAgentOverride', {
    userAgent: profile.userAgent,
    acceptLanguage: 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
    platform: profile.isMobile ? 'Android' : 'Win32',
    userAgentMetadata: profile.uaMetadata,
  }).catch(() => {});

  // Hardware concurrency / deviceMemory override leve
  await page.addInitScript(`
    try {
      Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => ${profile.hardwareConcurrency} });
      Object.defineProperty(navigator, 'deviceMemory', { get: () => ${profile.deviceMemory} });
    } catch {}
  `);

  const probeScript = buildInitProbeScript();
  await page.addInitScript(probeScript);

  // Throttling de Rede (bytes/s no CDP) e CPU calibrado
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: profile.network.latencyMs,
    downloadThroughput: Math.round((profile.network.downloadKbps * 1024) / 8),
    uploadThroughput: Math.round((profile.network.uploadKbps * 1024) / 8),
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuRate });

  // Captura trace CDP (se habilitado para o perfil)
  let tracingActive = false;
  const traceChunks: string[] = [];
  if (profile.phases.trace) {
    cdp.on('Tracing.dataCollected', (ev: any) => {
      if (Array.isArray(ev?.value)) {
        for (const item of ev.value) traceChunks.push(JSON.stringify(item));
      }
    });
    await cdp.send('Tracing.start', {
      categories: 'devtools.timeline,v8.execute,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.frame,blink.user_timing,loading',
      transferMode: 'ReportEvents',
    }).then(() => { tracingActive = true; }).catch((e) => errors.push(`Tracing.start: ${e.message}`));
  }

  page.on('response', (res) => {
    if (res.request().isNavigationRequest() && res.frame() === page.mainFrame() && samePage(res.url(), input.url)) {
      responseStatus = res.status();
      responseHeaders = res.headers();
    }
  });

  log.info(`→ [${input.template}] ${profile.label} (CPU ${cpuRate}x)...`);
  let finalUrl = input.url;
  let valid = true;
  let invalidReason: string | undefined;
  let blocked = false;

  try {
    const resp = await page.goto(input.url, { waitUntil: 'load', timeout: Math.min(75_000, Math.max(25_000, deadline.left())) });
    if (resp && !Object.keys(responseHeaders).length) {
      responseStatus = resp.status();
      responseHeaders = resp.headers();
    }
    finalUrl = page.url();
    await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
    await sleep(2000);
    const title = await page.title().catch(() => '');
    htmlSnippet = await page.evaluate(() => document.documentElement?.innerHTML?.slice(0, 4000) || '').catch(() => '');

    if (detectAntibot(title, htmlSnippet, responseStatus)) {
      blocked = true;
      valid = false;
      invalidReason = `Bloqueada por desafio antibot/WAF (HTTP ${responseStatus}). Solicite allowlist de IP/header ao cliente; não há contorno automático.`;
      log.warn(`  BLOQUEADA: ${invalidReason}`);
    } else if (!samePage(finalUrl, input.url)) {
      valid = false;
      invalidReason = `Redirecionamento inicial detectado (${input.url} → ${finalUrl}). Auditoria invalidada para evitar medir outra página.`;
      log.warn(`  INVÁLIDA: ${invalidReason}`);
    }
  } catch (e: any) {
    errors.push(`goto: ${e.message}`);
    valid = false;
    invalidReason = `Falha ao carregar URL: ${e.message}`;
  }

  const screenshots: Record<string, string> = {};
  let audits: any = {};
  let layoutShifts: LayoutShiftRecord[] = [];
  let steps: ProfileRun['steps'] = [];
  let navigationLog: ProfileRun['navigationLog'] = [];
  let recorderFile: string | undefined;
  let traceFile: string | undefined;
  let lab: LabMetrics = {};
  let loadLoafs: ProfileRun['loadLoafs'] = [];

  if (valid && !blocked) {
    if (profile.phases.screenshots) {
      const pLoad = path.join(dirs.screenshots, `${tSlug}_${profile.id}_load.png`);
      await page.screenshot({ path: pLoad }).catch(() => {});
      if (fs.existsSync(pLoad)) screenshots.load = pLoad;
    }

    // Fase de Scroll completo até o final da página (CLS e lazy-load sob 4G lento)
    if (profile.phases.scroll && !deadline.passed()) {
      await page.evaluate(() => (window as any).__CWV_PROBE__?.setShiftPhase?.('scroll')).catch(() => {});
      let y = 0;
      const stepPx = Math.max(350, Math.round(profile.viewport.height * 0.85));
      for (let i = 0; i < 30 && !deadline.passed(); i++) {
        const metrics = await page.evaluate((nextY) => {
          window.scrollTo({ top: nextY, behavior: 'instant' as any });
          const maxH = Math.max(document.documentElement.scrollHeight || 0, document.body?.scrollHeight || 0);
          return { y: window.scrollY || window.pageYOffset || 0, vh: window.innerHeight || 800, maxH };
        }, y).catch(() => null);
        if (!metrics) break;
        await sleep(350);
        if (metrics.y + metrics.vh >= metrics.maxH - 4) break;
        y = Math.min(metrics.maxH, metrics.y + stepPx);
      }
      // Garante alcance do rodapé e aguarda estabilização de shifts finais
      await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' as any })).catch(() => {});
      await sleep(700);
      if (profile.phases.screenshots) {
        const pScroll = path.join(dirs.screenshots, `${tSlug}_${profile.id}_scroll.png`);
        await page.screenshot({ path: pScroll }).catch(() => {});
        if (fs.existsSync(pScroll)) screenshots.scroll = pScroll;
      }
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' as any })).catch(() => {});
      await sleep(300);
    }

    audits = await page.evaluate(WEBPERF_AUDIT_FN).catch((e) => { errors.push(`audit: ${e.message}`); return {}; });

    // Fase de Interações (INP forense)
    if (profile.phases.interactions && !deadline.passed()) {
      await page.evaluate(() => (window as any).__CWV_PROBE__?.setShiftPhase?.('interaction')).catch(() => {});
      const res = await runScenarios({
        page,
        cdp,
        profile,
        auditedUrl: input.url,
        overrides: input.seletores,
        deadline,
        screenshotDir: profile.phases.screenshots ? dirs.screenshots : undefined,
        templateSlug: tSlug,
      });
      steps = res.steps;
      navigationLog = res.navigationLog;

      if (res.recorderSteps.length > 2) {
        recorderFile = path.join(dirs.recorder, `${tSlug}_${profile.id}.recorder.json`);
        fs.writeFileSync(recorderFile, JSON.stringify({ title: `CWV ${input.template} (${profile.id})`, steps: res.recorderSteps }, null, 2), 'utf8');
      }
    }

    // Coleta final de todos os frames (main + iframes injetados)
    let mainSnap: any = null;
    const allInteractions: any[] = [];
    for (const frame of page.frames()) {
      try {
        const snap = await frame.evaluate(() => (window as any).__CWV_PROBE__?.snapshot?.() || null);
        if (!snap) continue;
        if (frame === page.mainFrame()) mainSnap = snap;
        if (Array.isArray(snap.interactions)) allInteractions.push(...snap.interactions);
      } catch {}
    }

    layoutShifts = mainSnap?.layoutShifts || [];
    loadLoafs = mainSnap?.loafs || [];
    const clsCalc = computeClsSessionWindows(layoutShifts);
    const worstInteraction = allInteractions.reduce((m, i) => (i.duration > (m?.duration || 0) ? i : m), null as any);
    const tbtApprox = Math.round(loadLoafs.reduce((sum: number, l: any) => sum + (l.blockingDuration || Math.max(0, (l.duration || 0) - 50)), 0));

    lab = {
      lcp: mainSnap?.lcp?.value,
      lcpElement: mainSnap?.lcp?.element,
      lcpUrl: mainSnap?.lcp?.url,
      lcpSubparts: mainSnap?.lcp?.subparts,
      cls: mainSnap?.cls?.value ?? clsCalc.value,
      clsWindows: clsCalc.windows,
      fcp: mainSnap?.fcp?.value,
      ttfb: mainSnap?.ttfb?.value ?? audits?.ttfbStrict,
      inp: mainSnap?.inpLatest?.value ?? worstInteraction?.duration,
      inpTarget: mainSnap?.inpLatest?.target ?? worstInteraction?.element?.selector,
      tbtApprox,
    };
  }

  // Finaliza Tracing e salva sanitizado (.trace.json.gz)
  if (tracingActive) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 4000);
      cdp.once('Tracing.tracingComplete', () => { clearTimeout(timer); resolve(); });
      cdp.send('Tracing.end').catch(() => { clearTimeout(timer); resolve(); });
    });
    if (traceChunks.length) {
      traceFile = path.join(dirs.traces, `${tSlug}_${profile.id}_${dateStr}.trace.json.gz`);
      const raw = `{"traceEvents":[${traceChunks.join(',')}]}`;
      fs.writeFileSync(traceFile, zlib.gzipSync(Buffer.from(sanitize(raw), 'utf8')));
    }
  }

  await ctx.close().catch(() => {});

  const run: ProfileRun = {
    url: input.url,
    template: input.template,
    profile,
    cpuRate,
    startedAt,
    finishedAt: isoLocal(),
    durationSec: Math.round((Date.now() - tStart) / 1000),
    finalUrl,
    valid,
    invalidReason,
    blocked,
    lab,
    layoutShifts,
    steps,
    loadLoafs,
    audits,
    traceFile,
    screenshots,
    recorderFile,
    errors,
    navigationLog,
  };

  return { run, headers: responseHeaders, htmlSnippet };
}
