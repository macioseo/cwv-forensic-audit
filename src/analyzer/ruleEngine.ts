import type { AuditResult, BusinessRow, Finding, ProfileRun, StackDetection } from '../core/types.ts';
import { REPORT_THRESHOLD_MS, THRESHOLDS } from '../core/profiles.ts';
import { fmtCls, fmtMs } from '../core/util.ts';
import { identifyThirdParty } from '../stack/detector.ts';
import { stepsByStack } from './playbooks.ts';

function severityForMs(ms: number, isCriticalInteraction: boolean): { sev: Finding['severity']; label: string; impact: number } {
  if (ms >= 500) return { sev: 'P0', label: 'P0 — Crítica (Poor >= 500 ms)', impact: 95 };
  if (ms >= 200) return isCriticalInteraction
    ? { sev: 'P1', label: 'P1 — Alta (Needs Improvement 200–499 ms)', impact: 80 }
    : { sev: 'P2', label: 'P2 — Média (Needs Improvement 200–499 ms)', impact: 65 };
  return { sev: 'P3', label: 'P3 — Baixa / Preventiva (100–199 ms)', impact: 40 };
}

function ownerFromScript(url: string, stack: StackDetection[]): Finding['owner'] {
  if (!url) return 'Front-end';
  const tp = identifyThirdParty(url);
  if (tp) return 'Marketing/Terceiros';
  if (/gtm|analytics|hotjar|clarity|pixel|onetrust|cookiebot|adopt|zendesk|intercom/i.test(url)) return 'Marketing/Terceiros';
  if (stack.some((s) => s.name === 'Cloudflare' || s.name === 'AWS CloudFront')) return 'Front-end';
  return 'Front-end';
}

function businessContext(template: string, metric: string, bizRows: BusinessRow[]): string {
  const row = bizRows.find((r) => (r.template || '').toLowerCase() === template.toLowerCase());
  const baseSeo = 'Em SEO, Core Web Vitals é um sinal de Page Experience usado principalmente como critério de desempate (não há promessa automática de ganho de posição).';
  if (row && (row.sessions || row.revenue)) {
    const sess = row.sessions ? `${row.sessions.toLocaleString('pt-BR')} sessões/mês` : '';
    const rev = row.revenue ? `R$ ${row.revenue.toLocaleString('pt-BR')} em receita/mês` : '';
    const conv = row.conversionRate ? `taxa de conversão ${(row.conversionRate * 100).toFixed(2).replace('.', ',')}%` : '';
    const parts = [sess, rev, conv].filter(Boolean).join(', ');
    return `Template "${template}" concentra ${parts} (dados informados pelo cliente). Degradação de ${metric} aumenta atrito na jornada e risco direto de abandono nesse volume. ${baseSeo}`;
  }
  const map: Record<string, string> = {
    INP: `Interações lentas em "${template}" geram sensação de travamento (cliques duplos, abandono de menu/busca/carrinho). ${baseSeo}`,
    LCP: `Carregamento lento do elemento principal em "${template}" eleva a rejeição inicial antes da leitura/oferta. ${baseSeo}`,
    CLS: `Instabilidade visual em "${template}" causa cliques acidentais (misclicks) e perda de confiança do usuário. ${baseSeo}`,
    TTFB: `Resposta lenta do servidor atrasa todo o pipeline de renderização do template "${template}". ${baseSeo}`,
  };
  return map[metric] || baseSeo;
}

/**
 * Motor de Análise Determinístico (sem LLM externa).
 * Consolida achados por causa-raiz entre templates e perfis, sem dupla contagem,
 * garantindo que todo processo/interação >= 100 ms entre no relatório.
 */
