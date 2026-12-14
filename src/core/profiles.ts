import type { ProfileDef } from './types.ts';

/**
 * Perfis de emulação.
 *
 * Rede "Slow 4G" aplicada (throttling via CDP) usa os mesmos fatores de ajuste do Lighthouse
 * para o modo `devtools` (DEVTOOLS_RTT_ADJUSTMENT_FACTOR = 3.75, DEVTOOLS_THROUGHPUT_ADJUSTMENT_FACTOR = 0.9):
 *   RTT 150 ms × 3,75 = 562,5 ms | 1.638,4 kbps × 0,9 = 1.474,56 kbps | upload 750 × 0,9 = 675 kbps.
 *
 * CPU: alvos na escala `benchmarkIndex` do Lighthouse (docs/throttling.md):
 *   High-End Desktop 1500–2000 | Low-End Desktop 1000–1500 | Mid-Tier Mobile 125–800.
 *   O 4x do PSI leva um High-End Desktop (ponto médio 1750) à faixa Mid-Tier Mobile → alvo 1750/4 = 437,5.
 *   6x (stress) → 1750/6 ≈ 291,7. Desktop PSI (1x no host de referência) → 1750.
 *   Desktop Mid i5 (Core i5-10400) → 1400 (limite superior da faixa Low-End Desktop; premissa documentada).
 * A calibração (calibration.ts) mede o host e encontra o multiplicador efetivo que atinge cada alvo.
 */

export const REFERENCE_HOST_INDEX = 1750;

export const NETWORKS = {
  slow4g: { name: 'Slow 4G (aplicado, padrão Lighthouse devtools)', latencyMs: 562.5, downloadKbps: 1474.56, uploadKbps: 675 },
  psiDesktop: { name: 'Desktop PSI (40 ms RTT, 10 Mbps — ajustado ×3,75/×0,9)', latencyMs: 150, downloadKbps: 9216, uploadKbps: 9216 },
};

function brands(major: string) {
  return [
    { brand: 'Chromium', version: major },
    { brand: 'Google Chrome', version: major },
    { brand: 'Not?A_Brand', version: '99' },
  ];
}

export function buildProfiles(chromeVersion: string, mode: 'padrao' | 'forense'): ProfileDef[] {
  const major = (chromeVersion.split('.')[0] || '130');
  const full = chromeVersion || `${major}.0.0.0`;
  const forense = mode === 'forense';

  const motoUA = `Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Mobile Safari/537.36`;
  const motoMeta = {
    brands: brands(major), fullVersionList: brands(full), fullVersion: full,
    platform: 'Android', platformVersion: '11.0.0', architecture: '', model: 'moto g power (2022)', mobile: true, bitness: '', wow64: false,
  };
  const winUA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
  const winMeta = {
    brands: brands(major), fullVersionList: brands(full), fullVersion: full,
    platform: 'Windows', platformVersion: '15.0.0', architecture: 'x86', model: '', mobile: false, bitness: '64', wow64: false,
  };

  const moto = {
    device: 'mobile' as const,
    hardware: 'Motorola Moto G Power (2022) — perfil PSI/Lighthouse: tela 412×823 CSS px, DPR 1,75, MediaTek Helio G37 (8 núcleos), 4 GB RAM, Android 11',
    viewport: { width: 412, height: 823 },
    screen: { width: 412, height: 823 },
    deviceScaleFactor: 1.75,
    isMobile: true,
    hasTouch: true,
    userAgent: motoUA,
    uaMetadata: motoMeta,
    hardwareConcurrency: 8,
    deviceMemory: 4,
    network: NETWORKS.slow4g,
  };

  const midDesktop = {
    device: 'desktop' as const,
    hardware: 'Desktop intermediário — Intel Core i5-10400 (6 núcleos/12 threads, 2,9–4,3 GHz), 8 GB DDR4-2666 dual channel, SSD SATA 480 GB, Intel UHD 630, Windows 11, monitor Full HD 1920×1080',
    viewport: { width: 1920, height: 953 },
    screen: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    userAgent: winUA,
    uaMetadata: winMeta,
    hardwareConcurrency: 12,
    deviceMemory: 8,
  };

  return [
    {
      ...moto,
      id: 'mobile-motog-4x',
      label: 'Mobile — Moto G Power (PSI) · Slow 4G · CPU 4x calibrado',
      role: 'referencia',
      cpuTargetBenchmarkIndex: REFERENCE_HOST_INDEX / 4,
      cpuNominal: '4x (calibrado)',
      phases: { load: true, scroll: true, interactions: true, trace: true, screenshots: true },
    },
    {
      ...moto,
      id: 'mobile-motog-6x',
      label: 'Mobile — Moto G Power (PSI) · Slow 4G · CPU 6x calibrado (stress)',
      role: 'stress',
      cpuTargetBenchmarkIndex: REFERENCE_HOST_INDEX / 6,
      cpuNominal: '6x (calibrado)',
      phases: { load: true, scroll: forense, interactions: true, trace: true, screenshots: false },
    },
    {
      ...midDesktop,
      id: 'desktop-psi',
      label: 'Desktop — Perfil PSI (1350×940) · 40 ms/10 Mbps · CPU 1x',
      role: 'psi',
      viewport: { width: 1350, height: 940 },
      screen: { width: 1350, height: 940 },
      hardware: 'Desktop de referência PSI/Lighthouse (1350×940, DPR 1)',
      network: NETWORKS.psiDesktop,
      cpuTargetBenchmarkIndex: REFERENCE_HOST_INDEX,
      cpuNominal: '1x (host de referência PSI)',
      phases: { load: true, scroll: true, interactions: forense, trace: true, screenshots: true },
    },
    {
      ...midDesktop,
      id: 'desktop-i5-stress',
      label: 'Desktop — Intel Core i5 intermediário · Slow 4G · CPU calibrada i5',
      role: 'stress',
      network: NETWORKS.slow4g,
      cpuTargetBenchmarkIndex: 1400,
      cpuNominal: 'i5-10400 (calibrado)',
      phases: { load: true, scroll: true, interactions: true, trace: true, screenshots: false },
    },
  ];
}

export const THRESHOLDS = {
  LCP: { good: 2500, poor: 4000, unit: 'ms' },
  INP: { good: 200, poor: 500, unit: 'ms' },
  CLS: { good: 0.1, poor: 0.25, unit: '' },
  FCP: { good: 1800, poor: 3000, unit: 'ms' },
  TTFB: { good: 800, poor: 1800, unit: 'ms' },
} as const;

export function rate(metric: keyof typeof THRESHOLDS, value: number | undefined | null): 'good' | 'needs-improvement' | 'poor' | 'n/a' {
  if (value === undefined || value === null || Number.isNaN(value)) return 'n/a';
  const t = THRESHOLDS[metric];
  if (value <= t.good) return 'good';
  if (value <= t.poor) return 'needs-improvement';
  return 'poor';
}

/** Limiar de entrada no relatório para interações e processos (requisito do cliente). */
export const REPORT_THRESHOLD_MS = 100;
