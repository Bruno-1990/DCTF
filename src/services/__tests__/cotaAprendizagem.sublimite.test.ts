/**
 * Sublimite de R$ 3.600.000,00 do Simples Nacional (LC 123/2006, arts. 19 e 20;
 * Resolução CGSN 140/2018, art. 12): passou dele, o ICMS e o ISS saem do DAS.
 *
 * Mesma régua do teto de EPP, um degrau abaixo:
 *   excesso até 20% (RBA ≤ R$ 4,32 mi)  → fora do DAS a partir de 1º/jan seguinte
 *   excesso acima de 20% (RBA > R$ 4,32 mi) → fora do DAS a partir do mês
 *                                             seguinte ao excesso
 */
import {
  LIMITE_SUBLIMITE_CENTAVOS,
  LIMITE_SUBLIMITE_20PCT_CENTAVOS,
  avaliarSublimite,
  type MesReceita,
} from '../cotaAprendizagem.rules';

const SIMPLES = 'SIMPLES NACIONAL';

/** Distribui `total` igualmente nos meses 1..ateMes. */
function meses(valoresPorMes: number[]): MesReceita[] {
  return valoresPorMes.map((centavos, i) => ({ mes: i + 1, centavos }));
}

describe('limites do sublimite', () => {
  it('R$ 3,6 mi e 20% acima (R$ 4,32 mi), em centavos', () => {
    expect(LIMITE_SUBLIMITE_CENTAVOS).toBe(360_000_000);
    expect(LIMITE_SUBLIMITE_20PCT_CENTAVOS).toBe(432_000_000);
  });
});

