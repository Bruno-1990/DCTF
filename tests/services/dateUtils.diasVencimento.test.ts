import {
  diferencaEmDias,
  calcularDiasAteVencimento,
  calcularVencimento,
} from '../../src/services/conferences/utils/dateUtils';

/**
 * O bug que motivou estes testes: no PRÓPRIO dia do vencimento a tela
 * anunciava "1 dia vencido". A conta comparava instantes — vencimento fixado
 * ao meio-dia UTC contra o horário atual — e arredondava para baixo, então
 * bastava passar das 9h da manhã para a diferença virar negativa.
 *
 * Anunciar atraso a quem ainda está no prazo é pior que não avisar: convida a
 * ignorar o alerta.
 *
 * Instantes EXPLÍCITOS com offset -03:00 (brt): o resultado não depende do
 * fuso da máquina que roda o teste (vale com TZ=UTC).
 */
const brt = (ano: number, mes: number, dia: number, hora = 0, min = 0, seg = 0): Date =>
  new Date(
    `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}T` +
      `${String(hora).padStart(2, '0')}:${String(min).padStart(2, '0')}:${String(seg).padStart(2, '0')}-03:00`,
  );

describe('diferencaEmDias', () => {
  // Vencimento de 06/2026 = 31/07/2026 (último dia útil do mês seguinte).
  const vencimento = calcularVencimento(2026, 6);

  it('devolve 0 no próprio dia do vencimento, a qualquer hora', () => {
    for (const hora of [0, 9, 12, 18, 23]) {
      const hoje = brt(2026, 7, 31, hora, 30, 0); // 31/07/2026, horário de Brasília
      expect(diferencaEmDias(vencimento, hoje)).toBe(0);
    }
  });

  it('devolve positivo antes do vencimento', () => {
    expect(diferencaEmDias(vencimento, brt(2026, 7, 30, 23, 59))).toBe(1);
    expect(diferencaEmDias(vencimento, brt(2026, 7, 24, 0, 1))).toBe(7);
  });

  it('devolve negativo depois do vencimento', () => {
    expect(diferencaEmDias(vencimento, brt(2026, 8, 1, 0, 1))).toBe(-1);
    expect(diferencaEmDias(vencimento, brt(2026, 8, 5, 18, 0))).toBe(-5);
  });

  it('não depende da hora do dia — a virada é à meia-noite, não ao meio-dia', () => {
    const vespera23h = diferencaEmDias(vencimento, brt(2026, 7, 30, 23, 59, 59));
    const diaSeguinte0h = diferencaEmDias(vencimento, brt(2026, 7, 31, 0, 0, 1));
    expect(vespera23h).toBe(1);
    expect(diaSeguinte0h).toBe(0);
  });
});

describe('calcularDiasAteVencimento', () => {
  it('no dia do vencimento não acusa atraso', () => {
    // 31/07/2026 é sexta-feira: o vencimento de 06/2026 cai nele.
    expect(calcularDiasAteVencimento(2026, 6, brt(2026, 7, 31, 14, 0))).toBe(0);
  });

  it('acusa atraso só a partir do dia seguinte', () => {
    expect(calcularDiasAteVencimento(2026, 6, brt(2026, 8, 1, 0, 5))).toBe(-1);
  });
});
