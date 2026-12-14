import fs from 'node:fs';
import path from 'node:path';
import type { AuditResult } from '../core/types.ts';
import { slug } from '../core/util.ts';

export function generateJiraMarkdown(result: AuditResult, outDir: string, dateStr: string): string {
  const file = path.join(outDir, `Tickets_Jira_CWV_${slug(result.config.projeto)}_${dateStr}.md`);
  const lines: string[] = [
    `# Tickets Jira — Auditoria Core Web Vitals (${result.config.projeto} — ${dateStr})`,
    '',
    `> **EPIC:** Otimização de Core Web Vitals (LCP, INP, CLS) — ${result.config.projeto}`,
    `> **Total de tickets deduplicados por causa-raiz:** ${result.findings.length}`,
    '',
    '---',
    '',
  ];

  for (const f of result.findings) {
    lines.push(`## [${f.jiraKey || f.id}] ${f.title}`);
    lines.push(`- **Prioridade:** ${f.severityLabel}`);
    lines.push(`- **Métrica:** ${f.metric} | **Owner sugerido:** ${f.owner} | **Estimativa:** ${f.storyPoints} pts`);
    lines.push(`- **Templates afetados:** ${f.templates.join(', ')}`);
    lines.push(`- **Perfis:** ${f.profiles.join(', ')}`);
    lines.push('');
    lines.push(`### Problema & Causa-Raiz`);
    lines.push(f.problem);
    lines.push('');
    lines.push(`**Causa técnica:** ${f.cause}`);
    lines.push('');
    if (f.identifiers.length) {
      lines.push('### Identificadores Forenses');
      for (const idf of f.identifiers.slice(0, 6)) {
        lines.push(`- ${Object.entries(idf).map(([k, v]) => `\`${k}\`: ${v}`).join(' | ')}`);
      }
      lines.push('');
    }
    lines.push('### Passo a Passo de Correção');
    f.steps.forEach((s, i) => lines.push(`${i + 1}. ${s}`));
    lines.push('');
    lines.push('### Critérios de Aceite');
    f.acceptance.forEach((a) => lines.push(`- [ ] ${a}`));
    lines.push('');
    lines.push('### Como Verificar (Reprodução)');
    f.verification.forEach((v) => lines.push(`- ${v}`));
    if (f.evidence.length) {
      lines.push(`- **Evidências:** ${f.evidence.map((e) => `\`${path.basename(e)}\``).join(', ')}`);
    }
    lines.push('');
    lines.push('---');
    lines.push('');
  }

  fs.writeFileSync(file, lines.join('\n'), 'utf8');
  return file;
}
