import fs from 'node:fs';
import zlib from 'node:zlib';
import { polyfillDOMRect } from '@paulirish/trace_engine/analyze-trace.mjs';
import * as Trace from '@paulirish/trace_engine';
import { log } from '../core/util.ts';

let polyfilled = false;

export interface TraceSummary {
  parsedOk: boolean;
  interactionsCount: number;
  maxInteractionMs: number;
  longTasksCount: number;
  layoutShiftsCount: number;
  insightTitles: string[];
  error?: string;
}

/**
 * Usa o motor oficial do painel Performance do Chrome DevTools (`@paulirish/trace_engine`)
 * para validar o trace capturado pelo CDP (validação cruzada contra o web-vitals in-page).
 */
export async function analyzeTraceFile(tracePath: string): Promise<TraceSummary> {
  if (!polyfilled) {
    polyfillDOMRect();
    polyfilled = true;
  }
  try {
    const buf = fs.readFileSync(tracePath);
    const raw = tracePath.endsWith('.gz') ? zlib.gunzipSync(buf).toString('utf8') : buf.toString('utf8');
    const json = JSON.parse(raw);
    const events = Array.isArray(json) ? json : (json.traceEvents || []);

    const model = Trace.TraceModel.Model.createWithAllHandlers();
    await model.parse(events);
    const parsed = model.parsedTrace();
    if (!parsed) return { parsedOk: false, interactionsCount: 0, maxInteractionMs: 0, longTasksCount: 0, layoutShiftsCount: 0, insightTitles: [], error: 'Sem dados parseados' };

    const data = (parsed as any).data || parsed;
    const interactions = data.UserInteractions?.interactionEvents || [];
    const maxInteractionMs = interactions.reduce((m: number, ev: any) => Math.max(m, (ev.dur || 0) / 1000), 0);
    const longTasks = data.Renderer?.allTraceEntries?.filter((e: any) => e.name === 'RunTask' && (e.dur || 0) >= 50_000) || [];
    const shifts = data.LayoutShifts?.clusters?.reduce((acc: number, c: any) => acc + (c.events?.length || 0), 0) || 0;

    const insightTitles: string[] = [];
    if (parsed.insights) {
      for (const navInsights of parsed.insights.values()) {
        for (const [key, insight] of Object.entries((navInsights as any).model || {})) {
          if ((insight as any)?.state === 'fail' || (insight as any)?.metricSavings) {
            insightTitles.push(key);
          }
        }
      }
    }

    return {
      parsedOk: true,
      interactionsCount: interactions.length,
      maxInteractionMs: Math.round(maxInteractionMs),
      longTasksCount: longTasks.length,
      layoutShiftsCount: shifts,
      insightTitles: [...new Set(insightTitles)].slice(0, 10),
    };
  } catch (e: any) {
    log.warn(`TraceEngine (${tracePath}): ${e.message}`);
    return { parsedOk: false, interactionsCount: 0, maxInteractionMs: 0, longTasksCount: 0, layoutShiftsCount: 0, insightTitles: [], error: e.message };
  }
}
