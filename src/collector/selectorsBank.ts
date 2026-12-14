import fs from 'node:fs';
import path from 'node:path';

export interface SelectorsBankData {
  versao: string;
  stacks: Record<string, Record<string, string[]>>;
  learned: Record<string, Record<string, Array<{ selector: string; hits: number; lastHost: string }>>>;
}

const BANK_PATH = path.resolve('config/selectors-bank.json');

export function loadSelectorsBank(): SelectorsBankData {
  if (!fs.existsSync(BANK_PATH)) return { versao: '1.0.0', stacks: { global: {} }, learned: {} };
  try {
    return JSON.parse(fs.readFileSync(BANK_PATH, 'utf8'));
  } catch {
    return { versao: '1.0.0', stacks: { global: {} }, learned: {} };
  }
}

export function getSelectorsForRole(bank: SelectorsBankData, stackKeys: string[], role: string): string[] {
  const out: string[] = [];
  const pushAll = (list?: string[]) => {
    if (!list) return;
    for (const s of list) if (s && !out.includes(s)) out.push(s);
  };

  for (const sk of stackKeys) {
    pushAll(bank.stacks[sk]?.[role]);
    const learnedList = bank.learned[sk]?.[role] || [];
    learnedList.sort((a, b) => b.hits - a.hits).forEach((item) => {
      if (item.selector && !out.includes(item.selector)) out.push(item.selector);
    });
  }
  pushAll(bank.stacks.global?.[role]);
  return out;
}

/** Registra seletor funcional aprendido em auditoria real para enriquecer auditorias futuras da mesma stack. */
export function recordLearnedSelector(bank: SelectorsBankData, stackKey: string, role: string, selector: string, pageUrl: string) {
  if (!selector || selector.length > 180) return;
  let host = '';
  try { host = new URL(pageUrl).hostname; } catch {}

  const known = [...(bank.stacks[stackKey]?.[role] || []), ...(bank.stacks.global?.[role] || [])];
  if (known.includes(selector)) return;

  bank.learned[stackKey] = bank.learned[stackKey] || {};
  bank.learned[stackKey][role] = bank.learned[stackKey][role] || [];
  const existing = bank.learned[stackKey][role].find((x) => x.selector === selector);
  if (existing) {
    existing.hits += 1;
    existing.lastHost = host;
  } else {
    bank.learned[stackKey][role].push({ selector, hits: 1, lastHost: host });
  }
  try {
    fs.writeFileSync(BANK_PATH, JSON.stringify(bank, null, 2), 'utf8');
  } catch {}
}

export function detectBankStacks(signals: Record<string, any>): string[] {
  const keys: string[] = [];
  if (signals?.hasNextData || signals?.hasReact) keys.push('nextjs_radix');
  if (signals?.hasWordPress || signals?.hasWooCommerce || signals?.hasElementor) keys.push('wordpress');
  if (signals?.hasVtex) keys.push('vtex');
  if (signals?.hasShopify) keys.push('shopify');
  if (signals?.hasVue || signals?.hasNuxt) keys.push('angular_mui');
  keys.push('webflow');
  return keys;
}
