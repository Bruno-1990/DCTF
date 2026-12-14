import {
  calcularCompetenciaVigente,
  calcularDiasAtraso,
  calcularDiasAteVencimento,
  calcularPascoa,
  calcularVencimento,
  calcularVencimentoCivil,
  FERIADOS_MOVEIS_OPCIONAIS,
  formatarDataISO,
  isDiaUtil,
  parsePeriodo,
  parsePeriodoDCTF,
  transmitidaNoPrazo,
} from '../../src/services/conferences/utils/dateUtils';

/** Instante a partir de data/hora de Brasília (UTC-3, sem horário de verão desde 2019). */
const brt = (iso: string) => new Date(`${iso}-03:00`);
const venc = (ano: number, mes: number) => formatarDataISO(calcularVencimentoCivil(ano, mes));

describe('vencimento da DCTFWeb (último dia útil do mês seguinte)', () => {
  it('recua do fim de semana: 01/2026 vence na sexta 27/02/2026 (28/02 é sábado)', () => {
    expect(venc(2026, 1)).toBe('2026-02-27');
  });

  it('recua de feriado nacional: Sexta-feira Santa 29/03/2024 + fim de semana → 02/2024 vence em 28/03/2024', () => {
    expect(calcularPascoa(2024)).toEqual({ ano: 2024, mes: 3, dia: 31 });
    expect(isDiaUtil({ ano: 2024, mes: 3, dia: 29 })).toBe(false);
    expect(venc(2024, 2)).toBe('2024-03-28');
  });

  it('feriados fixos não são dia útil (ex.: 20/11 e 25/12)', () => {
    expect(isDiaUtil({ ano: 2026, mes: 11, dia: 20 })).toBe(false); // sexta
    expect(isDiaUtil({ ano: 2026, mes: 12, dia: 25 })).toBe(false); // sexta
    expect(isDiaUtil({ ano: 2026, mes: 11, dia: 19 })).toBe(true);
  });

  it('vira o ano: competência 12/2026 vence no último dia útil de janeiro/2027 (31/01 é domingo)', () => {
    expect(venc(2026, 12)).toBe('2027-01-29');
    expect(calcularVencimento(2026, 12).toISOString().slice(0, 10)).toBe('2027-01-29');
  });

  it('Carnaval e Corpus Christi ficam desligados por padrão, mas são configuráveis', () => {
    // Carnaval 2028: terça 29/02/2028 — último dia de fevereiro.
    expect(venc(2028, 1)).toBe('2028-02-29');
    const ligados = FERIADOS_MOVEIS_OPCIONAIS.map((f) => ({ ...f, ativo: true }));
    expect(formatarDataISO(calcularVencimentoCivil(2028, 1, ligados))).toBe('2028-02-25');
    expect(FERIADOS_MOVEIS_OPCIONAIS.every((f) => !f.ativo)).toBe(true);
  });
});

describe('transmissão no prazo — comparação por DATA em São Paulo', () => {
  // 10/2026 vence na segunda 30/11/2026.
  it('no dia do vencimento, a qualquer hora (até 23h59 BRT), está no prazo', () => {
    for (const hora of ['00:01', '09:30', '15:00', '23:00', '23:59']) {
      const t = brt(`2026-11-30T${hora}:00`);
      expect(transmitidaNoPrazo(t, 2026, 10)).toBe(true);
      expect(calcularDiasAtraso(t, 2026, 10)).toBe(0);
    }
  });

  it('23h BRT do vencimento já é dia seguinte em UTC — e continua no prazo (bug antigo do 12:00 UTC)', () => {
    const t = brt('2026-11-30T23:00:00');
    expect(t.toISOString()).toBe('2026-12-01T02:00:00.000Z');
    expect(transmitidaNoPrazo(t, 2026, 10)).toBe(true);
  });

  it('no dia seguinte ao vencimento está 1 dia atrasada', () => {
    expect(calcularDiasAtraso(brt('2026-12-01T00:05:00'), 2026, 10)).toBe(1);
    expect(transmitidaNoPrazo(brt('2026-12-01T00:05:00'), 2026, 10)).toBe(false);
  });

  it('dias até o vencimento usam o dia de hoje em São Paulo', () => {
    expect(calcularDiasAteVencimento(2026, 10, brt('2026-11-30T23:30:00'))).toBe(0);
    expect(calcularDiasAteVencimento(2026, 10, brt('2026-12-01T08:00:00'))).toBe(-1);
    expect(calcularDiasAteVencimento(2026, 11, brt('2026-12-11T10:00:00'))).toBe(20); // vence 31/12
  });
});

describe('competência vigente', () => {
  it('é o mês anterior, inclusive na virada do ano', () => {
    expect(calcularCompetenciaVigente(brt('2026-12-11T10:00:00')).competencia).toBe('11/2026');
    expect(calcularCompetenciaVigente(brt('2027-01-01T00:30:00'))).toMatchObject({ mes: 12, ano: 2026, periodoSql: '2026-12' });
  });

  it('usa o calendário de São Paulo, não o UTC (31/12 22h BRT ainda é dezembro)', () => {
    expect(calcularCompetenciaVigente(brt('2026-12-31T22:00:00')).competencia).toBe('11/2026');
  });
});

describe('período de apuração', () => {
  it('aceita YYYY-MM e MM/YYYY', () => {
    expect(parsePeriodo('2026-04')).toEqual({ ano: 2026, mes: 4 });
    expect(parsePeriodo('04/2026')).toEqual({ ano: 2026, mes: 4 });
  });

  it('competência anual "2021" (13º) não quebra: parsePeriodoDCTF marca anual e parsePeriodo devolve null', () => {
    expect(parsePeriodoDCTF('2021')).toEqual({ ano: 2021, mes: null, anual: true });
    expect(parsePeriodo('2021')).toBeNull();
    expect(parsePeriodoDCTF('lixo')).toBeNull();
    expect(parsePeriodoDCTF('2026-13')).toBeNull();
  });
});
