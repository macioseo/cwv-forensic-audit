import fs from 'node:fs';
import path from 'node:path';
import type { Browser } from 'playwright-core';
import type { AuditResult, CruxHistory, CruxRecord, ProfileRun } from '../core/types.ts';
import { rate, THRESHOLDS } from '../core/profiles.ts';
import { fmtCls, fmtMs, slug } from '../core/util.ts';

const COLORS = {
  good: '#0F9D58',
  'needs-improvement': '#E37400',
  poor: '#C5221F',
  'n/a': '#5F6368',
};

const LABELS: Record<string, string> = {
  good: 'BOM',
  'needs-improvement': 'PRECISA MELHORAR',
  poor: 'RUIM',
  'n/a': 'SEM DADOS',
};

function esc(s: string): string {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderStatusCardHtml(opts: {
  template: string;
  url: string;
  deviceLabel: string;
  crux: CruxRecord;
  labRun?: ProfileRun;
  dateStr: string;
  links: { cruxvis: string; cwvio: string };
}): string {
  const { template, url, deviceLabel, crux, labRun, dateStr, links } = opts;
  const scopeLabel = crux.available
    ? (crux.scope === 'url' ? 'CrUX: URL exata' : 'CrUX: Origin (fallback)')
    : 'Lab Only (sem CrUX)';

  const cwvPass = ['LCP', 'INP', 'CLS'].every((m) => {
    const val = crux.available ? crux.metrics[m]?.p75 : (m === 'LCP' ? labRun?.lab.lcp : m === 'INP' ? labRun?.lab.inp : labRun?.lab.cls);
    const r = rate(m as any, val);
    return r === 'good' || r === 'n/a';
  });

  const metricCards = (['LCP', 'INP', 'CLS', 'FCP', 'TTFB'] as const).map((m) => {
    const c = crux.metrics[m];
    const labVal = m === 'LCP' ? labRun?.lab.lcp : m === 'INP' ? labRun?.lab.inp : m === 'CLS' ? labRun?.lab.cls : m === 'FCP' ? labRun?.lab.fcp : labRun?.lab.ttfb;
    const primary = c?.p75 ?? labVal;
    const r = rate(m, primary);
    const color = COLORS[r];
    const fmt = (v: number | undefined) => (m === 'CLS' ? fmtCls(v) : fmtMs(v));
    const g = c?.good ?? (r === 'good' ? 100 : 0);
    const ni = c?.ni ?? (r === 'needs-improvement' ? 100 : 0);
    const p = c?.poor ?? (r === 'poor' ? 100 : 0);
    const metaStr = m === 'CLS' ? `Meta ≤ ${THRESHOLDS.CLS.good}` : `Meta ≤ ${fmtMs(THRESHOLDS[m].good)}`;

    return `
      <div class="m-card">
        <div class="m-head">
          <span class="m-name">${m}</span>
          <span class="m-badge" style="background:${color}18;color:${color};border:1px solid ${color}55">${LABELS[r]}</span>
        </div>
        <div class="m-val" style="color:${color}">${fmt(primary)}</div>
        <div class="m-sub">
          <span>${c?.p75 !== undefined ? 'Campo p75' : 'Lab medido'}</span>
          <span>${c?.p75 !== undefined && labVal !== undefined ? `Lab: ${fmt(labVal)}` : metaStr}</span>
        </div>
        <div class="bar">
          <div style="width:${g}%;background:${COLORS.good}"></div>
          <div style="width:${ni}%;background:${COLORS['needs-improvement']}"></div>
          <div style="width:${p}%;background:${COLORS.poor}"></div>
        </div>
        <div class="bar-leg">
          <span>Bom ${c?.good !== undefined ? c.good.toFixed(0) + '%' : '—'}</span>
          <span>Médio ${c?.ni !== undefined ? c.ni.toFixed(0) + '%' : '—'}</span>
          <span>Ruim ${c?.poor !== undefined ? c.poor.toFixed(0) + '%' : '—'}</span>
        </div>
      </div>`;
  }).join('');

  return `
  <div class="card">
    <div class="c-top">
      <div>
        <div class="c-tpl">${esc(template)} · <span class="dev">${esc(deviceLabel)}</span></div>
        <div class="c-url">${esc(url)}</div>
      </div>
      <div class="c-right">
        <span class="pill ${cwvPass ? 'pass' : 'fail'}">${cwvPass ? 'CWV APROVADO' : 'CWV REPROVADO'}</span>
        <span class="scope">${esc(scopeLabel)} · ${esc(dateStr)}</span>
      </div>
    </div>
    <div class="grid5">${metricCards}</div>
    <div class="c-foot">
      Referências: <a href="${esc(links.cwvio)}">corewebvitals.io</a> · <a href="${esc(links.cruxvis)}">cruxvis.withgoogle.com</a>
    </div>
  </div>`;
}

function buildSparkSvg(title: string, metric: 'LCP' | 'INP' | 'CLS', periods: Array<{ last: string }>, s?: CruxHistory['series'][string]): string {
  if (!s || !s.p75s.length) {
    return `<div class="h-box"><div class="h-title">${title}</div><div class="h-empty">Sem série histórica CrUX disponível</div></div>`;
  }
  const w = 320, h = 110, padL = 36, padR = 10, padT = 12, padB = 22;
  const vals = s.p75s.map((v) => (v === null ? null : Number(v)));
  const valid = vals.filter((v): v is number => v !== null);
  const t = THRESHOLDS[metric];
  const maxY = Math.max(t.poor * 1.15, ...valid, metric === 'CLS' ? 0.3 : 1000);
  const yOf = (v: number) => padT + (1 - Math.min(1, v / maxY)) * (h - padT - padB);
  const xOf = (i: number) => padL + (i / Math.max(1, vals.length - 1)) * (w - padL - padR);

  const pts = vals.map((v, i) => (v === null ? null : `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`)).filter(Boolean).join(' ');
  const lastVal = valid[valid.length - 1];
  const firstVal = valid[0];
  const delta = lastVal !== undefined && firstVal !== undefined ? lastVal - firstVal : 0;
  const deltaTxt = metric === 'CLS' ? `${delta >= 0 ? '+' : ''}${delta.toFixed(3)}` : `${delta >= 0 ? '+' : ''}${Math.round(delta)} ms`;
  const r = rate(metric, lastVal);

  return `
  <div class="h-box">
    <div class="h-head">
      <span class="h-title">${title} (p75)</span>
      <span class="h-stat" style="color:${COLORS[r]}">${metric === 'CLS' ? fmtCls(lastVal) : fmtMs(lastVal)} (${deltaTxt})</span>
    </div>
    <svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
      <rect x="${padL}" y="${yOf(t.good)}" width="${w - padL - padR}" height="${h - padB - yOf(t.good)}" fill="#0F9D5814"/>
      <rect x="${padL}" y="${yOf(t.poor)}" width="${w - padL - padR}" height="${yOf(t.good) - yOf(t.poor)}" fill="#E3740014"/>
      <line x1="${padL}" x2="${w - padR}" y1="${yOf(t.good)}" y2="${yOf(t.good)}" stroke="#0F9D58" stroke-dasharray="3,3" stroke-width="1"/>
      <line x1="${padL}" x2="${w - padR}" y1="${yOf(t.poor)}" y2="${yOf(t.poor)}" stroke="#C5221F" stroke-dasharray="3,3" stroke-width="1"/>
      <polyline fill="none" stroke="${COLORS[r]}" stroke-width="2.2" points="${pts}"/>
      <text x="4" y="${yOf(t.good) + 3}" font-size="9" fill="#0F9D58">${metric === 'CLS' ? t.good : fmtMs(t.good)}</text>
      <text x="4" y="${yOf(t.poor) + 3}" font-size="9" fill="#C5221F">${metric === 'CLS' ? t.poor : fmtMs(t.poor)}</text>
      <text x="${padL}" y="${h - 5}" font-size="9" fill="#5F6368">${esc(periods[0]?.last || '')}</text>
      <text x="${w - padR - 52}" y="${h - 5}" font-size="9" fill="#5F6368">${esc(periods[periods.length - 1]?.last || '')}</text>
    </svg>
  </div>`;
}

function renderHistoryCardHtml(opts: { template: string; url: string; deviceLabel: string; history: CruxHistory }): string {
  const { template, url, deviceLabel, history } = opts;
  return `
  <div class="card">
    <div class="c-top">
      <div>
        <div class="c-tpl">Histórico CrUX (${history.periods.length || 0} semanas) · ${esc(template)} · <span class="dev">${esc(deviceLabel)}</span></div>
        <div class="c-url">${esc(url)} (${history.available ? `escopo: ${history.scope}` : 'sem dados CrUX'})</div>
      </div>
    </div>
    <div class="grid3">
      ${buildSparkSvg('LCP', 'LCP', history.periods, history.series.LCP)}
      ${buildSparkSvg('INP', 'INP', history.periods, history.series.INP)}
      ${buildSparkSvg('CLS', 'CLS', history.periods, history.series.CLS)}
    </div>
  </div>`;
}

const CSS = `
  body { font-family: 'Segoe UI', Arial, sans-serif; background:#F4F6F9; color:#1F2937; margin:0; padding:24px; }
  .card { background:#FFF; border:1px solid #E5E7EB; border-radius:12px; padding:18px 20px; margin-bottom:18px; box-shadow:0 1px 3px rgba(0,0,0,0.06); max-width:1060px; }
  .c-top { display:flex; justify-content:space-between; align-items:flex-start; gap:12px; margin-bottom:14px; border-bottom:1px solid #F1F5F9; padding-bottom:10px; }
  .c-tpl { font-size:16px; font-weight:700; color:#111827; }
  .dev { color:#2563EB; font-weight:600; }
  .c-url { font-size:12px; color:#6B7280; margin-top:2px; word-break:break-all; }
  .c-right { text-align:right; display:flex; flex-direction:column; align-items:flex-end; gap:4px; }
  .pill { font-size:11px; font-weight:700; padding:4px 10px; border-radius:999px; letter-spacing:0.4px; }
  .pill.pass { background:#DCFCE7; color:#166534; }
  .pill.fail { background:#FEE2E2; color:#991B1B; }
  .scope { font-size:11px; color:#6B7280; }
  .grid5 { display:grid; grid-template-columns:repeat(5, 1fr); gap:10px; }
  .grid3 { display:grid; grid-template-columns:repeat(3, 1fr); gap:12px; }
  .m-card { border:1px solid #E5E7EB; border-radius:8px; padding:10px; background:#FAFAFA; }
  .m-head { display:flex; justify-content:space-between; align-items:center; margin-bottom:6px; }
  .m-name { font-size:12px; font-weight:700; color:#374151; }
  .m-badge { font-size:9px; font-weight:700; padding:2px 6px; border-radius:4px; }
  .m-val { font-size:22px; font-weight:800; line-height:1.1; margin-bottom:4px; }
  .m-sub { display:flex; justify-content:space-between; font-size:10px; color:#6B7280; margin-bottom:6px; }
  .bar { height:7px; border-radius:4px; overflow:hidden; display:flex; background:#E5E7EB; }
  .bar-leg { display:flex; justify-content:space-between; font-size:9px; color:#6B7280; margin-top:4px; }
  .c-foot { margin-top:10px; font-size:11px; color:#6B7280; }
  .c-foot a { color:#2563EB; text-decoration:none; }
  .h-box { border:1px solid #E5E7EB; border-radius:8px; padding:10px; background:#FAFAFA; }
  .h-head { display:flex; justify-content:space-between; align-items:center; margin-bottom:4px; }
  .h-title { font-size:12px; font-weight:700; }
  .h-stat { font-size:11px; font-weight:700; }
  .h-empty { font-size:12px; color:#9CA3AF; padding:24px 0; text-align:center; }
`;

export async function renderCardsAndDashboard(opts: {
  browser: Browser;
  result: AuditResult;
  outDir: string;
  cardsDir: string;
  dateStr: string;
}): Promise<{ dashboardPath: string; cardFiles: Record<string, { statusMobile?: string; statusDesktop?: string; historyMobile?: string; historyDesktop?: string }> }> {
  const { browser, result, outDir, cardsDir, dateStr } = opts;
  const ctx = await browser.newContext({ viewport: { width: 1120, height: 800 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const cardFiles: Record<string, any> = {};
  const allBlocks: string[] = [];

  async function snapHtml(htmlFragment: string, outPng: string) {
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body>${htmlFragment}</body></html>`);
    const el = page.locator('.card').first();
    await el.screenshot({ path: outPng });
  }

  for (const item of result.perUrl) {
    const tSlug = slug(item.input.template);
    cardFiles[item.input.url] = {};

    const mobRun = item.runs.find((r) => r.profile.id === 'mobile-motog-4x') || item.runs.find((r) => r.profile.device === 'mobile');
    const deskRun = item.runs.find((r) => r.profile.id === 'desktop-psi') || item.runs.find((r) => r.profile.device === 'desktop');

    const statusMobHtml = renderStatusCardHtml({
      template: item.input.template, url: item.input.url, deviceLabel: 'Mobile (Moto G PSI)',
      crux: item.crux.PHONE, labRun: mobRun, dateStr,
      links: { cruxvis: item.links.cruxvis.PHONE, cwvio: item.links.cwvio.PHONE },
    });
    const statusMobPng = path.join(cardsDir, `${tSlug}_status_mobile_${dateStr}.png`);
    await snapHtml(statusMobHtml, statusMobPng);
    cardFiles[item.input.url].statusMobile = statusMobPng;
    allBlocks.push(statusMobHtml);

    const statusDeskHtml = renderStatusCardHtml({
      template: item.input.template, url: item.input.url, deviceLabel: 'Desktop',
      crux: item.crux.DESKTOP, labRun: deskRun, dateStr,
      links: { cruxvis: item.links.cruxvis.DESKTOP, cwvio: item.links.cwvio.DESKTOP },
    });
    const statusDeskPng = path.join(cardsDir, `${tSlug}_status_desktop_${dateStr}.png`);
    await snapHtml(statusDeskHtml, statusDeskPng);
    cardFiles[item.input.url].statusDesktop = statusDeskPng;
    allBlocks.push(statusDeskHtml);

    const histMobHtml = renderHistoryCardHtml({ template: item.input.template, url: item.input.url, deviceLabel: 'Mobile (PHONE)', history: item.history.PHONE });
    const histMobPng = path.join(cardsDir, `${tSlug}_historico_mobile_${dateStr}.png`);
    await snapHtml(histMobHtml, histMobPng);
    cardFiles[item.input.url].historyMobile = histMobPng;
    allBlocks.push(histMobHtml);

    const histDeskHtml = renderHistoryCardHtml({ template: item.input.template, url: item.input.url, deviceLabel: 'Desktop', history: item.history.DESKTOP });
    const histDeskPng = path.join(cardsDir, `${tSlug}_historico_desktop_${dateStr}.png`);
    await snapHtml(histDeskHtml, histDeskPng);
    cardFiles[item.input.url].historyDesktop = histDeskPng;
    allBlocks.push(histDeskHtml);
  }

  await ctx.close();

  const dashboardPath = path.join(outDir, `Dashboard_Cards_CWV_${slug(result.config.projeto)}_${dateStr}.html`);
  const fullHtml = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Dashboard CWV — ${esc(result.config.projeto)} (${dateStr})</title><style>${CSS} h1{margin:0 0 16px;font-size:22px}</style></head><body><h1>Auditoria Core Web Vitals — ${esc(result.config.projeto)} (${dateStr})</h1>${allBlocks.join('\n')}</body></html>`;
  fs.writeFileSync(dashboardPath, fullHtml, 'utf8');

  return { dashboardPath, cardFiles };
}
