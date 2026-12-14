import type { CruxHistory, CruxMetricSummary, CruxRecord } from '../core/types.ts';
import { log } from '../core/util.ts';

const CRUX_BASE = 'https://chromeuxreport.googleapis.com/v1/records';

function fmtPeriod(p?: { year: number; month: number; day: number }): string {
  if (!p) return '';
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

function parseMetric(m: any): CruxMetricSummary {
  if (!m) return {};
  const bins = m.histogram || [];
  const p75Raw = m.percentiles?.p75;
  const p75 = p75Raw !== undefined ? Number(p75Raw) : undefined;
  return {
    p75,
    good: bins[0]?.density !== undefined ? Math.round(bins[0].density * 1000) / 10 : undefined,
    ni: bins[1]?.density !== undefined ? Math.round(bins[1].density * 1000) / 10 : undefined,
    poor: bins[2]?.density !== undefined ? Math.round(bins[2].density * 1000) / 10 : undefined,
  };
}

async function postJson(url: string, body: any): Promise<{ ok: boolean; status: number; data: any }> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  } catch (e: any) {
    return { ok: false, status: 0, data: { error: { message: e.message } } };
  }
}

export function buildExternalLinks(targetUrl: string, device: 'PHONE' | 'DESKTOP', scope: 'url' | 'origin') {
  const enc = encodeURIComponent(targetUrl);
  return {
    cruxvis: `https://cruxvis.withgoogle.com/#/?view=cwvsummary&url=${enc}&identifier=${scope}&device=${device}&periodStart=0&periodEnd=-1&display=p75s`,
    cwvio: `https://www.corewebvitals.io/tools/crux-history?url=${enc}&device=${device}&scope=${scope}`,
  };
}

export async function fetchCruxRecord(targetUrl: string, formFactor: 'PHONE' | 'DESKTOP', apiKey?: string): Promise<CruxRecord> {
  if (!apiKey) {
    return { available: false, scope: 'none', formFactor, reason: 'CRUX_API_KEY não configurada (modo Lab-Only).', metrics: {} };
  }

  const origin = new URL(targetUrl).origin;
  const metricsList = [
    'largest_contentful_paint',
    'interaction_to_next_paint',
    'cumulative_layout_shift',
    'first_contentful_paint',
    'experimental_time_to_first_byte',
    'largest_contentful_paint_image_time_to_first_byte',
    'largest_contentful_paint_image_resource_load_delay',
    'largest_contentful_paint_image_resource_load_duration',
    'largest_contentful_paint_image_element_render_delay',
    'round_trip_time',
    'navigation_types',
  ];

  let scope: 'url' | 'origin' = 'url';
  let resp = await postJson(`${CRUX_BASE}:queryRecord?key=${encodeURIComponent(apiKey)}`, {
    url: targetUrl,
    formFactor,
    metrics: metricsList,
  });

  // Fallback automático para origin se a URL específica não tiver volume no CrUX
  if (!resp.ok && resp.status === 404) {
    scope = 'origin';
    resp = await postJson(`${CRUX_BASE}:queryRecord?key=${encodeURIComponent(apiKey)}`, {
      origin,
      formFactor,
      metrics: metricsList,
    });
  }

  if (!resp.ok || !resp.data?.record) {
    const msg = resp.data?.error?.message || `HTTP ${resp.status}`;
    log.warn(`CrUX ${formFactor} (${targetUrl}): ${msg}`);
    return { available: false, scope: 'none', formFactor, reason: msg, metrics: {} };
  }

  const rec = resp.data.record;
  const raw = rec.metrics || {};
  const map: Record<string, string> = {
    LCP: 'largest_contentful_paint',
    INP: 'interaction_to_next_paint',
    CLS: 'cumulative_layout_shift',
    FCP: 'first_contentful_paint',
    TTFB: 'experimental_time_to_first_byte',
    RTT: 'round_trip_time',
  };
  const metrics: Record<string, CruxMetricSummary> = {};
  for (const [k, field] of Object.entries(map)) {
    if (raw[field]) metrics[k] = parseMetric(raw[field]);
  }

  const extra: Record<string, any> = {};
  if (raw.largest_contentful_paint_image_time_to_first_byte) {
    extra.lcpImageSubparts = {
      ttfb: Number(raw.largest_contentful_paint_image_time_to_first_byte?.percentiles?.p75 ?? 0),
      loadDelay: Number(raw.largest_contentful_paint_image_resource_load_delay?.percentiles?.p75 ?? 0),
      loadDuration: Number(raw.largest_contentful_paint_image_resource_load_duration?.percentiles?.p75 ?? 0),
      renderDelay: Number(raw.largest_contentful_paint_image_element_render_delay?.percentiles?.p75 ?? 0),
    };
  }
  if (raw.navigation_types?.fractions) extra.navigationTypes = raw.navigation_types.fractions;

  return {
    available: true,
    scope,
    formFactor,
    collectionPeriod: rec.collectionPeriod ? { first: fmtPeriod(rec.collectionPeriod.firstDate), last: fmtPeriod(rec.collectionPeriod.lastDate) } : undefined,
    metrics,
    extra,
  };
}

