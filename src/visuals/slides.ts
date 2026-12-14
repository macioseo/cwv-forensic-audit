import fs from 'node:fs';
import path from 'node:path';
import type { Browser } from 'playwright-core';
import type { AuditResult, Finding } from '../core/types.ts';
import { rate } from '../core/profiles.ts';
import { fmtCls, fmtMs } from '../core/util.ts';

function esc(s: string): string {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const SLIDE_CSS = `
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: transparent; font-family: 'Proxima Nova', 'Segoe UI', Arial, sans-serif; color: #1F2937; }
  .canvas { width: 1600px; height: 740px; padding: 16px 20px; display: flex; flex-direction: column; gap: 18px; background: transparent; }
  .kpi-row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; }
  .kpi { background: #FFFFFF; border: 1px solid #E5E7EB; border-top: 4px solid #F16333; border-radius: 12px; padding: 16px 20px; box-shadow: 0 2px 8px rgba(15,23,42,0.06); }
  .kpi-label { font-size: 14px; font-weight: 600; color: #6B7280; text-transform: uppercase; letter-spacing: 0.5px; }
  .kpi-val { font-size: 34px; font-weight: 800; color: #111827; margin-top: 6px; }
  .kpi-sub { font-size: 14px; color: #4B5563; margin-top: 4px; }
  .panel { background: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 12px; padding: 20px 24px; box-shadow: 0 2px 8px rgba(15,23,42,0.06); flex: 1; }
  .p-title { font-size: 20px; font-weight: 700; color: #F16333; margin: 0 0 14px; }
  table { width: 100%; border-collapse: collapse; font-size: 16px; }
  th { background: #1E3A8A; color: #FFFFFF; text-align: left; padding: 12px 14px; font-weight: 700; }
  th:first-child { border-radius: 8px 0 0 0; }
  th:last-child { border-radius: 0 8px 0 0; }
  td { padding: 12px 14px; border-bottom: 1px solid #F1F5F9; vertical-align: middle; }
  tr:nth-child(even) td { background: #F8FAFC; }
  .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; }
  .good { background: #DCFCE7; color: #166534; }
  .ni { background: #FEF3C7; color: #92400E; }
  .poor { background: #FEE2E2; color: #991B1B; }
  .na { background: #F3F4F6; color: #4B5563; }
  .p0 { background: #FEE2E2; color: #991B1B; }
  .p1 { background: #FFEDD5; color: #9A3412; }
  .p2 { background: #FEF3C7; color: #92400E; }
  .p3 { background: #DBEAFE; color: #1E40AF; }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; flex: 1; }
  .grid3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 18px; flex: 1; }
  .quad { background: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 12px; padding: 18px 20px; box-shadow: 0 2px 8px rgba(15,23,42,0.06); display: flex; flex-direction: column; gap: 10px; }
  .quad h3 { margin: 0; font-size: 18px; font-weight: 700; display: flex; justify-content: space-between; align-items: center; }
  .item { padding: 10px 12px; border-radius: 8px; background: #F8FAFC; border-left: 4px solid #F16333; font-size: 15px; line-height: 1.35; }
  .item strong { color: #111827; display: block; margin-bottom: 2px; }
  .item span { color: #4B5563; font-size: 13px; }
`;

function badgeHtml(status: string, text: string) {
  const cls = status === 'good' ? 'good' : status === 'needs-improvement' ? 'ni' : status === 'poor' ? 'poor' : 'na';
  return `<span class="badge ${cls}">${esc(text)}</span>`;
}

function slide1Html(result: AuditResult): string {
  const totalUrls = result.perUrl.length;
  const p0 = result.findings.filter((f) => f.severity === 'P0').length;
  const p1 = result.findings.filter((f) => f.severity === 'P1').length;
  const p2 = result.findings.filter((f) => f.severity === 'P2').length;
  const p3 = result.findings.filter((f) => f.severity === 'P3').length;

  const passedMob = result.perUrl.filter((u) => {
    const c = u.crux.PHONE;
    if (!c.available) return false;
    return ['LCP', 'INP', 'CLS'].every((m) => rate(m as any, c.metrics[m]?.p75) === 'good');
  }).length;

  const rows = result.perUrl.slice(0, 8).map((u) => {
    const c = u.crux.PHONE;
    const m4 = u.runs.find((r) => r.profile.id === 'mobile-motog-4x');
    const dp = u.runs.find((r) => r.profile.id === 'desktop-psi');
    const mobPass = c.available && ['LCP', 'INP', 'CLS'].every((m) => rate(m as any, c.metrics[m]?.p75) === 'good');
    const labPass = m4?.valid && ['LCP', 'INP', 'CLS'].every((m) => rate(m as any, m === 'LCP' ? m4.lab.lcp : m === 'INP' ? m4.lab.inp : m4.lab.cls) === 'good');

    const cruxCell = c.available
      ? `${fmtMs(c.metrics.LCP?.p75)} · ${fmtMs(c.metrics.INP?.p75)} · ${fmtCls(c.metrics.CLS?.p75)}`
      : 'Sem dados CrUX';
    const mobLabCell = m4?.valid ? `${fmtMs(m4.lab.lcp)} · ${fmtMs(m4.lab.inp)} · ${fmtCls(m4.lab.cls)}` : '—';
    const deskCell = dp?.valid ? `${fmtMs(dp.lab.lcp)} · ${fmtMs(dp.lab.inp)} · ${fmtCls(dp.lab.cls)}` : '—';

    return `<tr>
      <td><strong>${esc(u.input.template)}</strong><br><span style="font-size:12px;color:#6B7280">${esc(u.stack.slice(0, 3).map((s) => s.name).join(' · '))}</span></td>
      <td>${esc(cruxCell)}</td>
      <td>${c.available ? badgeHtml(mobPass ? 'good' : 'poor', mobPass ? 'APROVADO' : 'REPROVADO') : badgeHtml('n/a', 'SEM CRUX')}</td>
      <td>${esc(mobLabCell)}</td>
      <td>${esc(deskCell)}</td>
      <td>${m4?.valid ? badgeHtml(labPass ? 'good' : 'ni', labPass ? 'BOM' : 'ATENÇÃO') : badgeHtml('n/a', '—')}</td>
    </tr>`;
  }).join('');

  return `<div class="canvas">
    <div class="kpi-row">
      <div class="kpi"><div class="kpi-label">Templates Auditados</div><div class="kpi-val">${totalUrls}</div><div class="kpi-sub">Mobile Moto G PSI + Desktop</div></div>
      <div class="kpi"><div class="kpi-label">Aprovados CWV (Campo)</div><div class="kpi-val">${passedMob} / ${totalUrls}</div><div class="kpi-sub">Critério oficial p75 (LCP, INP, CLS)</div></div>
      <div class="kpi"><div class="kpi-label">Achados Críticos (P0 / P1)</div><div class="kpi-val" style="color:#C5221F">${p0 + p1}</div><div class="kpi-sub">${p0} P0 Críticos · ${p1} P1 Altos</div></div>
      <div class="kpi"><div class="kpi-label">Preventivos & Médios</div><div class="kpi-val" style="color:#1E3A8A">${p2 + p3}</div><div class="kpi-sub">${p2} P2 Médios · ${p3} P3 (≥ 100 ms)</div></div>
    </div>
    <div class="panel">
      <div class="p-title">Semáforo Executivo por Template (LCP · INP · CLS)</div>
      <table>
        <thead><tr><th>Template / Stack</th><th>Campo CrUX Mobile (p75)</th><th>Status Campo</th><th>Lab Mobile Moto G (4x)</th><th>Lab Desktop (PSI)</th><th>Status Lab</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  </div>`;
}

function slide2Html(result: AuditResult): string {
  const top5 = result.findings.slice(0, 5);
  const rows = top5.map((f) => {
    const sevCls = f.severity.toLowerCase();
    const shortRisk = f.businessRisk.split('. ')[0] + '.';
    return `<tr>
      <td><span class="badge ${sevCls}">${esc(f.severity)}</span></td>
      <td><strong>${esc(f.title)}</strong><br><span style="font-size:13px;color:#6B7280">Templates: ${esc(f.templates.join(', '))}</span></td>
      <td>${esc(f.metric)}</td>
      <td>${esc(f.owner)}</td>
      <td style="font-size:14px">${esc(shortRisk)}</td>
    </tr>`;
  }).join('');

  return `<div class="canvas">
    <div class="panel">
      <div class="p-title">Top 5 Gargalos Prioritários e Risco para o Negócio</div>
      <table>
        <thead><tr><th>Prio</th><th>Gargalo Identificado</th><th>Métrica</th><th>Responsável</th><th>Impacto Executivo / Negócio</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="5">Nenhum achado crítico detectado.</td></tr>'}</tbody>
      </table>
    </div>
  </div>`;
}

function slide3Html(result: AuditResult): string {
  const quickWins = result.findings.filter((f) => f.effort === 1 && (f.severity === 'P0' || f.severity === 'P1' || f.severity === 'P2')).slice(0, 4);
  const structural = result.findings.filter((f) => f.effort >= 2 && (f.severity === 'P0' || f.severity === 'P1')).slice(0, 4);
  const incremental = result.findings.filter((f) => f.severity === 'P2' && f.effort >= 2).slice(0, 4);
  const preventive = result.findings.filter((f) => f.severity === 'P3').slice(0, 4);

  const renderList = (list: Finding[], emptyTxt: string) =>
    list.length
      ? list.map((f) => `<div class="item"><strong>[${esc(f.id)}] ${esc(f.title.slice(0, 72))}</strong><span>${esc(f.owner)} · Templates: ${esc(f.templates.join(', '))}</span></div>`).join('')
      : `<div class="item"><span>${esc(emptyTxt)}</span></div>`;

  return `<div class="canvas">
    <div class="grid2">
      <div class="quad"><h3 style="color:#0F9D58">Quick Wins (Alto Impacto · Baixo Esforço) <span class="badge good">${quickWins.length}</span></h3>${renderList(quickWins, 'Sem itens nesta faixa.')}</div>
      <div class="quad"><h3 style="color:#C5221F">Projetos Estruturais (Alto Impacto · Médio/Alto Esforço) <span class="badge poor">${structural.length}</span></h3>${renderList(structural, 'Sem itens nesta faixa.')}</div>
      <div class="quad"><h3 style="color:#E37400">Otimizações Complementares (Médio Impacto) <span class="badge ni">${incremental.length}</span></h3>${renderList(incremental, 'Sem itens nesta faixa.')}</div>
      <div class="quad"><h3 style="color:#1E3A8A">Prevenção Contínua (Processos ≥ 100 ms · P3) <span class="badge p3">${preventive.length}</span></h3>${renderList(preventive, 'Sem alertas preventivos.')}</div>
    </div>
  </div>`;
}

function slide4Html(result: AuditResult): string {
  const d30 = result.findings.filter((f) => f.effort === 1 || f.severity === 'P0').slice(0, 4);
  const d60 = result.findings.filter((f) => f.effort >= 2 && f.severity === 'P1').slice(0, 4);
  const d90 = result.findings.filter((f) => f.severity === 'P2' || f.severity === 'P3').slice(0, 4);

  const owners = new Map<string, number>();
  for (const f of result.findings) owners.set(f.owner, (owners.get(f.owner) || 0) + 1);
  const ownerBadges = [...owners.entries()].map(([k, v]) => `<span class="badge na">${esc(k)}: ${v} ticket(s)</span>`).join(' ');

  const renderCol = (list: Finding[], fallback: string) =>
    list.length
      ? list.map((f) => `<div class="item"><strong>[${esc(f.id)}] ${esc(f.metric)} · ${esc(f.severity)}</strong><span>${esc(f.title.slice(0, 75))} (${esc(f.owner)})</span></div>`).join('')
      : `<div class="item"><span>${esc(fallback)}</span></div>`;

  return `<div class="canvas">
    <div class="grid3">
      <div class="quad"><h3 style="color:#C5221F">0 – 30 Dias · Estabilização Crítica</h3>${renderCol(d30, 'Monitorar metas p75.')}</div>
      <div class="quad"><h3 style="color:#E37400">31 – 60 Dias · Engenharia & Fluxos</h3>${renderCol(d60, 'Refatoração de chunks e cache.')}</div>
      <div class="quad"><h3 style="color:#1E3A8A">61 – 90 Dias · Governança (≥ 100 ms)</h3>${renderCol(d90, 'Implantar budgets no CI e acompanhar CSV histórico.')}</div>
    </div>
    <div class="panel" style="flex:0;padding:14px 20px;display:flex;justify-content:space-between;align-items:center">
      <strong style="color:#F16333;font-size:16px">Distribuição por Equipe Responsável:</strong>
      <div>${ownerBadges || 'Sem pendências'}</div>
    </div>
  </div>`;
}

export async function generateCLevelSlides(opts: {
  browser: Browser;
  result: AuditResult;
  slidesDir: string;
  dateStr: string;
}): Promise<string[]> {
  const { browser, result, slidesDir, dateStr } = opts;
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 740 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();

  const specs = [
    { file: `01_Slide_Semaforo_CWV_${dateStr}.png`, body: slide1Html(result) },
    { file: `02_Slide_Top_Gargalos_Negocio_${dateStr}.png`, body: slide2Html(result) },
    { file: `03_Slide_Matriz_Impacto_Esforco_${dateStr}.png`, body: slide3Html(result) },
    { file: `04_Slide_Roadmap_30_60_90_${dateStr}.png`, body: slide4Html(result) },
  ];

  const outPaths: string[] = [];
  for (const s of specs) {
    const out = path.join(slidesDir, s.file);
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${SLIDE_CSS}</style></head><body>${s.body}</body></html>`);
    await page.screenshot({ path: out, omitBackground: true });
    outPaths.push(out);
  }

  await ctx.close();
  return outPaths;
}
