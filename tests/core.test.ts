import test from 'node:test';
import assert from 'node:assert/strict';
import { computeClsSessionWindows } from '../src/collector/runner.ts';
import { detectStack } from '../src/stack/detector.ts';
import { rate, REPORT_THRESHOLD_MS } from '../src/core/profiles.ts';
import { safeFolderName, yearMonthShort } from '../src/core/util.ts';
import { inferTemplateFromUrl, parseUrlsText } from '../src/core/urlParser.ts';

test('computeClsSessionWindows respeita gap 1s, janela 5s e ignora hadRecentInput', () => {
  const res = computeClsSessionWindows([
    { startTime: 100, value: 0.05, hadRecentInput: false, phase: 'load', sources: [] },
    { startTime: 500, value: 0.08, hadRecentInput: false, phase: 'load', sources: [] },
    { startTime: 700, value: 0.30, hadRecentInput: true, phase: 'interaction', sources: [] },
    { startTime: 2000, value: 0.04, hadRecentInput: false, phase: 'scroll', sources: [] },
  ]);
  assert.equal(res.windows.length, 2);
  assert.equal(res.value, 0.13);
});

test('detectStack identifica WordPress + Cloudflare + GTM', () => {
  const stack = detectStack({
    headers: { 'cf-ray': 'abc123', server: 'cloudflare' },
    htmlSnippet: '<link href="/wp-content/themes/x/style.css">',
    clientSignals: { hasWordPress: true, hasGtm: true },
    resourceUrls: ['https://www.googletagmanager.com/gtm.js'],
  });
  const names = stack.map((s) => s.name);
  assert.ok(names.includes('Cloudflare'));
  assert.ok(names.includes('WordPress'));
  assert.ok(names.includes('Google Tag Manager'));
});

test('thresholds e limiar preventivo >= 100ms', () => {
  assert.equal(REPORT_THRESHOLD_MS, 100);
  assert.equal(rate('INP', 180), 'good');
  assert.equal(rate('INP', 250), 'needs-improvement');
  assert.equal(rate('INP', 520), 'poor');
  assert.equal(rate('CLS', 0.09), 'good');
  assert.equal(rate('CLS', 0.26), 'poor');
});

test('yearMonthShort e safeFolderName formam o caminho multi-cliente YY-MM', () => {
  const d = new Date('2026-12-10T16:00:00Z');
  assert.equal(yearMonthShort(d), '26-12');
  assert.equal(safeFolderName('Cliente: A/B'), 'Cliente_ A_B');
});

test('parseUrlsText aceita URLs coladas, com ou sem template, e infere nomes', () => {
  const parsed = parseUrlsText(`
    # comentário
    https://www.loja.com.br/
    https://www.loja.com.br/produto/tenis-corrida | PDP
    loja.com.br/contato
  `);
  assert.equal(parsed.length, 3);
  assert.deepEqual(parsed[0], { url: 'https://www.loja.com.br/', template: 'Home' });
  assert.deepEqual(parsed[1], { url: 'https://www.loja.com.br/produto/tenis-corrida', template: 'PDP' });
  assert.deepEqual(parsed[2], { url: 'https://loja.com.br/contato', template: 'Contato' });
  assert.equal(inferTemplateFromUrl('https://x.com/categoria/calcados'), 'Calcados');
});
