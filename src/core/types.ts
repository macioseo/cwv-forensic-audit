// Contratos centrais da auditoria. Somente sintaxe "apagável" (Node 24 type stripping).

export type DeviceKind = 'mobile' | 'desktop';
export type Rating = 'good' | 'needs-improvement' | 'poor' | 'n/a';

export interface UrlInput {
  url: string;
  template: string;
  seletores?: Record<string, string>;
}

export interface AuditConfig {
  projeto: string;
  cliente: string;
  modo: 'padrao' | 'forense';
  orcamentoMinutos: number;
  urls: UrlInput[];
  cruxApiKey?: string;
  chromePath?: string;
  businessXlsx?: string;
  outputRoot: string;
  dryRun: boolean;
  configPath: string;
}

export interface ProfileDef {
  id: string;                 // ex.: mobile-motog-4x
  label: string;              // rótulo humano
  device: DeviceKind;
  role: 'referencia' | 'stress' | 'psi';
  hardware: string;           // descrição do hardware emulado
  viewport: { width: number; height: number };
  screen: { width: number; height: number };
  deviceScaleFactor: number;
  isMobile: boolean;
  hasTouch: boolean;
  userAgent: string;
  uaMetadata: any;
  hardwareConcurrency: number;
  deviceMemory: number;
  network: { name: string; latencyMs: number; downloadKbps: number; uploadKbps: number };
  cpuTargetBenchmarkIndex: number;  // alvo de calibração (escala benchmarkIndex do Lighthouse)
  cpuNominal: string;               // "4x", "6x", "i5 calibrado"...
  phases: { load: boolean; scroll: boolean; interactions: boolean; trace: boolean; screenshots: boolean };
}

export interface CalibrationResult {
  hostBenchmarkIndex: number;
  targets: Record<string, { targetIndex: number; rate: number; measuredIndex: number; withinTolerance: boolean; note: string }>;
  hostIdle: boolean;
  measuredAt: string;
}

export interface ElementInfo {
  tag: string;
  id?: string;
  classes?: string;
  name?: string;
  role?: string;
  ariaLabel?: string;
  text?: string;
  selector: string;
  xpath: string;
  outerHTML?: string;
  rect?: { x: number; y: number; width: number; height: number };
  topPx?: number;           // altura em px a partir do topo do documento
  topPct?: number;          // % da altura total do documento
  scrollY?: number;
  docHeight?: number;
  region?: string;          // header/nav/main/aside/footer/modal/floating
  position?: string;        // static/fixed/sticky...
  frameUrl?: string;
  detached?: boolean;
}

export interface LoafScript {
  invoker: string;
  invokerType: string;
  sourceURL: string;
  sourceFunctionName: string;
  sourceCharPosition: number;
  duration: number;
  executionStart: number;
  forcedStyleAndLayoutDuration: number;
  pauseDuration: number;
  entity?: string;          // third-party-web
  original?: string;        // posição original via source map
}

export interface LoafEntry {
  startTime: number;
  duration: number;
  blockingDuration: number;
  renderStart: number;
  styleAndLayoutStart: number;
  firstUIEventTimestamp: number;
  scripts: LoafScript[];
}

export interface InteractionRecord {
  interactionId: number;
  frameUrl: string;
  startTime: number;
  duration: number;
  inputDelay: number;
  processingDuration: number;
  presentationDelay: number;
  eventTypes: string[];
  element?: ElementInfo;
  loafs: LoafEntry[];
  loadState?: string;
  rounded8ms: boolean;
}

export interface ScenarioStepResult {
  scenario: string;           // id do cenário
  scenarioLabel: string;
  step: string;               // abrir/fechar/digitar...
  status: 'executado' | 'nao_encontrado' | 'falhou' | 'bloqueado' | 'pulado_orcamento' | 'nao_aplicavel';
  detail?: string;
  selector?: string;
  element?: ElementInfo;
  t0: number;
  t1: number;
  triggeredNavigation?: boolean;
  navigationTarget?: string;
  spaRouteChange?: boolean;
  popupOpened?: boolean;
  interactions: InteractionRecord[];
  worstMs: number;
  listeners?: Array<{ type: string; scriptId: string; lineNumber: number; columnNumber: number; url?: string; passive?: boolean; once?: boolean }>;
  screenshot?: string;
}

export interface LayoutShiftRecord {
  startTime: number;
  value: number;
  hadRecentInput: boolean;
  phase: string;
  sources: Array<{ element?: ElementInfo; previousRect: any; currentRect: any; deltaY: number }>;
}

