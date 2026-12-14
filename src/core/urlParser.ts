import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import type { UrlInput } from './types.ts';

export function inferTemplateFromUrl(rawUrl: string, index = 0): string {
  try {
    const u = new URL(rawUrl);
    const parts = u.pathname.split('/').filter(Boolean);
    if (!parts.length) return 'Home';
    const last = decodeURIComponent(parts[parts.length - 1])
      .replace(/\.(html|php|aspx|jsp)$/i, '')
      .replace(/[-_]+/g, ' ')
      .trim();
    if (!last) return `Pagina_${index + 1}`;
    return last.replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 40);
  } catch {
    return `Pagina_${index + 1}`;
  }
}

/**
 * Aceita texto colado (uma URL por linha, ou "URL | Template", "URL;Template", ou colado de 2 colunas do Excel/Sheets).
 */
export function parseUrlsText(content: string): UrlInput[] {
  const out: UrlInput[] = [];
  const seen = new Set<string>();
  const lines = content.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    const parts = line.split(/\s*\|\s*|\t|;/).map((s) => s.trim()).filter(Boolean);
    let url = parts[0] || '';
    if (!/^https?:\/\//i.test(url)) {
      if (/^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(url)) url = `https://${url}`;
      else continue;
    }
    if (seen.has(url)) continue;
    seen.add(url);
    const template = parts[1] || inferTemplateFromUrl(url, out.length);
    out.push({ url, template });
  }
  return out;
}

export async function runInteractiveWizard(): Promise<{ cliente: string; projeto: string; urls: UrlInput[]; businessXlsx?: string }> {
  const rl = readline.createInterface({ input, output });
  try {
    console.log('\n======================================================');
    console.log('  AUDITORIA CORE WEB VITALS — MODO INTERATIVO');
    console.log('======================================================\n');

    const clienteRaw = (await rl.question('1. Nome do Cliente (ex.: Weglot): ')).trim();
    const cliente = clienteRaw || 'Cliente_CWV';

    console.log('\n2. Cole as URLs abaixo (uma por linha, até 10 URLs).');
    console.log('   Dica: pode colar só a URL ou "URL | Nome do Template" (ou colar direto do Excel).');
    console.log('   Pressione ENTER em uma linha vazia para iniciar:\n');

    const lines: string[] = [];
    while (true) {
      const line = await rl.question('');
      if (!line.trim()) {
        if (lines.length > 0) break;
        continue;
      }
      lines.push(line);
      if (parseUrlsText(lines.join('\n')).length >= 10) break;
    }

    const urls = parseUrlsText(lines.join('\n')).slice(0, 10);
    if (!urls.length) throw new Error('Nenhuma URL válida informada.');

    const xlsxRaw = (await rl.question('\n3. Caminho da planilha GA4/GSC (.xlsx) [Enter para pular]: ')).trim().replace(/^["']|["']$/g, '');

    console.log(`\n✔ ${urls.length} URL(s) carregada(s) para "${cliente}":`);
    urls.forEach((u, i) => console.log(`   ${i + 1}. [${u.template}] ${u.url}`));
    console.log('');

    return {
      cliente,
      projeto: cliente,
      urls,
      businessXlsx: xlsxRaw || undefined,
    };
  } finally {
    rl.close();
  }
}
