import fs from 'node:fs';
import path from 'node:path';
import type { AuditConfig, AuditResult, UrlInput } from './core/types.ts';
import { buildProfiles } from './core/profiles.ts';
import { Budget, Deadline } from './core/budget.ts';
import { calibrate } from './core/calibration.ts';
import { dateStamp, ensureDir, isoLocal, loadDotEnv, log, readJson, safeFolderName, sha256File, slug, yearMonthShort } from './core/util.ts';
import { inferTemplateFromUrl, parseUrlsText, runInteractiveWizard } from './core/urlParser.ts';
import { findChrome, launchBrowser, runProfileAudit } from './collector/runner.ts';
import { buildExternalLinks, fetchCruxHistory, fetchCruxRecord, fetchPsiReference } from './crux/cruxClient.ts';
import { detectStack } from './stack/detector.ts';
import { analyzeTraceFile } from './trace/traceAnalyzer.ts';
import { buildFindings } from './analyzer/ruleEngine.ts';
import { renderCardsAndDashboard } from './visuals/cards.ts';
import { generateCLevelSlides } from './visuals/slides.ts';
import { generateCsvReports } from './reporters/csvReporter.ts';
import { generateJiraMarkdown } from './reporters/jiraReporter.ts';
import { generateDevtoolsKit } from './reporters/devtoolsKitReporter.ts';
import { generateDocxReport } from './reporters/docxReporter.ts';
import { loadBusinessXlsx } from './business/xlsxLoader.ts';

