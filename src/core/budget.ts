/**
 * Gerenciador de orçamento de tempo. Garante que a auditoria completa termine dentro do limite
 * (padrão: 55 min para até 10 URLs × 4 perfis), pulando etapas de menor prioridade quando necessário
 * e registrando "pulado_orcamento" na matriz de cobertura (transparência).
 */
export class Budget {
  start = Date.now();
  totalMs: number;
  reserveMs: number;
  constructor(totalMinutes: number, reserveMinutes = 4) {
    this.totalMs = totalMinutes * 60_000;
    this.reserveMs = reserveMinutes * 60_000; // reserva para relatórios
  }
  elapsedMs() { return Date.now() - this.start; }
  remainingMs() { return this.totalMs - this.reserveMs - this.elapsedMs(); }
  /** Orçamento justo para a próxima unidade de trabalho, dado quantas ainda faltam. */
  slice(unitsLeft: number) { return Math.max(20_000, this.remainingMs() / Math.max(1, unitsLeft)); }
  exhausted() { return this.remainingMs() <= 0; }
}

export class Deadline {
  end: number;
  constructor(ms: number) { this.end = Date.now() + ms; }
  left() { return this.end - Date.now(); }
  passed() { return this.left() <= 0; }
}