export async function fetchCruxHistory(targetUrl: string, formFactor: 'PHONE' | 'DESKTOP', apiKey?: string): Promise<CruxHistory> {
  if (!apiKey) {
    return { available: false, scope: 'none', formFactor, reason: 'CRUX_API_KEY não configurada.', periods: [], series: {} };
  }

  const origin = new URL(targetUrl).origin;
  const metricsList = [
    'largest_contentful_paint',
    'interaction_to_next_paint',
    'cumulative_layout_shift',
    'first_contentful_paint',
    'experimental_time_to_first_byte',
  ];

  let scope: 'url' | 'origin' = 'url';
  let resp = await postJson(`${CRUX_BASE}:queryHistoryRecord?key=${encodeURIComponent(apiKey)}`, {
    url: targetUrl,
    formFactor,
    collectionPeriodCount: 40,
    metrics: metricsList,
  });

  if (!resp.ok && resp.status === 404) {
    scope = 'origin';
    resp = await postJson(`${CRUX_BASE}:queryHistoryRecord?key=${encodeURIComponent(apiKey)}`, {
      origin,
      formFactor,
      collectionPeriodCount: 40,
      metrics: metricsList,
    });
  }

  if (!resp.ok || !resp.data?.record) {
    return { available: false, scope: 'none', formFactor, reason: resp.data?.error?.message || `HTTP ${resp.status}`, periods: [], series: {} };
  }

  const rec = resp.data.record;
  const periods = (rec.collectionPeriods || []).map((p: any) => ({ first: fmtPeriod(p.firstDate), last: fmtPeriod(p.lastDate) }));
  const raw = rec.metrics || {};
  const map: Record<string, string> = {
    LCP: 'largest_contentful_paint',
    INP: 'interaction_to_next_paint',
    CLS: 'cumulative_layout_shift',
    FCP: 'first_contentful_paint',
    TTFB: 'experimental_time_to_first_byte',
  };

  const series: CruxHistory['series'] = {};
  for (const [k, field] of Object.entries(map)) {
    const m = raw[field];
    if (!m) continue;
    const p75s = (m.percentilesTimeseries?.p75s || []).map((v: any) => (v === null || v === undefined ? null : Number(v)));
    const hist = m.histogramTimeseries || [];
    const good = (hist[0]?.densities || []).map((d: any) => (d === null || d === undefined ? null : Math.round(Number(d) * 1000) / 10));
    const ni = (hist[1]?.densities || []).map((d: any) => (d === null || d === undefined ? null : Math.round(Number(d) * 1000) / 10));
    const poor = (hist[2]?.densities || []).map((d: any) => (d === null || d === undefined ? null : Math.round(Number(d) * 1000) / 10));
    series[k] = { p75s, good, ni, poor };
  }

  return { available: true, scope, formFactor, periods, series };
}

/** Referência comparativa opcional via PageSpeed Insights API (throttling simulado Lantern). */
export async function fetchPsiReference(targetUrl: string, strategy: 'mobile' | 'desktop', apiKey?: string) {
  if (!apiKey) return null;
  try {
    const u = `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(targetUrl)}&strategy=${strategy}&category=performance&key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(u);
    if (!res.ok) return null;
    const data: any = await res.json();
    const lhr = data?.lighthouseResult;
    if (!lhr) return null;
    const audits = lhr.audits || {};
    return {
      score: Math.round((lhr.categories?.performance?.score ?? 0) * 100),
      lcp: Math.round(audits['largest-contentful-paint']?.numericValue ?? 0),
      cls: Number((audits['cumulative-layout-shift']?.numericValue ?? 0).toFixed(3)),
      tbt: Math.round(audits['total-blocking-time']?.numericValue ?? 0),
      fcp: Math.round(audits['first-contentful-paint']?.numericValue ?? 0),
    };
  } catch {
    return null;
  }
}