function parseArgs(argv: string[]) {
  const out: Record<string, any> = { positionalUrls: [] as string[] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--config' && argv[i + 1]) out.config = argv[++i];
    else if (a === '--cliente' && argv[i + 1]) out.cliente = argv[++i];
    else if (a === '--projeto' && argv[i + 1]) out.projeto = argv[++i];
    else if (a === '--dry-run') out.dryRun = true;
    else if (a === '--headed') out.headed = true;
    else if (a === '--csv-comma') out.csvSep = ',';
    else if (a === '--business' && argv[i + 1]) out.business = argv[++i];
    else if (a === '--out' && argv[i + 1]) out.outRoot = argv[++i];
    else if (a === '--wizard') out.wizard = true;
    else if (/^https?:\/\//i.test(a)) out.positionalUrls.push(a);
  }
  return out;
}

async function main() {
  loadDotEnv(process.cwd());
  const args = parseArgs(process.argv.slice(2));
  let raw: any = {};
  let configPath = 'interactive-wizard';

  if (args.positionalUrls.length > 0) {
    const urls: UrlInput[] = args.positionalUrls.map((u: string, i: number) => ({ url: u, template: inferTemplateFromUrl(u, i) }));
    raw = { cliente: args.cliente || 'Cliente_CWV', projeto: args.projeto || args.cliente || 'Cliente_CWV', urls };
    configPath = 'cli-urls';
  } else if (args.config) {
    configPath = path.resolve(args.config);
    if (configPath.toLowerCase().endsWith('.json')) {
      raw = readJson<any>(configPath);
    } else {
      const urls = parseUrlsText(fs.readFileSync(configPath, 'utf8'));
      raw = { cliente: args.cliente || path.basename(configPath, path.extname(configPath)), projeto: args.projeto || args.cliente || path.basename(configPath, path.extname(configPath)), urls };
    }
  } else if (args.wizard || process.stdin.isTTY) {
    raw = await runInteractiveWizard();
  } else {
    configPath = path.resolve('config/urls.example.json');
    raw = readJson<any>(configPath);
  }

  if (!Array.isArray(raw.urls) || raw.urls.length === 0) throw new Error('Informe ao menos 1 URL no arquivo de configuração.');
  if (raw.urls.length > 10) throw new Error(`Limite máximo de 10 URLs por execução (recebidas: ${raw.urls.length}).`);

  const config: AuditConfig = {
    projeto: raw.projeto || 'Projeto_CWV',
    cliente: raw.cliente || raw.projeto || 'Cliente',
    modo: raw.modo === 'forense' ? 'forense' : 'padrao',
    orcamentoMinutos: Number(raw.orcamentoMinutos || 55),
    urls: raw.urls,
    cruxApiKey: process.env.CRUX_API_KEY || undefined,
    chromePath: process.env.CHROME_PATH || undefined,
    businessXlsx: args.business || raw.businessXlsx,
    outputRoot: path.resolve(args.outRoot || process.env.CWV_OUTPUT_ROOT || raw.outputRoot || 'E:\\Clientes\\Neil Patel\\Clientes'),
    dryRun: Boolean(args.dryRun),
    configPath,
  };

  const dateStr = dateStamp();
  const ym = yearMonthShort();
  const runId = `${slug(config.projeto)}_${dateStr}_${Date.now().toString().slice(-4)}`;
  const clientDir = ensureDir(path.join(config.outputRoot, safeFolderName(config.cliente)));
  const outDir = ensureDir(path.join(clientDir, ym, 'cwv'));
  const dirs = {
    sheets: ensureDir(path.join(outDir, 'planilhas')),
    devtools: ensureDir(path.join(outDir, 'devtools')),
    traces: ensureDir(path.join(outDir, 'devtools', 'traces')),
    recorder: ensureDir(path.join(outDir, 'devtools', 'recorder')),
    cards: ensureDir(path.join(outDir, 'assets', 'cards')),
    slides: ensureDir(path.join(outDir, 'assets', 'slides_clevel')),
    screenshots: ensureDir(path.join(outDir, 'assets', 'screenshots')),
  };

  const chromePath = findChrome(config.chromePath);
  const { browser, chromeVersion } = await launchBrowser(chromePath, Boolean(args.headed));
  const profiles = buildProfiles(chromeVersion, config.modo);
  const budget = new Budget(config.orcamentoMinutos, 4);
  const startedAt = isoLocal();

  log.info(`Iniciando Auditoria CWV | Projeto: ${config.projeto} | URLs: ${config.urls.length} | Modo: ${config.modo} | Orçamento: ${config.orcamentoMinutos} min`);
  if (!config.cruxApiKey) log.warn('CRUX_API_KEY ausente — operando em modo Lab-Only com links diretos preservados.');

  const calibration = await calibrate(browser, profiles);
  const biz = await loadBusinessXlsx(config.businessXlsx);
  if (biz.rows.length) log.info(`Planilha GA4/GSC carregada: ${biz.rows.length} linha(s).`);

  const perUrl: AuditResult['perUrl'] = [];
  const warnings: string[] = [];
  const totalUnits = config.urls.length * profiles.length;
  let doneUnits = 0;

  for (const input of config.urls) {
    log.info(`\n=== Auditando Template: ${input.template} (${input.url}) ===`);

    const [cruxPhone, cruxDesk, histPhone, histDesk, psiMob, psiDesk] = await Promise.all([
      fetchCruxRecord(input.url, 'PHONE', config.cruxApiKey),
      fetchCruxRecord(input.url, 'DESKTOP', config.cruxApiKey),
      fetchCruxHistory(input.url, 'PHONE', config.cruxApiKey),
      fetchCruxHistory(input.url, 'DESKTOP', config.cruxApiKey),
      fetchPsiReference(input.url, 'mobile', config.cruxApiKey),
      fetchPsiReference(input.url, 'desktop', config.cruxApiKey),
    ]);

    const runs = [];
    let headers: Record<string, string> = {};
    let htmlSnippet = '';

    for (const profile of profiles) {
      if (config.dryRun && profile.id !== 'mobile-motog-4x') {
        doneUnits++;
        continue;
      }
      if (budget.exhausted()) {
        warnings.push(`Orçamento de ${config.orcamentoMinutos} min atingido antes de ${input.template}/${profile.id}.`);
        break;
      }
      const sliceMs = budget.slice(totalUnits - doneUnits);
      const res = await runProfileAudit({
        browser,
        input,
        profile,
        calibration,
        deadline: new Deadline(sliceMs),
        dirs: { traces: dirs.traces, screenshots: dirs.screenshots, recorder: dirs.recorder },
        dateStr,
      });
      if (Object.keys(res.headers).length) headers = res.headers;
      if (res.htmlSnippet) htmlSnippet = res.htmlSnippet;

      if (res.run.traceFile && fs.existsSync(res.run.traceFile)) {
        res.run.traceSummary = await analyzeTraceFile(res.run.traceFile);
      }
      runs.push(res.run);
      doneUnits++;
    }

    const refRun = runs.find((r) => r.valid) || runs[0];
    const resourceUrls = (refRun?.audits?.renderBlocking || []).map((r: any) => r.url);
    const stack = detectStack({
      headers,
      htmlSnippet,
      clientSignals: refRun?.audits?.clientSignals || {},
      resourceUrls,
    });

    const scopeP = cruxPhone.scope === 'origin' ? 'origin' : 'url';
    const scopeD = cruxDesk.scope === 'origin' ? 'origin' : 'url';

    perUrl.push({
      input,
      runs,
      crux: { PHONE: cruxPhone, DESKTOP: cruxDesk },
      history: { PHONE: histPhone, DESKTOP: histDesk },
      psi: { mobile: psiMob, desktop: psiDesk },
      stack,
      links: {
        cruxvis: {
          PHONE: buildExternalLinks(input.url, 'PHONE', scopeP).cruxvis,
          DESKTOP: buildExternalLinks(input.url, 'DESKTOP', scopeD).cruxvis,
        },
        cwvio: {
          PHONE: buildExternalLinks(input.url, 'PHONE', scopeP).cwvio,
          DESKTOP: buildExternalLinks(input.url, 'DESKTOP', scopeD).cwvio,
        },
      },
    });
  }

  const wvPkg = readJson<any>(path.resolve('node_modules/web-vitals/package.json'));
  const result: AuditResult = {
    config: { ...config, cruxApiKey: undefined }, // nunca gravar chave em artefatos
    runId,
    startedAt,
    finishedAt: isoLocal(),
    calibration,
    chromeVersion,
    toolVersion: '1.0.0',
    webVitalsVersion: wvPkg.version,
    perUrl,
    findings: [],
    business: biz.rows.length ? { rows: biz.rows, competitors: biz.competitors, params: {} } : undefined,
    warnings,
  };

  result.findings = buildFindings(result.perUrl, biz.rows);
  const { dashboardPath, cardFiles } = await renderCardsAndDashboard({ browser, result, outDir, cardsDir: dirs.cards, dateStr });
  const slideFiles = await generateCLevelSlides({ browser, result, slidesDir: dirs.slides, dateStr });
  await browser.close();

  const csvFiles = generateCsvReports({ result, sheetsDir: dirs.sheets, outRoot: clientDir, dateStr, sep: args.csvSep || ';' });
  const jiraPath = generateJiraMarkdown(result, outDir, dateStr);
  generateDevtoolsKit({ result, devtoolsDir: dirs.devtools, dateStr });
  const docxPath = await generateDocxReport({ result, cardFiles, outDir, dateStr });

  // Cadeia de custódia (manifest.json com SHA-256)
  const trackedFiles = [docxPath, dashboardPath, jiraPath, ...slideFiles, ...Object.values(csvFiles)].filter((f) => fs.existsSync(f));
  const manifest = {
    runId,
    startedAt: result.startedAt,
    finishedAt: result.finishedAt,
    chromeVersion,
    webVitalsVersion: result.webVitalsVersion,
    calibration,
    warnings,
    artifacts: trackedFiles.map((f) => ({ file: path.relative(outDir, f), sha256: sha256File(f) })),
  };
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

  log.info(`\n✔ Auditoria concluída em ${Math.round(budget.elapsedMs() / 1000)}s!`);
  log.info(`  Pasta de saída: ${outDir}`);
  log.info(`  DOCX: ${path.basename(docxPath)}`);
  log.info(`  Dashboard Cards: ${path.basename(dashboardPath)}`);
  log.info(`  Tickets Jira: ${path.basename(jiraPath)}`);
}

main().catch((e) => {
  log.error(e);
  process.exit(1);
});
