import fs from 'node:fs';
import path from 'node:path';
import type { AuditResult } from '../core/types.ts';

const SNIPPET_01_WV = `// 01_web_vitals_attribution_live.js
// Baseado em https://github.com/googlechrome/web-vitals (Apache-2.0)
(async () => {
  const { onLCP, onINP, onCLS, onFCP, onTTFB } = await import('https://unpkg.com/web-vitals@4/dist/web-vitals.attribution.js?module');
  const logMetric = (m) => console.log('[CWV]', m.name, Math.round(m.name === 'CLS' ? m.value * 1000 : m.value) / (m.name === 'CLS' ? 1000 : 1), m.rating, m.attribution);
  onTTFB(logMetric);
  onFCP(logMetric);
  onLCP(logMetric, { reportAllChanges: true });
  onCLS(logMetric, { reportAllChanges: true });
  onINP(logMetric, { reportAllChanges: true, durationThreshold: 16 });
  console.info('Listeners web-vitals ativos (durationThreshold: 16ms). Interaja com a página.');
})();`;

const SNIPPET_02_INP = `// 02_inp_forense_elemento_px_loaf.js
// Registra todas as interações >= 100 ms com elemento HTML, seletor, posição (X, Y), altura em px do topo e LoAFs.
(() => {
  const loafs = [];
  try {
    new PerformanceObserver((l) => loafs.push(...l.getEntries())).observe({ type: 'long-animation-frame', buffered: true });
  } catch {}
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      if (!e.interactionId || e.duration < 100) continue;
      const el = e.target;
      const r = el?.getBoundingClientRect?.();
      const topPx = r ? Math.round(r.top + window.scrollY) : null;
      const hitLoafs = loafs.filter((f) => f.startTime <= e.startTime + e.duration && f.startTime + f.duration >= e.startTime);
      console.group(\`[INP >=100ms] \${e.name} | \${Math.round(e.duration)}ms | \${el?.tagName?.toLowerCase() || '?'}\`);
      console.log({
        elemento: el,
        id: el?.id || null,
        classes: el?.className || null,
        posicaoXY: r ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } : null,
        alturaTopoPx: topPx,
        inputDelayMs: Math.round(e.processingStart - e.startTime),
        processingMs: Math.round(e.processingEnd - e.processingStart),
        presentationDelayMs: Math.round((e.startTime + e.duration) - e.processingEnd),
        scriptsLoAF: hitLoafs.flatMap((f) => f.scripts || []).map((s) => ({ invoker: s.invoker, url: s.sourceURL, durMs: Math.round(s.duration), forcedLayoutMs: Math.round(s.forcedStyleAndLayoutDuration) })),
      });
      console.groupEnd();
    }
  }).observe({ type: 'event', buffered: true, durationThreshold: 16 });
  console.info('Monitor forense INP (>=100ms) ativo.');
})();`;

const SNIPPET_03_CLS = `// 03_cls_session_windows_sources.js
// Adaptado de https://github.com/nucliweb/webperf-snippets (MIT) — Session Windows oficiais + sources.
(() => {
  let maxVal = 0, curVal = 0, firstTs = 0, lastTs = 0;
  const shifts = [];
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      if (e.hadRecentInput) continue;
      if (!firstTs || e.startTime - lastTs > 1000 || e.startTime - firstTs > 5000) {
        firstTs = e.startTime; curVal = e.value;
      } else { curVal += e.value; }
      lastTs = e.startTime;
      if (curVal > maxVal) maxVal = curVal;
      shifts.push({
        startMs: Math.round(e.startTime),
        value: Number(e.value.toFixed(4)),
        sessionMax: Number(maxVal.toFixed(4)),
        sources: (e.sources || []).map((s) => ({ node: s.node, deltaY: s.currentRect && s.previousRect ? Math.round(s.currentRect.y - s.previousRect.y) : 0 })),
      });
    }
    console.table(shifts.map((s) => ({ startMs: s.startMs, value: s.value, sessionMax: s.sessionMax, node: s.sources[0]?.node?.tagName, deltaY: s.sources[0]?.deltaY })));
  }).observe({ type: 'layout-shift', buffered: true });
})();`;

const SNIPPET_04_LCP = `// 04_lcp_subparts_e_recursos_tao.js
// Adaptado de https://github.com/nucliweb/webperf-snippets (MIT) — LCP 4 subparts, TTFB (activationStart) e TAO/CORS.
(() => {
  const nav = performance.getEntriesByType('navigation')[0];
  const act = nav?.activationStart || 0;
  const ttfb = nav ? Math.max(0, Math.round(nav.responseStart - act)) : 0;
  new PerformanceObserver((list) => {
    const e = list.getEntries().at(-1);
    if (!e) return;
    const res = e.url ? performance.getEntriesByName(e.url)[0] : null;
    const lcpTime = Math.max(0, e.startTime - act);
    const loadDelay = res ? Math.max(0, res.startTime - ttfb) : 0;
    const loadDur = res ? Math.max(0, res.responseEnd - res.startTime) : 0;
    const renderDelay = Math.max(0, lcpTime - ttfb - loadDelay - loadDur);
    console.log('[LCP Subparts]', { lcpMs: Math.round(lcpTime), ttfb, loadDelay: Math.round(loadDelay), loadDur: Math.round(loadDur), renderDelay: Math.round(renderDelay), element: e.element, url: e.url });
  }).observe({ type: 'largest-contentful-paint', buffered: true });

  const blocking = performance.getEntriesByType('resource').filter((r) => r.renderBlockingStatus === 'blocking').map((r) => {
    const taoRestricted = !r.name.startsWith(location.origin) && r.requestStart === 0 && r.transferSize === 0;
    return { url: r.name, type: r.initiatorType, durMs: Math.round(r.duration), kb: taoRestricted ? 'TAO-restrito' : Math.round((r.transferSize || 0) / 1024) };
  });
  console.table(blocking);
})();`;

