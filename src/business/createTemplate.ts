import path from 'node:path';
import ExcelJS from 'exceljs';
import { ensureDir } from '../core/util.ts';

async function main() {
  const dir = ensureDir(path.resolve('input'));
  const out = path.join(dir, 'MODELO_dados_negocio_ga4_gsc.xlsx');

  const wb = new ExcelJS.Workbook();

  const ws1 = wb.addWorksheet('Templates_URLs');
  ws1.addRow([
    'template',
    'url',
    'path',
    'sessoes_ga4_30d',
    'conversoes_ga4_30d',
    'receita_ga4_30d_brl',
    'taxa_conversao_pct',
    'cliques_gsc_28d',
    'impressoes_gsc_28d',
    'posicao_media_gsc',
    'criticidade_negocio_1_5',
    'dispositivo_predominante',
  ]);
  ws1.addRow(['Home', 'https://www.exemplo.com.br/', '/', 120000, 1800, 450000, 1.5, 45000, 320000, 2.4, 5, 'mobile']);
  ws1.addRow(['PDP (Produto)', 'https://www.exemplo.com.br/produto/item', '/produto/item', 85000, 2100, 520000, 2.47, 28000, 210000, 4.1, 5, 'mobile']);
  ws1.getRow(1).font = { bold: true };
  ws1.columns.forEach((c) => { c.width = 22; });

  const ws2 = wb.addWorksheet('Concorrentes');
  ws2.addRow(['nome', 'origin_url']);
  ws2.addRow(['Concorrente A', 'https://www.concorrente-a.com.br']);
  ws2.getRow(1).font = { bold: true };
  ws2.columns.forEach((c) => { c.width = 30; });

  const ws3 = wb.addWorksheet('Instrucoes');
  ws3.addRow(['Campo', 'Como preencher (GA4 / GSC)']);
  ws3.addRow(['Nome do arquivo final', 'Salve uma cópia preenchida em: input/dados_negocio_ga4_gsc.xlsx']);
  ws3.addRow(['template', 'Mesmo nome de template usado no config/urls.json (ex.: Home, PLP, PDP)']);
  ws3.addRow(['sessoes_ga4_30d / receita_ga4_30d_brl', 'GA4 → Relatórios → Engajamento → Páginas e telas (últimos 30 dias)']);
  ws3.addRow(['cliques_gsc_28d / impressoes_gsc_28d / posicao_media_gsc', 'Google Search Console → Desempenho → Páginas (últimos 28 dias)']);
  ws3.addRow(['criticidade_negocio_1_5', '1 (baixa) a 5 (crítica para receita/leads)']);
  ws3.getRow(1).font = { bold: true };
  ws3.columns.forEach((c) => { c.width = 45; });

  await wb.xlsx.writeFile(out);
  console.log('Modelo XLSX criado em:', out);
}

main();
