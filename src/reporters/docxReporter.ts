import fs from 'node:fs';
import path from 'node:path';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  LineRuleType,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import type { AuditResult, Finding } from '../core/types.ts';
import { fmtCls, fmtMs, slug } from '../core/util.ts';

const FONT = 'Proxima Nova';
const BRAND_ORANGE = 'F16333';
const NAVY = '1E3A8A';
const TEXT_DARK = '1F2937';
const TEXT_MUTED = '6B7280';

const PT_STOPWORDS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'em', 'para', 'por', 'com', 'sem', 'na', 'no', 'nas', 'nos', 'a', 'o', 'as', 'os', 'ou']);

function toTitleCase(text: string): string {
  return text
    .split(/\s+/)
    .map((w, idx) => {
      if (!w) return w;
      if (idx > 0 && PT_STOPWORDS.has(w.toLowerCase())) return w.toLowerCase();
      if (/^[A-Z0-9\-/]+$/.test(w) && w.length <= 5) return w;
      return w.charAt(0).toUpperCase() + w.slice(1);
    })
    .join(' ');
}

function p(text: string, opts: { bold?: boolean; size?: number; color?: string; spaceBefore?: number; spaceAfter?: number; line?: number } = {}) {
  return new Paragraph({
    spacing: {
      before: opts.spaceBefore ?? 0,
      after: opts.spaceAfter ?? 120,
      line: opts.line ?? 288,
      lineRule: LineRuleType.AUTO,
    },
    children: [new TextRun({ text, bold: opts.bold, size: opts.size ?? 21, color: opts.color ?? TEXT_DARK, font: FONT })],
  });
}

function labeledParagraph(label: string, body: string, opts: { spaceAfter?: number } = {}) {
  return new Paragraph({
    spacing: { after: opts.spaceAfter ?? 100, line: 288, lineRule: LineRuleType.AUTO },
    children: [
      new TextRun({ text: `${label} `, bold: true, size: 21, color: NAVY, font: FONT }),
      new TextRun({ text: body, size: 21, color: TEXT_DARK, font: FONT }),
    ],
  });
}

function h1(text: string) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_1,
    keepNext: true,
    spacing: { before: 480, after: 240 },
    children: [new TextRun({ text: text.toUpperCase(), bold: true, allCaps: true, size: 32, color: BRAND_ORANGE, font: FONT })],
  });
}

function h2(text: string) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_2,
    keepNext: true,
    spacing: { before: 360, after: 160 },
    children: [new TextRun({ text: toTitleCase(text), bold: true, size: 26, color: BRAND_ORANGE, font: FONT })],
  });
}

function h3(text: string) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_3,
    keepNext: true,
    spacing: { before: 280, after: 120 },
    children: [new TextRun({ text, bold: true, size: 24, color: BRAND_ORANGE, font: FONT })],
  });
}

function bullets(items: string[]) {
  return items.map((t) => new Paragraph({
    bullet: { level: 0 },
    spacing: { after: 70, line: 276, lineRule: LineRuleType.AUTO },
    children: [new TextRun({ text: t, size: 21, color: TEXT_DARK, font: FONT })],
  }));
}