const SNIPPET_05_HINTS = `// 05_fonts_images_hints_audit.js
// Adaptado de https://github.com/nucliweb/webperf-snippets (MIT) — Fonts, Imagens e Resource Hints.
(() => {
  const preloads = Array.from(document.querySelectorAll('link[rel="preload"]')).map((l) => ({
    href: l.href, as: l.getAttribute('as'), crossorigin: l.hasAttribute('crossorigin'),
    used: performance.getEntriesByType('resource').some((r) => r.name === l.href),
  }));
  const imgIssues = Array.from(document.querySelectorAll('img')).filter((i) => {
    const r = i.getBoundingClientRect();
    return (i.loading === 'lazy' && i.getAttribute('fetchpriority') === 'high') || (r.top < innerHeight && i.loading === 'lazy') || (!i.hasAttribute('width') && r.top < innerHeight);
  }).map((i) => ({ src: i.currentSrc || i.src, loading: i.loading, fetchpriority: i.getAttribute('fetchpriority'), hasWidth: i.hasAttribute('width') }));
  console.log('Preloads:', preloads);
  console.log('Imagens com alertas:', imgIssues);
  console.log('Fontes carregadas:', [...document.fonts].filter((f) => f.status === 'loaded').length, 'não carregadas:', [...document.fonts].filter((f) => f.status === 'unloaded').length);
})();`;

export function generateDevtoolsKit(opts: {
  result: AuditResult;
  devtoolsDir: string;
  dateStr: string;
}) {
  const { result, devtoolsDir, dateStr } = opts;
  const snippetsDir = path.join(devtoolsDir, 'snippets');
  const promptsDir = path.join(devtoolsDir, 'prompts');
  fs.mkdirSync(snippetsDir, { recursive: true });
  fs.mkdirSync(promptsDir, { recursive: true });

  fs.writeFileSync(path.join(snippetsDir, '01_web_vitals_attribution_live.js'), SNIPPET_01_WV, 'utf8');
  fs.writeFileSync(path.join(snippetsDir, '02_inp_forense_elemento_px_loaf.js'), SNIPPET_02_INP, 'utf8');
  fs.writeFileSync(path.join(snippetsDir, '03_cls_session_windows_sources.js'), SNIPPET_03_CLS, 'utf8');
  fs.writeFileSync(path.join(snippetsDir, '04_lcp_subparts_e_recursos_tao.js'), SNIPPET_04_LCP, 'utf8');
  fs.writeFileSync(path.join(snippetsDir, '05_fonts_images_hints_audit.js'), SNIPPET_05_HINTS, 'utf8');

  const promptsJson = result.findings.filter((f) => f.devtoolsPrompt).map((f) => ({
    id: f.id,
    metric: f.metric,
    severity: f.severity,
    templates: f.templates,
    prompt: f.devtoolsPrompt,
  }));

  fs.writeFileSync(path.join(promptsDir, 'prompts_devtools_ai.json'), JSON.stringify(promptsJson, null, 2), 'utf8');

  const mdPrompts = [
    `# Prompts para o Modo IA do Chrome DevTools (AI Assistance) — ${dateStr}`,
    '',
    '> **Aviso de Privacidade:** O recurso *AI Assistance* do Chrome DevTools envia trechos do trace/DOM selecionado aos servidores do Google quando acionado manualmente pelo usuário, exigindo conta Google compatível.',
    '',
    '## Como usar',
    '1. Abra o Chrome DevTools → painel **Performance** → clique em **Load profile** e carregue o arquivo `.trace.json.gz` correspondente em `devtools/traces/`.',
    '2. Clique com o botão direito sobre a interação ou tarefa longa ofensora e selecione **Ask AI** (ou abra a aba **AI Assistance**).',
    '3. Cole o prompt correspondente ao achado abaixo:',
    '',
    ...promptsJson.map((p) => `### [${p.id}] ${p.metric} (${p.severity}) — ${p.templates.join(', ')}\n\`\`\`text\n${p.prompt}\n\`\`\`\n`),
  ];
  fs.writeFileSync(path.join(promptsDir, `Prompts_Modo_IA_Chrome_DevTools_${dateStr}.md`), mdPrompts.join('\n'), 'utf8');

  const readme = `# Kit Chrome DevTools — Auditoria CWV (${result.config.projeto} — ${dateStr})

- **\`traces/\`**: arquivos \`.trace.json.gz\` sanitizados, prontos para importar no painel **Performance** do Chrome DevTools.
- **\`recorder/\`**: fluxos \`.recorder.json\` importáveis no painel **Recorder** (reprodução em 1 clique com *Measure performance*).
- **\`snippets/\`**: 5 scripts para colar em **Sources → Snippets** (ou Console), com atribuição MIT a \`nucliweb/webperf-snippets\` e Apache-2.0 a \`googlechrome/web-vitals\`.
- **\`prompts/\`**: prompts prontos (Markdown e JSON) para usar no **Modo IA nativo do Chrome DevTools (AI Assistance)**.
`;
  fs.writeFileSync(path.join(devtoolsDir, 'README_Chrome_DevTools_e_Modo_IA.md'), readme, 'utf8');
}
