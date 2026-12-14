import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import type { BusinessRow } from '../core/types.ts';

export async function loadBusinessXlsx(xlsxPath?: string): Promise<{ rows: BusinessRow[]; competitors: Array<{ name: string; origin: string }> }> {
  const target = xlsxPath || path.resolve('input/dados_negocio_ga4_gsc.xlsx');
  if (!fs.existsSync(target)) return { rows: [], competitors: [] };

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(target);

  const rows: BusinessRow[] = [];
  const ws = wb.getWorksheet('Templates_URLs') || wb.worksheets[0];
  if (ws) {
    const headers: string[] = [];
    ws.getRow(1).eachCell((cell, col) => { headers[col] = String(cell.value || '').trim().toLowerCase(); });
    ws.eachRow((row, rNum) => {
      if (rNum === 1) return;
      const obj: Record<string, any> = {};
      row.eachCell((cell, col) => { obj[headers[col]] = cell.value; });
      const url = String(obj.url || '').trim();
      if (!url) return;
      rows.push({
        template: String(obj.template || '').trim(),
        url,
        path: String(obj.path || '').trim(),
        sessions: Number(obj.sessoes_ga4_30d || obj.sessions || 0) || undefined,
        conversions: Number(obj.conversoes_ga4_30d || 0) || undefined,
        revenue: Number(obj.receita_ga4_30d_brl || 0) || undefined,
        conversionRate: Number(obj.taxa_conversao_pct || 0) ? Number(obj.taxa_conversao_pct) / 100 : undefined,
        clicks: Number(obj.cliques_gsc_28d || 0) || undefined,
        impressions: Number(obj.impressoes_gsc_28d || 0) || undefined,
        position: Number(obj.posicao_media_gsc || 0) || undefined,
        criticality: Number(obj.criticidade_negocio_1_5 || 3),
        device: String(obj.dispositivo_predominante || '').trim() || undefined,
      });
    });
  }

  const competitors: Array<{ name: string; origin: string }> = [];
  const wsComp = wb.getWorksheet('Concorrentes');
  if (wsComp) {
    wsComp.eachRow((row, rNum) => {
      if (rNum === 1) return;
      const name = String(row.getCell(1).value || '').trim();
      const origin = String(row.getCell(2).value || '').trim();
      if (name && origin) competitors.push({ name, origin });
    });
  }

  return { rows, competitors };
}