describe('avaliarSublimite', () => {
  it('fora do Simples o sublimite não se aplica', () => {
    const s = avaliarSublimite({
      ano: 2026,
      regimeTributario: 'LUCRO PRESUMIDO',
      rbaaCentavos: 400_000_000,
      mesesAnoCorrente: meses([400_000_000]),
      ateMes: 1,
    });
    expect(s.situacao).toBe('NAO_SE_APLICA');
    expect(s.dataEfeito).toBeNull();
  });

  it('regime vazio também não se aplica (não dá para presumir Simples)', () => {
    const s = avaliarSublimite({
      ano: 2026,
      regimeTributario: null,
      rbaaCentavos: 100_000_00,
      mesesAnoCorrente: meses([100_000_00]),
      ateMes: 1,
    });
    expect(s.situacao).toBe('NAO_SE_APLICA');
  });

  it('dentro do sublimite: informa quanto ainda cabe', () => {
    const s = avaliarSublimite({
      ano: 2026,
      regimeTributario: SIMPLES,
      rbaaCentavos: 200_000_000,
      mesesAnoCorrente: meses([100_000_000, 100_000_000]),
      ateMes: 2,
    });
    expect(s.situacao).toBe('DENTRO');
    expect(s.folgaCentavos).toBe(160_000_000);
    expect(s.dataEfeito).toBeNull();
  });

  it('exatamente R$ 3.600.000,00 ainda é dentro ("superior a")', () => {
    const s = avaliarSublimite({
      ano: 2026,
      regimeTributario: SIMPLES,
      rbaaCentavos: 360_000_000,
      mesesAnoCorrente: meses([360_000_000]),
      ateMes: 1,
    });
    expect(s.situacao).toBe('DENTRO');
    expect(s.folgaCentavos).toBe(0);
  });

  it('passou de R$ 3,6 mi sem passar de R$ 4,32 mi: sai do DAS em 1º de janeiro', () => {
    const s = avaliarSublimite({
      ano: 2026,
      regimeTributario: SIMPLES,
      rbaaCentavos: 300_000_000,
      mesesAnoCorrente: meses([200_000_000, 100_000_000, 100_000_000]),
      ateMes: 3,
    });
    expect(s.situacao).toBe('SAI_EM_JANEIRO');
    expect(s.mesExcesso).toBe(3);
    expect(s.mesExcesso20pct).toBeNull();
    expect(s.dataEfeito).toBe('2027-01-01');
  });

  it('passou de R$ 4,32 mi: sai do DAS no mês seguinte ao excesso', () => {
    const s = avaliarSublimite({
      ano: 2026,
      regimeTributario: SIMPLES,
      rbaaCentavos: 300_000_000,
      mesesAnoCorrente: meses([200_000_000, 200_000_000, 100_000_000]),
      ateMes: 3,
    });
    // fev: 4,0 mi (passou 3,6) · mar: 5,0 mi (passou 4,32)
    expect(s.situacao).toBe('SAIU_NO_ANO');
    expect(s.mesExcesso).toBe(2);
    expect(s.mesExcesso20pct).toBe(3);
    expect(s.dataEfeito).toBe('2026-04-01');
  });

  it('excesso acima de 20% em dezembro rola para 1º de janeiro', () => {
    const s = avaliarSublimite({
      ano: 2026,
      regimeTributario: SIMPLES,
      rbaaCentavos: 300_000_000,
      mesesAnoCorrente: [...meses(Array(11).fill(0)), { mes: 12, centavos: 500_000_000 }],
      ateMes: 12,
    });
    expect(s.situacao).toBe('SAIU_NO_ANO');
    expect(s.dataEfeito).toBe('2027-01-01');
  });

  it('ano anterior acima de R$ 3,6 mi: ICMS/ISS fora do DAS o ano inteiro', () => {
    const s = avaliarSublimite({
      ano: 2026,
      regimeTributario: SIMPLES,
      rbaaCentavos: 400_000_000,
      mesesAnoCorrente: meses([10_000_000]),
      ateMes: 1,
    });
    expect(s.situacao).toBe('FORA_NO_ANO');
    expect(s.dataEfeito).toBe('2026-01-01');
  });

  it('ano anterior acima de R$ 4,8 mi: é o controle do teto de EPP, não do sublimite', () => {
    const s = avaliarSublimite({
      ano: 2026,
      regimeTributario: SIMPLES,
      rbaaCentavos: 500_000_000,
      mesesAnoCorrente: meses([10_000_000]),
      ateMes: 1,
    });
    expect(s.situacao).toBe('NAO_SE_APLICA');
  });

  it('meses faltando e abaixo do sublimite: indeterminado, não "dentro"', () => {
    const s = avaliarSublimite({
      ano: 2026,
      regimeTributario: SIMPLES,
      rbaaCentavos: 100_000_000,
      mesesAnoCorrente: [{ mes: 1, centavos: 10_000_000 }],
      ateMes: 3,
    });
    expect(s.situacao).toBe('INDETERMINADO');
    expect(s.folgaCentavos).toBeNull();
  });

  it('meses faltando mas já acima: o excesso é seguro (a receita só pode ser maior)', () => {
    const s = avaliarSublimite({
      ano: 2026,
      regimeTributario: SIMPLES,
      rbaaCentavos: 100_000_000,
      mesesAnoCorrente: [{ mes: 1, centavos: 370_000_000 }],
      ateMes: 3,
    });
    expect(s.situacao).toBe('SAI_EM_JANEIRO');
  });

  it('sem o ano anterior e abaixo no corrente: indeterminado (pode já estar fora)', () => {
    const s = avaliarSublimite({
      ano: 2026,
      regimeTributario: SIMPLES,
      rbaaCentavos: null,
      mesesAnoCorrente: meses([10_000_000]),
      ateMes: 1,
    });
    expect(s.situacao).toBe('INDETERMINADO');
  });

  it('o resumo cita o ICMS/ISS e a data', () => {
    const s = avaliarSublimite({
      ano: 2026,
      regimeTributario: SIMPLES,
      rbaaCentavos: 300_000_000,
      mesesAnoCorrente: meses([200_000_000, 200_000_000, 100_000_000]),
      ateMes: 3,
    });
    expect(s.resumo).toMatch(/ICMS/);
    expect(s.resumo).toMatch(/ISS/);
    expect(s.resumo).toMatch(/abril/);
  });
});