function makeTable(headers: string[], rows: string[][], colWeights?: number[]): Table {
  const border = { style: BorderStyle.SINGLE, size: 4, color: 'E5E7EB' };
  const borders = { top: border, bottom: border, left: border, right: border };
  const cellMargins = { top: 80, bottom: 80, left: 100, right: 100 };
  const totalWeight = colWeights ? colWeights.reduce((a, b) => a + b, 0) : headers.length;
  const totalTwips = 9860; // A4 (11906) - margens (2 * 1020)
  const colTwips = headers.map((_, idx) => Math.round(((colWeights?.[idx] ?? 1) / totalWeight) * totalTwips));

  return new Table({
    width: { size: totalTwips, type: WidthType.DXA },
    columnWidths: colTwips,
    rows: [
      new TableRow({
        tableHeader: true,
        cantSplit: true,
        children: headers.map((hd, idx) => new TableCell({
          width: { size: colTwips[idx], type: WidthType.DXA },
          borders,
          margins: cellMargins,
          shading: { fill: NAVY, type: ShadingType.CLEAR, color: 'auto' },
          children: [new Paragraph({
            spacing: { before: 0, after: 0, line: 240, lineRule: LineRuleType.AUTO },
            children: [new TextRun({ text: hd, bold: true, color: 'FFFFFF', size: 20, font: FONT })],
          })],
        })),
      }),
      ...rows.map((r, rIdx) => new TableRow({
        cantSplit: true,
        children: r.map((c, idx) => new TableCell({
          width: { size: colTwips[idx], type: WidthType.DXA },
          borders,
          margins: cellMargins,
          shading: rIdx % 2 === 1 ? { fill: 'F8FAFC', type: ShadingType.CLEAR, color: 'auto' } : undefined,
          children: [new Paragraph({
            spacing: { before: 0, after: 0, line: 240, lineRule: LineRuleType.AUTO },
            children: [new TextRun({ text: String(c ?? ''), size: 20, color: TEXT_DARK, font: FONT })],
          })],
        })),
      })),
    ],
  });
}

function imgParagraph(imgPath?: string, width = 620, height = 230): Paragraph | null {
  if (!imgPath || !fs.existsSync(imgPath)) return null;
  const ext = path.extname(imgPath).toLowerCase();
  const type = ext === '.jpg' || ext === '.jpeg' ? 'jpg' : 'png';
  return new Paragraph({
    spacing: { before: 100, after: 140 },
    children: [new ImageRun({ data: fs.readFileSync(imgPath), transformation: { width, height }, type })],
  });
}

function makeScreenshotsGrid(items: Array<{ title: string; subtitle: string; path: string }>): Table {
  const border = { style: BorderStyle.SINGLE, size: 4, color: 'E5E7EB' };
  const borders = { top: border, bottom: border, left: border, right: border };
  const rows: TableRow[] = [];
  for (let i = 0; i < items.length; i += 2) {
    const pair = [items[i], items[i + 1]];
    rows.push(new TableRow({
      cantSplit: true,
      children: pair.map((it) => {
        if (!it || !fs.existsSync(it.path)) {
          return new TableCell({ width: { size: 50, type: WidthType.PERCENTAGE }, borders, children: [p('')] });
        }
        const ext = path.extname(it.path).toLowerCase();
        const type = ext === '.jpg' || ext === '.jpeg' ? 'jpg' : 'png';
        return new TableCell({
          width: { size: 50, type: WidthType.PERCENTAGE },
          borders,
          margins: { top: 80, bottom: 80, left: 100, right: 100 },
          children: [
            new Paragraph({ spacing: { after: 40 }, children: [new TextRun({ text: it.title, bold: true, size: 19, color: NAVY, font: FONT })] }),
            new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: it.subtitle, size: 17, color: TEXT_MUTED, font: FONT })] }),
            new Paragraph({ spacing: { after: 0 }, children: [new ImageRun({ data: fs.readFileSync(it.path), transformation: { width: 290, height: 183 }, type })] }),
          ],
        });
      }),
    }));
  }
  return new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows });
}

function shortScript(raw?: any): string {
  const s = String(raw || '').trim();
  if (!s || s === '—') return '—';
  try {
    const u = new URL(s);
    const file = u.pathname.split('/').filter(Boolean).pop() || u.pathname;
    return `${u.hostname} / ${file}`.slice(0, 55);
  } catch {
    return s.slice(0, 55);
  }
}

function csvRefForMetric(metric: Finding['metric'], dateStr: string): string {
  if (metric === 'INP') return `planilhas/03_Forense_INP_Interacoes_e_Processos_${dateStr}.csv`;
  if (metric === 'CLS') return `planilhas/04_Detalhamento_CLS_Layout_Shifts_${dateStr}.csv`;
  return `planilhas/05_Diagnostico_LCP_Recursos_e_Stack_${dateStr}.csv`;
}

