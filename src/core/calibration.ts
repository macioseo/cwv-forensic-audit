import type { Browser } from 'playwright-core';
import type { CalibrationResult, ProfileDef } from './types.ts';
import { hostCpuUsage, isoLocal, log } from './util.ts';

/**
 * Benchmark de CPU equivalente ao `computeBenchmarkIndex` do Lighthouse (Apache-2.0):
 * média de um teste com GC (concatenação de strings) e outro sem GC (cópia de arrays), 500 ms cada.
 */
const BENCHMARK_FN = `(() => {
  function gc() {
    const start = Date.now(); let it = 0;
    while (Date.now() - start < 500) { let s = ''; for (let j = 0; j < 10000; j++) s += 'a'; if (s.length === 1) return 0; it++; }
    return Math.round(it / 10 / ((Date.now() - start) / 1000));
  }
  function nogc() {
    const a = [], b = []; for (let i = 0; i < 100000; i++) a[i] = b[i] = i;
    const start = Date.now(); let it = 0;
    while (it % 10 !== 0 || Date.now() - start < 500) {
      const src = it % 2 === 0 ? a : b, tgt = it % 2 === 0 ? b : a;
      for (let j = 0; j < src.length; j++) tgt[j] = src[j];
      it++;
    }
    return Math.round(it / 10 / ((Date.now() - start) / 1000));
  }
  return (gc() + nogc()) / 2;
})()`;

export async function calibrate(browser: Browser, profiles: ProfileDef[]): Promise<CalibrationResult> {
  const usage = await hostCpuUsage(1200);
  const hostIdle = usage < 35;
  if (!hostIdle) log.warn(`Host com ${usage}% de CPU em uso: feche outros programas para máxima precisão.`);

  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('about:blank');
  const cdp = await ctx.newCDPSession(page);
  const measure = async () => Number(await page.evaluate(BENCHMARK_FN));

  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const samples = [await measure(), await measure(), await measure()];
  const host = Math.max(...samples);
  log.info(`Calibração: benchmarkIndex do host = ${host} (amostras ${samples.join(', ')})`);

  const targets: CalibrationResult['targets'] = {};
  const uniq = new Map<number, string[]>();
  for (const p of profiles) uniq.set(p.cpuTargetBenchmarkIndex, [...(uniq.get(p.cpuTargetBenchmarkIndex) || []), p.id]);

  for (const [target, ids] of uniq) {
    let rateV = Math.max(1, host / target);
    let measured = host;
    let note = '';
    if (host <= target) {
      rateV = 1; measured = host;
      note = `Host (${host}) abaixo do alvo (${Math.round(target)}): executado sem desaceleração; resultados podem ser pessimistas.`;
    } else {
      // Malha fechada: 2 iterações de ajuste (o throttling do CDP não é perfeitamente linear).
      for (let i = 0; i < 2; i++) {
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: rateV });
        measured = await measure();
        const next = rateV * (measured / target);
        if (Math.abs(measured - target) / target < 0.1) break;
        rateV = Math.min(30, Math.max(1, next));
      }
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: rateV });
      measured = await measure();
      note = `Multiplicador efetivo ${rateV.toFixed(2)}x para atingir o alvo ${Math.round(target)}.`;
    }
    const within = Math.abs(measured - target) / target <= 0.15 || host <= target;
    for (const id of ids) targets[id] = { targetIndex: Math.round(target), rate: Number(rateV.toFixed(2)), measuredIndex: Math.round(measured), withinTolerance: within, note };
    log.info(`  ${ids.join(', ')} → alvo ${Math.round(target)} | taxa ${rateV.toFixed(2)}x | medido ${Math.round(measured)}`);
  }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await ctx.close();
  return { hostBenchmarkIndex: host, targets, hostIdle, measuredAt: isoLocal() };
}