export function buildFindings(perUrl: AuditResult['perUrl'], bizRows: BusinessRow[] = []): Finding[] {
  const byKey = new Map<string, Finding>();

  function upsert(key: string, candidate: Omit<Finding, 'id'>) {
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { id: '', ...candidate });
      return;
    }
    for (const t of candidate.templates) if (!existing.templates.includes(t)) existing.templates.push(t);
    for (const u of candidate.urls) if (!existing.urls.includes(u)) existing.urls.push(u);
    for (const p of candidate.profiles) if (!existing.profiles.includes(p)) existing.profiles.push(p);
    for (const idf of candidate.identifiers) if (existing.identifiers.length < 15) existing.identifiers.push(idf);
    for (const ev of candidate.evidence) if (!existing.evidence.includes(ev)) existing.evidence.push(ev);
    if ((candidate.valueMs ?? 0) > (existing.valueMs ?? 0)) existing.valueMs = candidate.valueMs;
    if ((candidate.valueScore ?? 0) > (existing.valueScore ?? 0)) existing.valueScore = candidate.valueScore;
    const rank: Record<string, number> = { P0: 0, P1: 1, P2: 2, P3: 3 };
    if (rank[candidate.severity] < rank[existing.severity]) {
      existing.severity = candidate.severity;
      existing.severityLabel = candidate.severityLabel;
      existing.impactScore = Math.max(existing.impactScore, candidate.impactScore);
    }
  }

  for (const item of perUrl) {
    const { input, runs, stack } = item;
    const stackText = stack.map((s) => `${s.name} (${s.category})`).join(', ') || 'Stack não identificada';

    for (const run of runs) {
      if (!run.valid) continue;

      // 1. INP Forense — toda interação ou processo/LoAF >= 100 ms entra no relatório
      for (const step of run.steps) {
        if (step.status !== 'executado') continue;
        const isCritical = ['lgpd', 'menu', 'busca', 'ecommerce'].includes(step.scenario);

        for (const inter of step.interactions) {
          if (inter.duration < REPORT_THRESHOLD_MS) continue;
          const el = inter.element || step.element;
          const topScript = inter.loafs.flatMap((l) => l.scripts).sort((a, b) => b.duration - a.duration)[0];
          const scriptUrl = topScript?.sourceURL || '';
          const entity = identifyThirdParty(scriptUrl);
          const owner = ownerFromScript(scriptUrl, stack);
          const { sev, label, impact } = severityForMs(inter.duration, isCritical);
          const rootKey = `INP|${step.scenario}|${entity || scriptUrl.split('?')[0] || el?.selector || 'main'}`;

          upsert(rootKey, {
            rootCauseKey: rootKey,
            title: `[INP] ${step.scenarioLabel} (${step.step}) levou ${Math.round(inter.duration)} ms`,
            metric: 'INP',
            severity: sev,
            severityLabel: label,
            templates: [input.template],
            urls: [input.url],
            profiles: [run.profile.id],
            owner,
            storyPoints: inter.duration >= 500 ? '5–8' : inter.duration >= 200 ? '3–5' : '1–2',
            problem: `Ao executar "${step.scenarioLabel} → ${step.step}" no perfil ${run.profile.label}, a interação levou ${Math.round(inter.duration)} ms (limiar Bom: ≤ 200 ms; alerta preventivo: ≥ 100 ms).`,
            cause: topScript
              ? `Thread principal bloqueada por script (${entity || topScript.sourceURL || topScript.invoker}) em "${topScript.invokerType}" (${Math.round(topScript.duration)} ms; estilo/layout forçado: ${Math.round(topScript.forcedStyleAndLayoutDuration)} ms). Breakdown: Input Delay ${Math.round(inter.inputDelay)} ms + Processing ${Math.round(inter.processingDuration)} ms + Presentation ${Math.round(inter.presentationDelay)} ms.`
              : `Atraso de resposta no evento (${inter.eventTypes.join(', ')}): Input Delay ${Math.round(inter.inputDelay)} ms, Processing ${Math.round(inter.processingDuration)} ms, Presentation ${Math.round(inter.presentationDelay)} ms.`,
            aggravating: [
              `Emulação ${run.profile.network.name} e CPU ${run.profile.cpuNominal} (taxa ${run.cpuRate}x).`,
              ...(topScript && topScript.forcedStyleAndLayoutDuration > 20 ? [`Layout thrashing / reflow forçado de ${Math.round(topScript.forcedStyleAndLayoutDuration)} ms.`] : []),
              ...(entity ? [`Script de terceiros identificado: ${entity}.`] : []),
            ],
            mitigating: inter.duration < 200 ? ['Ainda abaixo do limiar oficial de 200 ms — corrigir preventivamente antes que piore com novas tags ou tráfego em aparelhos básicos.'] : [],
            identifiers: [{
              template: input.template,
              cenario: `${step.scenarioLabel} / ${step.step}`,
              elemento_html: el?.tag || 'desconhecido',
              seletor: el?.selector || step.selector || '',
              posicao_xy: el?.rect ? `${el.rect.x}, ${el.rect.y} (${el.rect.width}×${el.rect.height})` : '—',
              altura_topo_px: el?.topPx ?? '—',
              regiao: el?.region || '—',
              eventos: inter.eventTypes.join(', '),
              duracao_ms: Math.round(inter.duration),
              script_ofensor: scriptUrl ? scriptUrl.slice(0, 120) : '—',
            }],
            impact: `Eleva o INP de laboratório para ${Math.round(inter.duration)} ms (arredondamento de 8 ms da Event Timing API).`,
            businessRisk: businessContext(input.template, 'INP', bizRows),
            steps: stepsByStack('INP', stack),
            acceptance: [
              `INP da interação "${step.step}" ≤ 150 ms no perfil Moto G (4G lento, CPU 4x calibrado) e < 100 ms sem alertas preventivos.`,
              'Zero scripts com `forcedStyleAndLayoutDuration > 16 ms` durante a interação.',
            ],
            verification: [
              `Importar o arquivo Recorder JSON (${run.recorderFile ? 'devtools/recorder/' : 'gerado na pasta'}) no Chrome DevTools → Recorder e rodar "Measure performance".`,
              `Verificar elemento \`${el?.selector || step.selector || ''}\` na altura ${el?.topPx ?? '?'} px do topo.`,
            ],
            evidence: [run.traceFile, step.screenshot].filter(Boolean) as string[],
            valueMs: Math.round(inter.duration),
            effort: owner === 'Marketing/Terceiros' ? 1 : 2,
            impactScore: impact,
            devtoolsPrompt: `Analisando a interação "${step.scenarioLabel} (${step.step})" no elemento \`${el?.selector || ''}\` (altura ${el?.topPx ?? '?'} px do topo), que durou ${Math.round(inter.duration)} ms (Input Delay ${Math.round(inter.inputDelay)} ms, Processing ${Math.round(inter.processingDuration)} ms, Presentation ${Math.round(inter.presentationDelay)} ms) no stack ${stackText}: explique qual função no trace bloqueou a main thread e sugira a refatoração exata.`,
          });
        }
      }

      // Processos LoAF durante o carregamento (>= 100 ms) que prejudicam disponibilidade inicial
      for (const loaf of run.loadLoafs || []) {
        if (loaf.blockingDuration < REPORT_THRESHOLD_MS) continue;
        const top = [...loaf.scripts].sort((a, b) => b.duration - a.duration)[0];
        const url = top?.sourceURL || '';
        const entity = identifyThirdParty(url);
        const key = `INP_LOAD|${entity || url.split('?')[0] || 'boot'}`;
        upsert(key, {
          rootCauseKey: key,
          title: `[INP/Main Thread] Bloqueio pós-load por ${entity || (url ? url.split('/').pop()?.split('?')[0] : 'bundle JS')} (${Math.round(loaf.blockingDuration)} ms)`,
          metric: 'INP',
          severity: loaf.blockingDuration >= 500 ? 'P0' : loaf.blockingDuration >= 200 ? 'P1' : 'P3',
          severityLabel: loaf.blockingDuration >= 500 ? 'P0 — Crítica' : loaf.blockingDuration >= 200 ? 'P1 — Alta' : 'P3 — Preventiva (>= 100 ms)',
          templates: [input.template],
          urls: [input.url],
          profiles: [run.profile.id],
          owner: ownerFromScript(url, stack),
          storyPoints: '3–5',
          problem: `Long Animation Frame durante o carregamento com ${Math.round(loaf.blockingDuration)} ms de bloqueio (duração total ${Math.round(loaf.duration)} ms).`,
          cause: `Execução longa de ${entity || url || top?.invoker || 'script inicial'} impede resposta imediata nos primeiros segundos.`,
          aggravating: [`CPU ${run.profile.cpuNominal} amplifica o custo de parse/execução.`],
          mitigating: [],
          identifiers: [{ template: input.template, perfil: run.profile.id, blocking_ms: Math.round(loaf.blockingDuration), script: (url || top?.invoker || '—').slice(0, 120) }],
          impact: 'Aumenta o Input Delay de qualquer clique logo após a pintura inicial.',
          businessRisk: businessContext(input.template, 'INP', bizRows),
          steps: stepsByStack('INP', stack),
          acceptance: ['Nenhum Long Animation Frame com `blockingDuration >= 100 ms` após FCP.'],
          verification: ['Abrir o trace `.trace.json.gz` no painel Performance do Chrome DevTools e inspecionar a trilha Main/Frames.'],
          evidence: run.traceFile ? [run.traceFile] : [],
          valueMs: Math.round(loaf.blockingDuration),
          effort: 2,
          impactScore: loaf.blockingDuration >= 200 ? 75 : 40,
        });
      }

      // 2. LCP
      if ((run.lab.lcp ?? 0) > THRESHOLDS.LCP.good) {
        const lcpMs = run.lab.lcp!;
        const poor = lcpMs > THRESHOLDS.LCP.poor;
        const sub = run.lab.lcpSubparts;
        const key = `LCP|${run.lab.lcpElement?.tag || 'el'}|${run.profile.device}`;
        upsert(key, {
          rootCauseKey: key,
          title: `[LCP] Elemento principal (${run.lab.lcpElement?.tag || 'LCP'}) em ${fmtMs(lcpMs)} no ${run.profile.device}`,
          metric: 'LCP',
          severity: poor ? 'P0' : 'P1',
          severityLabel: poor ? 'P0 — Crítica (> 4,0 s)' : 'P1 — Alta (2,5 s – 4,0 s)',
          templates: [input.template],
          urls: [input.url],
          profiles: [run.profile.id],
          owner: 'Front-end',
          storyPoints: '3–5',
          problem: `O Largest Contentful Paint atingiu ${fmtMs(lcpMs)} no perfil ${run.profile.label} (meta ≤ 2,50 s).`,
          cause: sub
            ? `Subpartes do LCP: TTFB ${sub.ttfb} ms · Resource Load Delay ${sub.loadDelay} ms · Resource Load Duration ${sub.loadDuration} ms · Element Render Delay ${sub.renderDelay} ms.`
            : 'Atraso na descoberta, download ou renderização do elemento LCP.',
          aggravating: [
            ...(run.audits?.renderBlocking?.length ? [`${run.audits.renderBlocking.length} recursos render-blocking na carga inicial.`] : []),
            ...(run.audits?.imagesIssues?.aboveFoldLazy?.length ? ['Imagem acima da dobra com loading="lazy" detectada.'] : []),
            ...(run.audits?.imagesIssues?.conflictLazyHigh?.length ? ['Conflito loading="lazy" + fetchpriority="high" detectado.'] : []),
          ],
          mitigating: [],
          identifiers: [{
            template: input.template,
            elemento_html: run.lab.lcpElement?.tag || '—',
            seletor: run.lab.lcpElement?.selector || '—',
            altura_topo_px: run.lab.lcpElement?.topPx ?? '—',
            recurso_url: (run.lab.lcpUrl || '').slice(0, 120),
            lcp_ms: lcpMs,
          }],
          impact: `Excede a meta de 2.500 ms em ${Math.round(lcpMs - 2500)} ms.`,
          businessRisk: businessContext(input.template, 'LCP', bizRows),
          steps: stepsByStack('LCP', stack),
          acceptance: ['LCP ≤ 2.500 ms no perfil Moto G (4G lento) e no CrUX p75.'],
          verification: ['Executar snippet `04_lcp_subparts_e_recursos_tao.js` no DevTools Console.'],
          evidence: [run.screenshots.load, run.traceFile].filter(Boolean) as string[],
          valueMs: lcpMs,
          effort: 2,
          impactScore: poor ? 92 : 76,
          devtoolsPrompt: `O LCP de ${input.url} (${run.profile.label}) atingiu ${lcpMs} ms no elemento \`${run.lab.lcpElement?.selector || ''}\` (TTFB ${sub?.ttfb ?? 0}ms, LoadDelay ${sub?.loadDelay ?? 0}ms, LoadDur ${sub?.loadDuration ?? 0}ms, RenderDelay ${sub?.renderDelay ?? 0}ms) com stack ${stackText}. Como eliminar os gargalos?`,
        });
      }

      // 3. CLS sob 4G lento
      if ((run.lab.cls ?? 0) > THRESHOLDS.CLS.good) {
        const clsVal = run.lab.cls!;
        const poor = clsVal > THRESHOLDS.CLS.poor;
        const topShift = [...run.layoutShifts].filter((s) => !s.hadRecentInput).sort((a, b) => b.value - a.value)[0];
        const srcEl = topShift?.sources?.[0]?.element;
        const key = `CLS|${srcEl?.selector || 'layout'}|${run.profile.device}`;
        upsert(key, {
          rootCauseKey: key,
          title: `[CLS] Instabilidade visual de ${fmtCls(clsVal)} sob 4G lento (${run.profile.device})`,
          metric: 'CLS',
          severity: poor ? 'P0' : 'P1',
          severityLabel: poor ? 'P0 — Crítica (> 0,25)' : 'P1 — Alta (0,10 – 0,25)',
          templates: [input.template],
          urls: [input.url],
          profiles: [run.profile.id],
          owner: 'Front-end',
          storyPoints: '2–3',
          problem: `CLS medido por Session Windows atingiu ${fmtCls(clsVal)} no perfil ${run.profile.label} (meta ≤ 0,100).`,
          cause: srcEl
            ? `Deslocamento de \`${srcEl.selector}\` (altura ${srcEl.topPx ?? '?'} px do topo, variação ${topShift.sources[0].deltaY} px) na fase "${topShift.phase}".`
            : 'Elementos injetados após o carregamento inicial ou mídias sem dimensões reservadas.',
          aggravating: [
            ...(run.audits?.imagesIssues?.missingDims?.length ? [`${run.audits.imagesIssues.missingDims.length} imagens acima da dobra sem atributos width/height.`] : []),
          ],
          mitigating: [],
          identifiers: [{
            template: input.template,
            elemento_html: srcEl?.tag || '—',
            seletor: srcEl?.selector || '—',
            altura_topo_px: srcEl?.topPx ?? '—',
            cls_score: clsVal,
            fase: topShift?.phase || 'load',
          }],
          impact: `CLS ${fmtCls(clsVal)} reprova o critério de estabilidade visual do Google.`,
          businessRisk: businessContext(input.template, 'CLS', bizRows),
          steps: stepsByStack('CLS', stack),
          acceptance: ['CLS ≤ 0,100 em 4G lento (carga e scroll) e no CrUX p75.'],
          verification: ['Executar snippet `03_cls_session_windows_sources.js` e comparar screenshots load/scroll.'],
          evidence: [run.screenshots.scroll, run.screenshots.load].filter(Boolean) as string[],
          valueScore: clsVal,
          effort: 1,
          impactScore: poor ? 90 : 72,
          devtoolsPrompt: `O CLS de ${input.url} atingiu ${clsVal} com maior shift em \`${srcEl?.selector || ''}\` (fase ${topShift?.phase || 'load'}). Como estabilizar o layout no stack ${stackText}?`,
        });
      }

      // 4. TTFB
      if ((run.lab.ttfb ?? 0) > THRESHOLDS.TTFB.good) {
        const ttfbMs = run.lab.ttfb!;
        const key = `TTFB|${input.template}|${run.profile.device}`;
        upsert(key, {
          rootCauseKey: key,
          title: `[TTFB] Resposta inicial lenta do servidor (${fmtMs(ttfbMs)})`,
          metric: 'TTFB',
          severity: ttfbMs > THRESHOLDS.TTFB.poor ? 'P1' : 'P2',
          severityLabel: ttfbMs > THRESHOLDS.TTFB.poor ? 'P1 — Alta (> 1,8 s)' : 'P2 — Média (0,8 s – 1,8 s)',
          templates: [input.template],
          urls: [input.url],
          profiles: [run.profile.id],
          owner: 'Infra/CDN',
          storyPoints: '3–5',
          problem: `TTFB (descontando activationStart) atingiu ${fmtMs(ttfbMs)} no perfil ${run.profile.label} (meta ≤ 800 ms).`,
          cause: 'Tempo elevado de processamento SSR/CMS ou cache MISS na CDN para o documento HTML.',
          aggravating: [`Rede ${run.profile.network.name} adiciona latência de ida e volta.`],
          mitigating: [],
          identifiers: [{ template: input.template, ttfb_ms: ttfbMs, perfil: run.profile.id }],
          impact: 'Atrasa diretamente FCP e LCP na mesma proporção.',
          businessRisk: businessContext(input.template, 'TTFB', bizRows),
          steps: stepsByStack('TTFB', stack),
          acceptance: ['TTFB ≤ 800 ms em Mobile/Desktop com cache warm na CDN.'],
          verification: ['Conferir headers `cf-cache-status` / `x-cache` e `Server-Timing` na aba Network do DevTools.'],
          evidence: [],
          valueMs: ttfbMs,
          effort: 2,
          impactScore: ttfbMs > 1800 ? 78 : 58,
        });
      }
    }
  }

  const order: Record<string, number> = { P0: 0, P1: 1, P2: 2, P3: 3 };
  const sorted = [...byKey.values()].sort((a, b) => order[a.severity] - order[b.severity] || b.impactScore - a.impactScore);
  sorted.forEach((f, idx) => {
    const id = `CWV-${String(idx + 1).padStart(3, '0')}`;
    f.id = id;
    f.jiraKey = id;
  });
  return sorted;
}