function findingBlock(f: Finding, dateStr: string): Array<Paragraph | Table> {
  const sevColor = f.severity === 'P0' ? '991B1B' : f.severity === 'P1' ? 'B45309' : '1E40AF';
  const out: Array<Paragraph | Table> = [
    h3(`[${f.id}] ${f.title}`),
    new Paragraph({
      keepNext: true,
      spacing: { after: 120, line: 260, lineRule: LineRuleType.AUTO },
      shading: { fill: 'FFF7ED', type: ShadingType.CLEAR, color: 'auto' },
      children: [new TextRun({
        text: `Prioridade: ${f.severityLabel}   |   Métrica: ${f.metric}   |   Owner: ${f.owner}   |   Templates: ${f.templates.join(', ')}`,
        bold: true,
        size: 20,
        color: sevColor,
        font: FONT,
      })],
    }),
    labeledParagraph('1. Problema:', f.problem),
    labeledParagraph('2. Causa:', f.cause),
    labeledParagraph('3. Agravantes / Atenuantes:', [...f.aggravating, ...f.mitigating].join(' ') || 'Nenhum adicional.'),
  ];

  if (f.identifiers.length) {
    out.push(p('4. Identificadores Estratégicos (síntese para leitura):', { bold: true, color: NAVY, spaceAfter: 60 }));
    const stratRows = f.identifiers.slice(0, 6).map((row) => {
      const ctx = [row.template, row.cenario || row.perfil || row.fase].filter(Boolean).join(' · ');
      const elDesc = [
        row.elemento_html ? `<${row.elemento_html}>` : '',
        row.altura_topo_px !== undefined && row.altura_topo_px !== '—' ? `Topo: ${row.altura_topo_px} px` : '',
        row.regiao && row.regiao !== '—' ? `(${row.regiao})` : '',
      ].filter(Boolean).join(' ') || '—';
      const val = row.duracao_ms ? `${row.duracao_ms} ms`
        : row.blocking_ms ? `${row.blocking_ms} ms`
        : row.lcp_ms ? `${row.lcp_ms} ms`
        : row.ttfb_ms ? `${row.ttfb_ms} ms`
        : row.cls_score !== undefined ? String(row.cls_score)
        : '—';
      const off = shortScript(row.script_ofensor || row.script || row.recurso_url || row.seletor);
      return [ctx || '—', elDesc, val, off];
    });
    out.push(makeTable(
      ['Template / Cenário', 'Elemento e Altura (Topo)', 'Medição', 'Principal Ofensor / Recurso'],
      stratRows,
      [2.3, 2.2, 1.1, 2.8],
    ));
    out.push(p(`Detalhes completos (seletor CSS integral, coordenadas X/Y, eventos e URL completa do script) disponíveis em: ${csvRefForMetric(f.metric, dateStr)}.`, { size: 18, color: TEXT_MUTED, spaceBefore: 60, spaceAfter: 100 }));
  }

  out.push(
    labeledParagraph('5. Impacto:', f.impact),
    labeledParagraph('6. Risco para o Negócio:', f.businessRisk),
    labeledParagraph('7. Prioridade:', `${f.severityLabel} (Esforço estimado: ${f.storyPoints} story points)`),
    labeledParagraph('8. Ticket Jira:', `${f.jiraKey || f.id} (detalhado em Tickets_Jira_CWV_*.md)`),
    p('9. Passo a passo de correção pela tecnologia identificada:', { bold: true, color: NAVY, spaceAfter: 60 }),
    ...bullets(f.steps),
    p('Critérios de Aceite:', { bold: true, color: NAVY, spaceBefore: 60, spaceAfter: 60 }),
    ...bullets(f.acceptance),
  );

  const imgEvidences = f.evidence.filter((e) => /\.(png|jpe?g)$/i.test(e) && fs.existsSync(e));
  if (imgEvidences.length) {
    out.push(p(`Evidência visual na seção "Evidências Visuais dos Elementos Interagidos" / pasta assets/screenshots/: ${imgEvidences.map((e) => path.basename(e)).slice(0, 3).join(', ')}.`, { size: 18, color: TEXT_MUTED, spaceAfter: 100 }));
  }
  return out;
}

