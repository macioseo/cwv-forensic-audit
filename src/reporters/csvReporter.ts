import fs from 'node:fs';
import path from 'node:path';
import type { AuditResult } from '../core/types.ts';
import { REPORT_THRESHOLD_MS, rate } from '../core/profiles.ts';
import { identifyThirdParty } from '../stack/detector.ts';

function csvEscape(v: any, sep = ';'): string {
  if (v === undefined || v === null) return '';
  const s = String(v).replace(/\r?\n/g, ' ');
  if (s.includes(sep) || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function writeCsvBom(filePath: string, headers: string[], rows: any[][], sep = ';') {
  const lines = [headers.map((h) => csvEscape(h, sep)).join(sep)];
  for (const r of rows) lines.push(r.map((c) => csvEscape(c, sep)).join(sep));
  fs.writeFileSync(filePath, '\uFEFF' + lines.join('\r\n'), 'utf8');
}

export function generateCsvReports(opts: {
  result: AuditResult;
  sheetsDir: string;
  outRoot: string;
  dateStr: string;
  sep?: string;
}): Record<string, string> {
  const { result, sheetsDir, outRoot, dateStr, sep = ';' } = opts;
  const files: Record<string, string> = {};

  // 01 — Resumo Executivo
  const f1 = path.join(sheetsDir, `01_Resumo_Executivo_CWV_${dateStr}.csv`);
  const r1: any[][] = [];
  for (const item of result.perUrl) {
    for (const run of item.runs) {
      const ff = run.profile.device === 'mobile' ? 'PHONE' : 'DESKTOP';
      const crux = item.crux[ff];
      r1.push([
        dateStr,
        run.startedAt,
        item.input.template,
        item.input.url,
        run.profile.device,
        run.profile.id,
        run.profile.cpuNominal,
        run.cpuRate,
        run.valid ? 'VALIDA' : (run.blocked ? 'BLOQUEADA' : 'INVALIDA'),
        crux.available ? crux.scope : 'sem_crux',
        crux.metrics.LCP?.p75 ?? '',
        crux.metrics.INP?.p75 ?? '',
        crux.metrics.CLS?.p75 ?? '',
        run.lab.lcp ?? '',
        run.lab.inp ?? '',
        run.lab.cls ?? '',
        run.lab.fcp ?? '',
        run.lab.ttfb ?? '',
        rate('LCP', run.lab.lcp),
        rate('INP', run.lab.inp),
        rate('CLS', run.lab.cls),
        item.stack.map((s) => s.name).join(' | '),
      ]);
    }
  }
  writeCsvBom(f1, [
    'data_auditoria', 'timestamp_inicio', 'template', 'url', 'dispositivo', 'perfil_id', 'cpu_nominal', 'cpu_taxa_calibrada',
    'status_coleta', 'escopo_crux', 'crux_lcp_p75_ms', 'crux_inp_p75_ms', 'crux_cls_p75',
    'lab_lcp_ms', 'lab_inp_ms', 'lab_cls', 'lab_fcp_ms', 'lab_ttfb_ms', 'rating_lab_lcp', 'rating_lab_inp', 'rating_lab_cls', 'stack_detectada',
  ], r1, sep);
  files.resumo = f1;

  // 02 — Histórico CrUX Semanal (até 40 semanas)
  const f2 = path.join(sheetsDir, `02_Historico_CrUX_Semanal_${dateStr}.csv`);
  const r2: any[][] = [];
  for (const item of result.perUrl) {
    for (const ff of ['PHONE', 'DESKTOP'] as const) {
      const hist = item.history[ff];
      if (!hist.available) continue;
      hist.periods.forEach((p, idx) => {
        r2.push([
          item.input.template,
          item.input.url,
          ff,
          hist.scope,
          p.first,
          p.last,
          hist.series.LCP?.p75s[idx] ?? '',
          hist.series.INP?.p75s[idx] ?? '',
          hist.series.CLS?.p75s[idx] ?? '',
          hist.series.FCP?.p75s[idx] ?? '',
          hist.series.TTFB?.p75s[idx] ?? '',
          hist.series.LCP?.good[idx] ?? '',
          hist.series.INP?.good[idx] ?? '',
          hist.series.CLS?.good[idx] ?? '',
        ]);
      });
    }
  }
  writeCsvBom(f2, [
    'template', 'url', 'dispositivo', 'escopo_crux', 'periodo_inicio', 'periodo_fim',
    'lcp_p75_ms', 'inp_p75_ms', 'cls_p75', 'fcp_p75_ms', 'ttfb_p75_ms',
    'lcp_bom_pct', 'inp_bom_pct', 'cls_bom_pct',
  ], r2, sep);
  files.historicoCrux = f2;

  // 03 — Forense INP (Interações e Processos >= 100ms + todos os passos executados)
  const f3 = path.join(sheetsDir, `03_Forense_INP_Interacoes_e_Processos_${dateStr}.csv`);
  const r3: any[][] = [];
  for (const item of result.perUrl) {
    for (const run of item.runs) {
      for (const step of run.steps) {
        if (!step.interactions.length) {
          r3.push([
            dateStr, item.input.template, item.input.url, run.profile.device, run.profile.id,
            step.scenario, step.step, step.status,
            step.element?.tag ?? '', step.element?.selector ?? step.selector ?? '',
            step.element?.rect?.x ?? '', step.element?.rect?.y ?? '', step.element?.topPx ?? '', step.element?.region ?? '',
            '', '', '', '', '', '', '', '', step.triggeredNavigation ? 'SIM' : 'NAO', step.navigationTarget ?? '', 'SEM_INTERACAO_REGISTRADA',
          ]);
          continue;
        }
        for (const inter of step.interactions) {
          const topScript = inter.loafs.flatMap((l) => l.scripts).sort((a, b) => b.duration - a.duration)[0];
          const el = inter.element || step.element;
          const status = inter.duration >= 500 ? 'P0_POOR_>=500ms'
            : inter.duration >= 200 ? 'P1_NI_200_499ms'
            : inter.duration >= REPORT_THRESHOLD_MS ? 'P3_PREVENTIVO_>=100ms'
            : 'PASS_<100ms';
          r3.push([
            dateStr, item.input.template, item.input.url, run.profile.device, run.profile.id,
            step.scenario, step.step, step.status,
            el?.tag ?? '', el?.selector ?? '',
            el?.rect?.x ?? '', el?.rect?.y ?? '', el?.topPx ?? '', el?.region ?? '',
            inter.eventTypes.join('+'), Math.round(inter.duration), Math.round(inter.inputDelay),
            Math.round(inter.processingDuration), Math.round(inter.presentationDelay),
            topScript?.sourceURL ?? '', topScript?.invokerType ?? '',
            topScript ? (identifyThirdParty(topScript.sourceURL) || 'First-party') : '',
            step.triggeredNavigation ? 'SIM' : 'NAO', step.navigationTarget ?? '', status,
          ]);
        }
      }
    }
  }
  writeCsvBom(f3, [
    'data_auditoria', 'template', 'url', 'dispositivo', 'perfil_id',
    'cenario', 'acao', 'status_execucao',
    'elemento_html', 'seletor_css', 'pos_x_px', 'pos_y_px', 'altura_topo_px', 'regiao_pagina',
    'eventos_disparados', 'duracao_total_ms', 'input_delay_ms', 'processing_ms', 'presentation_delay_ms',
    'script_ofensor', 'invoker_type', 'entidade_terceiro', 'disparou_navegacao', 'url_destino', 'classificacao_inp',
  ], r3, sep);
  files.forenseInp = f3;

  // 04 — Detalhamento CLS Layout Shifts
  const f4 = path.join(sheetsDir, `04_Detalhamento_CLS_Layout_Shifts_${dateStr}.csv`);
  const r4: any[][] = [];
  for (const item of result.perUrl) {
    for (const run of item.runs) {
      for (const ls of run.layoutShifts) {
        const src = ls.sources[0];
        r4.push([
          dateStr, item.input.template, item.input.url, run.profile.device, run.profile.id,
          ls.phase, ls.startTime, ls.value, ls.hadRecentInput ? 'SIM_POS_INPUT' : 'NAO_OFICIAL',
          src?.element?.tag ?? '', src?.element?.selector ?? '', src?.element?.topPx ?? '', src?.deltaY ?? '',
        ]);
      }
    }
  }
  writeCsvBom(f4, [
    'data_auditoria', 'template', 'url', 'dispositivo', 'perfil_id',
    'fase', 'start_time_ms', 'cls_valor', 'had_recent_input', 'elemento_html', 'seletor_css', 'altura_topo_px', 'deslocamento_y_px',
  ], r4, sep);
  files.cls = f4;

  // 05 — Diagnóstico LCP, Recursos Render-Blocking, TAO e Stack
  const f5 = path.join(sheetsDir, `05_Diagnostico_LCP_Recursos_e_Stack_${dateStr}.csv`);
  const r5: any[][] = [];
  for (const item of result.perUrl) {
    for (const run of item.runs) {
      const rb = (run.audits?.renderBlocking || []).map((x: any) => `${x.url} (${x.durationMs}ms${x.taoRestricted ? ' TAO-restrito' : ''})`).join(' | ');
      const tbtScripts = (run.loadLoafs || [])
        .flatMap((l: any) => l.scripts || [])
        .filter((s: any) => (s.duration || 0) > 50)
        .sort((a: any, b: any) => (b.duration || 0) - (a.duration || 0))
        .slice(0, 8)
        .map((s: any) => `${s.sourceURL || s.invoker} (${Math.round(s.duration)}ms)`)
        .join(' | ');
      r5.push([
        dateStr, item.input.template, item.input.url, run.profile.device, run.profile.id,
        run.lab.lcp ?? '', run.lab.lcpElement?.tag ?? '', run.lab.lcpElement?.selector ?? '', run.lab.lcpUrl ?? '',
        run.lab.lcpSubparts?.ttfb ?? '', run.lab.lcpSubparts?.loadDelay ?? '', run.lab.lcpSubparts?.loadDuration ?? '', run.lab.lcpSubparts?.renderDelay ?? '',
        run.lab.tbtApprox ?? 0, tbtScripts,
        run.audits?.renderBlocking?.length ?? 0, run.audits?.taoRestrictedCount ?? 0,
        run.audits?.fontsLoaded ?? 0, run.audits?.fontsUnloaded ?? 0,
        item.stack.map((s) => `${s.name}(${s.confidence}%)`).join(' | '), rb,
      ]);
    }
  }
  writeCsvBom(f5, [
    'data_auditoria', 'template', 'url', 'dispositivo', 'perfil_id',
    'lcp_ms', 'lcp_elemento', 'lcp_seletor', 'lcp_recurso_url',
    'lcp_ttfb_ms', 'lcp_load_delay_ms', 'lcp_load_duration_ms', 'lcp_render_delay_ms',
    'tbt_total_ms', 'scripts_tbt_acima_50ms',
    'qtd_render_blocking', 'qtd_recursos_tao_restrito', 'fontes_carregadas', 'fontes_nao_carregadas', 'stack', 'detalhes_render_blocking',
  ], r5, sep);
  files.lcp = f5;

  // 06 — Tickets Jira (Importação)
  const f6 = path.join(sheetsDir, `06_Tickets_Jira_Importacao_${dateStr}.csv`);
  const r6 = result.findings.map((f) => [
    f.jiraKey || f.id,
    f.title,
    f.severity,
    f.metric,
    f.owner,
    f.storyPoints,
    f.templates.join(', '),
    `${f.problem}\n\nCausa: ${f.cause}\n\nPassos:\n- ${f.steps.join('\n- ')}\n\nCritérios de Aceite:\n- ${f.acceptance.join('\n- ')}`,
  ]);
  writeCsvBom(f6, ['Issue Key', 'Summary', 'Priority', 'Metric', 'Component/Owner', 'Story Points', 'Templates', 'Description'], r6, sep);
  files.jira = f6;

  // 07 — Evolução Histórica Cumulativa entre Auditorias (tidy/long)
  const f7 = path.join(sheetsDir, '07_Evolucao_Historica_Auditorias.csv');
  const masterCsv = path.join(outRoot, 'Evolucao_Historica_Auditorias.csv');
  const evoRows: any[][] = [];
  for (const item of result.perUrl) {
    for (const run of item.runs) {
      if (!run.valid) continue;
      for (const [metric, val] of [['LCP', run.lab.lcp], ['INP', run.lab.inp], ['CLS', run.lab.cls], ['TTFB', run.lab.ttfb], ['FCP', run.lab.fcp]] as const) {
        if (val === undefined) continue;
        evoRows.push([dateStr, result.config.projeto, item.input.template, item.input.url, run.profile.device, run.profile.id, metric, 'lab', val, rate(metric, val)]);
      }
      const ff = run.profile.device === 'mobile' ? 'PHONE' : 'DESKTOP';
      const crux = item.crux[ff];
      if (crux.available && run.profile.role !== 'stress') {
        for (const metric of ['LCP', 'INP', 'CLS', 'TTFB', 'FCP'] as const) {
          const p75 = crux.metrics[metric]?.p75;
          if (p75 === undefined) continue;
          evoRows.push([crux.collectionPeriod?.last || dateStr, result.config.projeto, item.input.template, item.input.url, run.profile.device, `crux_${crux.scope}`, metric, 'campo_crux', p75, rate(metric, p75)]);
        }
      }
    }
  }
  const evoHeaders = ['data_referencia', 'projeto', 'template', 'url', 'dispositivo', 'perfil', 'metrica', 'fonte', 'valor', 'status'];
  let merged = evoRows;
  if (fs.existsSync(masterCsv)) {
    const prev = fs.readFileSync(masterCsv, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).slice(1).filter(Boolean).map((l) => l.split(sep));
    const keys = new Set(evoRows.map((r) => `${r[0]}|${r[3]}|${r[5]}|${r[6]}|${r[7]}`));
    merged = [...prev.filter((r) => !keys.has(`${r[0]}|${r[3]}|${r[5]}|${r[6]}|${r[7]}`)), ...evoRows];
  }
  writeCsvBom(f7, evoHeaders, merged, sep);
  writeCsvBom(masterCsv, evoHeaders, merged, sep);
  files.evolucao = f7;

  // Dicionário de Dados
  const dictPath = path.join(path.dirname(sheetsDir), 'LEIA-ME_Dicionario_de_Dados.md');
  fs.writeFileSync(dictPath, `# Dicionário de Dados das Planilhas CSV\n\nTodas as planilhas usam **UTF-8 com BOM** e separador \`${sep}\` (compatível com Excel PT-BR, Power BI e Looker Studio).\n\n1. **01_Resumo_Executivo_CWV_${dateStr}.csv**: visão consolidada Campo (CrUX p75) × Lab por URL, Template, Dispositivo e Perfil.\n2. **02_Historico_CrUX_Semanal_${dateStr}.csv**: série semanal do CrUX History API (até 40 semanas) com p75 e % Bom.\n3. **03_Forense_INP_Interacoes_e_Processos_${dateStr}.csv**: cada interação testada, elemento HTML, seletor, posição X/Y, altura em px do topo, eventos, breakdown e script ofensor (classifica tudo >= 100 ms).\n4. **04_Detalhamento_CLS_Layout_Shifts_${dateStr}.csv**: todos os layout shifts individuais por fase (load, scroll, interaction), elemento e deslocamento em px.\n5. **05_Diagnostico_LCP_Recursos_e_Stack_${dateStr}.csv**: subpartes do LCP, recursos render-blocking, sinalização TAO/CORS e stack detectada.\n6. **06_Tickets_Jira_Importacao_${dateStr}.csv**: importação direta no Jira.\n7. **07_Evolucao_Historica_Auditorias.csv**: formato *tidy/long* cumulativo e datado para gráficos de evolução Antes × Depois.\n`, 'utf8');

  return files;
}