export interface LabMetrics {
  lcp?: number;
  lcpElement?: ElementInfo;
  lcpUrl?: string;
  lcpSubparts?: { ttfb: number; loadDelay: number; loadDuration: number; renderDelay: number };
  cls?: number;
  clsWindows?: Array<{ start: number; end: number; value: number }>;
  fcp?: number;
  ttfb?: number;
  inp?: number;
  inpTarget?: string;
  tbtApprox?: number;
}

export interface ProfileRun {
  url: string;
  template: string;
  profile: ProfileDef;
  cpuRate: number;
  startedAt: string;
  finishedAt: string;
  durationSec: number;
  finalUrl: string;
  valid: boolean;
  invalidReason?: string;
  blocked?: boolean;
  lab: LabMetrics;
  layoutShifts: LayoutShiftRecord[];
  steps: ScenarioStepResult[];
  loadLoafs: LoafEntry[];
  audits: any;               // webperf-snippets (render-blocking, hints, fonts, imagens, TAO)
  bfcache?: { eligible: boolean; reasons: string[] };
  traceFile?: string;
  traceSummary?: any;
  screenshots: Record<string, string>;
  recorderFile?: string;
  errors: string[];
  navigationLog: Array<{ at: string; type: string; url: string; action: string }>;
}

export interface CruxMetricSummary {
  p75?: number;
  good?: number; ni?: number; poor?: number;
}

export interface CruxRecord {
  available: boolean;
  scope: 'url' | 'origin' | 'none';
  formFactor: 'PHONE' | 'DESKTOP';
  reason?: string;
  collectionPeriod?: { first: string; last: string };
  metrics: Record<string, CruxMetricSummary>;
  extra?: Record<string, any>;
}

export interface CruxHistory {
  available: boolean;
  scope: 'url' | 'origin' | 'none';
  formFactor: 'PHONE' | 'DESKTOP';
  reason?: string;
  periods: Array<{ first: string; last: string }>;
  series: Record<string, { p75s: Array<number | null>; good: Array<number | null>; ni: Array<number | null>; poor: Array<number | null> }>;
}

export interface StackDetection {
  name: string;
  category: 'CMS' | 'E-commerce' | 'Framework' | 'Servidor' | 'CDN' | 'Analytics' | 'Consentimento' | 'Chat' | 'Tag Manager' | 'Biblioteca' | 'Hospedagem' | 'Outro';
  confidence: number; // 0-100
  evidence: string[];
}

export interface Finding {
  id: string;                 // CWV-001
  rootCauseKey: string;
  title: string;
  metric: 'LCP' | 'INP' | 'CLS' | 'TTFB' | 'FCP' | 'GERAL';
  severity: 'P0' | 'P1' | 'P2' | 'P3';
  severityLabel: string;
  templates: string[];
  urls: string[];
  profiles: string[];
  owner: 'Front-end' | 'Back-end' | 'Infra/CDN' | 'Marketing/Terceiros' | 'Conteúdo';
  storyPoints: string;
  problem: string;
  cause: string;
  aggravating: string[];
  mitigating: string[];
  identifiers: Array<Record<string, string | number>>;
  impact: string;
  businessRisk: string;
  steps: string[];
  acceptance: string[];
  verification: string[];
  evidence: string[];
  valueMs?: number;
  valueScore?: number;
  jiraKey?: string;
  devtoolsPrompt?: string;
  effort: 1 | 2 | 3;          // 1 baixo, 3 alto
  impactScore: number;        // 0-100
}

export interface BusinessRow {
  template?: string;
  url: string;
  path: string;
  sessions?: number;
  revenue?: number;
  conversions?: number;
  conversionRate?: number;
  clicks?: number;
  impressions?: number;
  position?: number;
  criticality?: number;
  device?: string;
}

export interface AuditResult {
  config: AuditConfig;
  runId: string;
  startedAt: string;
  finishedAt: string;
  calibration: CalibrationResult;
  chromeVersion: string;
  toolVersion: string;
  webVitalsVersion: string;
  perUrl: Array<{
    input: UrlInput;
    runs: ProfileRun[];
    crux: { PHONE: CruxRecord; DESKTOP: CruxRecord };
    history: { PHONE: CruxHistory; DESKTOP: CruxHistory };
    psi?: any;
    stack: StackDetection[];
    links: { cruxvis: Record<string, string>; cwvio: Record<string, string> };
  }>;
  findings: Finding[];
  business?: { rows: BusinessRow[]; competitors: Array<{ name: string; origin: string }>; params: Record<string, any> };
  warnings: string[];
}