export async function generateDocxReport(opts: {
  result: AuditResult;
  cardFiles: Record<string, { statusMobile?: string; statusDesktop?: string; historyMobile?: string; historyDesktop?: string }>;
  outDir: string;
  dateStr: string;
}): Promise<string> {
  const { result, cardFiles, outDir, dateStr } = opts;
  const docxPath = path.join(outDir, `Relatorio_Auditoria_CWV_${slug(result.config.projeto)}_${dateStr}.docx`);
  const children: Array<Paragraph | Table> = [];

  children.push(
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 1800, after: 240 }, children: [new TextRun({ text: 'AUDITORIA FORENSE DE CORE WEB VITALS', bold: true, size: 44, color: BRAND_ORANGE, font: FONT })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 180 }, children: [new TextRun({ text: `Projeto: ${result.config.projeto}   |   Cliente: ${result.config.cliente}`, size: 28, color: TEXT_DARK, font: FONT })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 600 }, children: [new TextRun({ text: `Data da Auditoria: ${dateStr}   |   ID: ${result.runId}`, size: 22, color: TEXT_MUTED, font: FONT })] }),
    new Paragraph({ children: [new PageBreak()] }),
  );

  // ── PARTE A — EXECUTIVA (C-LEVEL) ────────────────────────────────────────────────────────────────
  children.push(
    h1('Parte A — Visão Executiva (C-Level)'),
    p(`Esta auditoria avaliou ${result.perUrl.length} URL(s)/template(s) em Mobile (Motorola Moto G Power — perfil PSI, Slow 4G aplicado e CPU calibrada 4x/6x) e Desktop (perfil PSI + Desktop intermediário Intel Core i5 sob Slow 4G), combinando dados reais de usuários (CrUX API + Histórico de 40 semanas) e coleta forense em laboratório.`),
  );

  const p0 = result.findings.filter((f) => f.severity === 'P0').length;
  const p1 = result.findings.filter((f) => f.severity === 'P1').length;
  const p2 = result.findings.filter((f) => f.severity === 'P2').length;
  const p3 = result.findings.filter((f) => f.severity === 'P3').length;

  children.push(
    h2('Semáforo Consolidado por Template'),
    makeTable(
      ['Template', 'Mobile CrUX (LCP / INP / CLS)', 'Mobile Lab Moto G 4x', 'Desktop Lab PSI', 'Desktop i5 Stress'],
      result.perUrl.map((u) => {
        const m4 = u.runs.find((r) => r.profile.id === 'mobile-motog-4x');
        const dp = u.runs.find((r) => r.profile.id === 'desktop-psi');
        const ds = u.runs.find((r) => r.profile.id === 'desktop-i5-stress');
        const c = u.crux.PHONE;
        const cruxStr = c.available ? `${fmtMs(c.metrics.LCP?.p75)} / ${fmtMs(c.metrics.INP?.p75)} / ${fmtCls(c.metrics.CLS?.p75)} (${c.scope})` : 'Sem CrUX';
        const fmtLab = (r?: typeof m4) => r?.valid ? `${fmtMs(r.lab.lcp)} / ${fmtMs(r.lab.inp)} / ${fmtCls(r.lab.cls)}` : (r?.blocked ? 'BLOQUEADA' : '—');
        return [u.input.template, cruxStr, fmtLab(m4), fmtLab(dp), fmtLab(ds)];
      }),
      [1.1, 1.5, 1.3, 1.1, 1.2],
    ),
    h2('Resumo de Achados e Prioridades'),
    p(`Total de causas-raiz mapeadas: ${result.findings.length} (P0 Críticas: ${p0}  |  P1 Altas: ${p1}  |  P2 Médias: ${p2}  |  P3 Preventivas ≥ 100 ms: ${p3}).`),
    h2('Roadmap Sugerido (30 / 60 / 90 Dias)'),
    ...bullets([
      '0–30 dias (Quick Wins — P0/P1 de baixo esforço): destravar elemento LCP (remover lazy acima da dobra, fetchpriority=high), estabilizar banners LGPD em overlay fixo e revisar tags no GTM.',
      '31–60 dias (Engenharia Front/Back — P1/P2): quebrar long tasks (> 50 ms) em menu, busca, accordions e carrinho; aplicar cache de borda na CDN para reduzir TTFB.',
      '61–90 dias (Governança & P3 Preventivo): eliminar processos >= 100 ms, implantar budgets no CI e acompanhar evolução pelo arquivo 07_Evolucao_Historica_Auditorias.csv.',
    ]),
    h2('Índice de Planilhas CSV na Pasta de Entrega'),
    ...bullets([
      `planilhas/01_Resumo_Executivo_CWV_${dateStr}.csv — Tabela consolidada Campo × Lab.`,
      `planilhas/02_Historico_CrUX_Semanal_${dateStr}.csv — Série histórica CrUX (40 semanas).`,
      `planilhas/03_Forense_INP_Interacoes_e_Processos_${dateStr}.csv — Todas as interações, elemento, altura em px do topo e processos >= 100 ms.`,
      `planilhas/04_Detalhamento_CLS_Layout_Shifts_${dateStr}.csv — Todos os layout shifts sob 4G lento.`,
      `planilhas/05_Diagnostico_LCP_Recursos_e_Stack_${dateStr}.csv — Subpartes do LCP, render-blocking, TAO/CORS e stack.`,
      `planilhas/06_Tickets_Jira_Importacao_${dateStr}.csv — Importação no Jira (complementa Tickets_Jira_CWV_*.md).`,
      'planilhas/07_Evolucao_Historica_Auditorias.csv — Histórico cumulativo datado entre auditorias.',
    ]),
    new Paragraph({ children: [new PageBreak()] }),
  );

  // ── PARTE B — TÉCNICA (TIME DE DESENVOLVIMENTO) ──────────────────────────────────────────────────
  children.push(h1('Parte B — Diagnóstico Técnico por URL / Template'));

  for (const item of result.perUrl) {
    children.push(
      h2(`Template: ${item.input.template} (${item.input.url})`),
      labeledParagraph('Stack detectada:', item.stack.map((s) => `${s.name} [${s.category}, ${s.confidence}%]`).join(' · ') || 'Não identificada'),
      p(`Links de referência externa: cruxvis (Mobile): ${item.links.cruxvis.PHONE}  |  corewebvitals.io (Mobile): ${item.links.cwvio.PHONE}`, { size: 19, color: '2563EB' }),
    );

    const cards = cardFiles[item.input.url] || {};
    for (const png of [cards.statusMobile, cards.historyMobile, cards.statusDesktop, cards.historyDesktop]) {
      const im = imgParagraph(png, 620, 230);
      if (im) children.push(im);
    }

    const m4 = item.runs.find((r) => r.profile.id === 'mobile-motog-4x');
    if (m4?.steps?.length) {
      children.push(
        h3('Matriz de Cobertura de Interações (Mobile Moto G 4x)'),
        makeTable(
          ['Cenário → Ação', 'Status', 'Elemento e Altura (Topo)', 'Pior INP'],
          m4.steps.map((s) => [
            `${s.scenarioLabel} → ${s.step}`,
            s.status === 'executado' ? 'Executado' : s.status === 'nao_encontrado' ? 'Não encontrado' : s.status === 'falhou' ? 'Falhou' : s.status,
            s.element ? `<${s.element.tag}> · ${s.element.topPx ?? '—'} px` : '—',
            s.worstMs ? `${Math.round(s.worstMs)} ms` : '—',
          ]),
          [3.2, 1.4, 2.2, 1.1],
        ),
        p(`Seletores CSS completos, posição (X, Y), eventos e breakdown de INP registrados em: planilhas/03_Forense_INP_Interacoes_e_Processos_${dateStr}.csv.`, { size: 18, color: TEXT_MUTED, spaceBefore: 60, spaceAfter: 100 }),
      );
      const shots = m4.steps
        .filter((s) => s.status === 'executado' && s.screenshot && fs.existsSync(s.screenshot))
        .map((s) => ({
          title: `${s.scenarioLabel} → ${s.step}`,
          subtitle: `INP: ${s.worstMs ? `${Math.round(s.worstMs)} ms` : '—'} | Topo: ${s.element?.topPx ?? '—'} px | <${s.element?.tag || '?'}>`,
          path: s.screenshot!,
        }));
      if (shots.length) {
        children.push(
          h3('Evidências Visuais dos Elementos Interagidos (Mobile Moto G 4x)'),
          makeScreenshotsGrid(shots),
        );
      }
    }
  }

  children.push(h1('Storytelling Técnico Completo — Achados e Correções'));
  if (!result.findings.length) {
    children.push(p('Nenhum achado acima dos limiares (incluindo processos >= 100 ms) foi detectado nas URLs válidas.'));
  } else {
    for (const f of result.findings) children.push(...findingBlock(f, dateStr));
  }

  children.push(
    h1('Anexos — Metodologia, Calibração e Cadeia de Custódia'),
    p(`Chrome: ${result.chromeVersion}  |  web-vitals: ${result.webVitalsVersion}  |  Host benchmarkIndex: ${result.calibration.hostBenchmarkIndex}  |  Host ocioso: ${result.calibration.hostIdle ? 'Sim' : 'Não'}`),
    p('Parâmetros de rede Slow 4G aplicado (Lighthouse devtools): latência 562,5 ms (150 × 3,75), download 1.474,56 kbps (188.744 B/s), upload 675 kbps (86.400 B/s).'),
    p('Nota metodológica sobre SEO e Dados de Negócio: Core Web Vitals é um sinal de Page Experience com peso de desempate; impactos de receita sem planilha de GA4/GSC são omitidos ou explicitamente marcados como qualitativos.'),
  );

  const doc = new Document({
    styles: {
      default: {
        document: {
          run: { font: FONT, size: 21, color: TEXT_DARK },
          paragraph: { spacing: { line: 288, lineRule: LineRuleType.AUTO } },
        },
        heading1: {
          run: { font: FONT, size: 32, bold: true, allCaps: true, color: BRAND_ORANGE },
          paragraph: { spacing: { before: 480, after: 240 }, keepNext: true },
        },
        heading2: {
          run: { font: FONT, size: 26, bold: true, color: BRAND_ORANGE },
          paragraph: { spacing: { before: 360, after: 160 }, keepNext: true },
        },
        heading3: {
          run: { font: FONT, size: 24, bold: true, color: BRAND_ORANGE },
          paragraph: { spacing: { before: 280, after: 120 }, keepNext: true },
        },
      },
    },
    sections: [{
      properties: {
        titlePage: true,
        page: {
          margin: { top: 1134, bottom: 1134, left: 1020, right: 1020 },
        },
      },
      headers: {
        default: new Header({
          children: [new Paragraph({
            alignment: AlignmentType.RIGHT,
            children: [new TextRun({ text: `Auditoria Core Web Vitals · ${result.config.projeto} (${dateStr})`, size: 16, color: TEXT_MUTED, font: FONT })],
          })],
        }),
      },
      footers: {
        default: new Footer({
          children: [new Paragraph({
            alignment: AlignmentType.RIGHT,
            children: [
              new TextRun({ text: 'Página ', size: 16, color: TEXT_MUTED, font: FONT }),
              new TextRun({ children: [PageNumber.CURRENT], size: 16, color: TEXT_MUTED, font: FONT }),
              new TextRun({ text: ' de ', size: 16, color: TEXT_MUTED, font: FONT }),
              new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 16, color: TEXT_MUTED, font: FONT }),
            ],
          })],
        }),
      },
      children,
    }],
  });

  const buf = await Packer.toBuffer(doc);
  try {
    fs.writeFileSync(docxPath, buf);
    return docxPath;
  } catch (e: any) {
    if (e?.code === 'EBUSY' || e?.code === 'EPERM') {
      const altPath = docxPath.replace(/\.docx$/i, `_${Date.now().toString().slice(-4)}.docx`);
      fs.writeFileSync(altPath, buf);
      return altPath;
    }
    throw e;
  }
}
