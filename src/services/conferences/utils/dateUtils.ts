/**
 * Utilitário ÚNICO de competência e vencimento da DCTFWeb.
 *
 * Toda conta de prazo das conferências passa por aqui — antes havia cópias
 * espalhadas (módulos de conferência, HostDadosObrigacaoService,
 * AdminDashboardConferenceService, ClientesSemDCTFService), cada uma com a sua
 * versão do "último dia útil" e nenhuma considerando feriado.
 *
 * Regras (IN RFB 2.237/2024, alterada pela IN RFB 2.248/2025):
 *  - Competência vigente = mês anterior ao mês corrente.
 *  - Vencimento = último dia ÚTIL do mês seguinte ao da competência. Dia útil
 *    exclui sábado, domingo e feriado nacional.
 *  - A comparação é por DATA no fuso America/Sao_Paulo: transmitir no próprio
 *    dia do vencimento, a qualquer hora, é no prazo. (A versão anterior
 *    comparava o instante da transmissão contra 12:00 UTC do vencimento — toda
 *    transmissão depois das 09:00 do último dia virava "fora do prazo".)
 */

// ---------------------------------------------------------------------------
// Datas civis (dia/mês/ano sem hora) e fuso de São Paulo
// ---------------------------------------------------------------------------

export const FUSO_PADRAO = 'America/Sao_Paulo';

/** Data de calendário, sem hora nem fuso. `mes` vai de 1 a 12. */
export interface DataCivil {
  ano: number;
  mes: number;
  dia: number;
}

const formatadorSaoPaulo = new Intl.DateTimeFormat('en-CA', {
  timeZone: FUSO_PADRAO,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Data de calendário em que o instante cai no fuso de São Paulo. */
export function dataCivilSaoPaulo(instante: Date): DataCivil {
  const partes = formatadorSaoPaulo.formatToParts(instante);
  const pegar = (tipo: string) => Number(partes.find((p) => p.type === tipo)?.value);
  return { ano: pegar('year'), mes: pegar('month'), dia: pegar('day') };
}

/** Número de dias desde a época, para subtrair datas civis sem fuso. */
function diaAbsoluto(d: DataCivil): number {
  return Math.round(Date.UTC(d.ano, d.mes - 1, d.dia) / 86_400_000);
}

/** b - a, em dias de calendário. */
export function diasEntre(a: DataCivil, b: DataCivil): number {
  return diaAbsoluto(b) - diaAbsoluto(a);
}

export function compararDatas(a: DataCivil, b: DataCivil): number {
  return diaAbsoluto(a) - diaAbsoluto(b);
}

export function formatarDataBR(d: DataCivil): string {
  return `${String(d.dia).padStart(2, '0')}/${String(d.mes).padStart(2, '0')}/${d.ano}`;
}

export function formatarDataISO(d: DataCivil): string {
  return `${d.ano}-${String(d.mes).padStart(2, '0')}-${String(d.dia).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// Feriados
// ---------------------------------------------------------------------------

/** Feriados nacionais de data fixa: [mês, dia]. 20/11 é nacional desde a Lei 14.759/2023. */
export const FERIADOS_NACIONAIS_FIXOS: ReadonlyArray<readonly [number, number]> = [
  [1, 1], // Confraternização Universal
  [4, 21], // Tiradentes
  [5, 1], // Dia do Trabalho
  [9, 7], // Independência
  [10, 12], // Nossa Senhora Aparecida
  [11, 2], // Finados
  [11, 15], // Proclamação da República
  [11, 20], // Dia Nacional de Zumbi e da Consciência Negra
  [12, 25], // Natal
];

export interface FeriadoMovelOpcional {
  nome: string;
  ativo: boolean;
  /** Dias de distância do Domingo de Páscoa (negativo = antes). */
  deslocamentosPascoa: number[];
}

/**
 * Datas móveis que NÃO são feriado nacional por lei — são ponto facultativo
 * federal. Ficam DESLIGADAS por padrão: a RFB não prorroga o prazo da DCTFWeb
 * por causa delas. Se algum dia for preciso tratá-las como dia não útil
 * (ex.: orientação do escritório ou da Econet), basta ligar `ativo` aqui.
 * Hoje só a Sexta-feira Santa (Páscoa - 2) entra como feriado móvel.
 */
export const FERIADOS_MOVEIS_OPCIONAIS: FeriadoMovelOpcional[] = [
  { nome: 'Carnaval (segunda e terça)', ativo: false, deslocamentosPascoa: [-48, -47] },
  { nome: 'Corpus Christi', ativo: false, deslocamentosPascoa: [60] },
];

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher, calendário gregoriano). */
export function calcularPascoa(ano: number): DataCivil {
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return { ano, mes, dia };
}

function somarDias(d: DataCivil, dias: number): DataCivil {
  const dt = new Date(Date.UTC(d.ano, d.mes - 1, d.dia + dias));
  return { ano: dt.getUTCFullYear(), mes: dt.getUTCMonth() + 1, dia: dt.getUTCDate() };
}

export function isFeriadoNacional(
  d: DataCivil,
  opcionais: FeriadoMovelOpcional[] = FERIADOS_MOVEIS_OPCIONAIS,
): boolean {
  if (FERIADOS_NACIONAIS_FIXOS.some(([m, dia]) => m === d.mes && dia === d.dia)) return true;
  const pascoa = calcularPascoa(d.ano);
  const deslocamentos = [-2]; // Sexta-feira Santa
  for (const op of opcionais) if (op.ativo) deslocamentos.push(...op.deslocamentosPascoa);
  return deslocamentos.some((desl) => compararDatas(somarDias(pascoa, desl), d) === 0);
}

export function isDiaUtil(d: DataCivil, opcionais: FeriadoMovelOpcional[] = FERIADOS_MOVEIS_OPCIONAIS): boolean {
  const diaSemana = new Date(Date.UTC(d.ano, d.mes - 1, d.dia)).getUTCDay();
  if (diaSemana === 0 || diaSemana === 6) return false;
  return !isFeriadoNacional(d, opcionais);
}

// ---------------------------------------------------------------------------
// Competência e vencimento
// ---------------------------------------------------------------------------

export interface Competencia {
  ano: number;
  mes: number;
}

/** Índice linear do mês (para somar/subtrair competências). */
export function indiceCompetencia(c: Competencia): number {
  return c.ano * 12 + (c.mes - 1);
}

export function competenciaDoIndice(indice: number): Competencia {
  return { ano: Math.floor(indice / 12), mes: (indice % 12) + 1 };
}

/** Competência deslocada `n` meses (negativo = para trás). */
export function deslocarCompetencia(c: Competencia, n: number): Competencia {
  return competenciaDoIndice(indiceCompetencia(c) + n);
}

export function periodoSql(c: Competencia): string {
  return `${c.ano}-${String(c.mes).padStart(2, '0')}`;
}

/**
 * Vencimento como data civil: último dia útil do mês seguinte à competência.
 * Ex.: 12/2026 → último dia útil de janeiro/2027.
 */
export function calcularVencimentoCivil(
  ano: number,
  mes: number,
  opcionais: FeriadoMovelOpcional[] = FERIADOS_MOVEIS_OPCIONAIS,
): DataCivil {
  const seguinte = deslocarCompetencia({ ano, mes }, 1);
  const ultimoDia = new Date(Date.UTC(seguinte.ano, seguinte.mes, 0)).getUTCDate();
  let d: DataCivil = { ano: seguinte.ano, mes: seguinte.mes, dia: ultimoDia };
  while (!isDiaUtil(d, opcionais)) d = somarDias(d, -1);
  return d;
}

/**
 * Vencimento como `Date` (meio-dia UTC do dia do vencimento) — formato mantido
 * por compatibilidade com quem serializa com toISOString(). NÃO compare
 * instantes contra ele: use transmitidaNoPrazo / diferencaEmDias.
 */
export function calcularVencimento(ano: number, mes: number): Date {
  const d = calcularVencimentoCivil(ano, mes);
  return new Date(Date.UTC(d.ano, d.mes - 1, d.dia, 12, 0, 0, 0));
}

/**
 * Competência vigente: mês anterior ao mês corrente em São Paulo.
 */
export function calcularCompetenciaVigente(today: Date = new Date()): {
  mes: number;
  ano: number;
  competencia: string; // MM/YYYY
  periodoSql: string; // YYYY-MM
} {
  const hoje = dataCivilSaoPaulo(today);
  const c = deslocarCompetencia({ ano: hoje.ano, mes: hoje.mes }, -1);
  return {
    mes: c.mes,
    ano: c.ano,
    competencia: formatarPeriodo(c.mes, c.ano),
    periodoSql: periodoSql(c),
  };
}

/**
 * Diferença em dias de calendário entre o dia do vencimento e "hoje".
 * Positivo = ainda falta; 0 = vence hoje; negativo = já venceu.
 *
 * O vencimento é lido nos campos UTC (é assim que calcularVencimento o
 * constrói); "hoje" é a data civil em São Paulo.
 */
export function diferencaEmDias(vencimento: Date, hoje: Date = new Date()): number {
  const venc: DataCivil = {
    ano: vencimento.getUTCFullYear(),
    mes: vencimento.getUTCMonth() + 1,
    dia: vencimento.getUTCDate(),
  };
  return diasEntre(dataCivilSaoPaulo(hoje), venc);
}

/** Dias até o vencimento da competência (negativo se já vencido, 0 se vence hoje). */
export function calcularDiasAteVencimento(ano: number, mes: number, hoje: Date = new Date()): number {
  return diasEntre(dataCivilSaoPaulo(hoje), calcularVencimentoCivil(ano, mes));
}

/**
 * Dias de atraso de uma transmissão (0 ou negativo = no prazo). Compara a
 * DATA da transmissão em São Paulo com o dia do vencimento.
 */
export function calcularDiasAtraso(dataTransmissao: Date, ano: number, mes: number): number {
  return diasEntre(calcularVencimentoCivil(ano, mes), dataCivilSaoPaulo(dataTransmissao));
}

export function transmitidaNoPrazo(dataTransmissao: Date, ano: number, mes: number): boolean {
  return calcularDiasAtraso(dataTransmissao, ano, mes) <= 0;
}

// ---------------------------------------------------------------------------
// Período de apuração (texto)
// ---------------------------------------------------------------------------

/**
 * Parse de período MENSAL (MM/YYYY ou YYYY-MM). Período só com ano ("2021",
 * declaração anual do 13º) devolve null — use parsePeriodoDCTF para tratá-lo.
 */
export function parsePeriodo(periodo: string | null | undefined): { mes: number; ano: number } | null {
  const p = parsePeriodoDCTF(periodo);
  if (!p || p.anual || p.mes === null) return null;
  return { mes: p.mes, ano: p.ano };
}

/**
 * Parse tolerante de qualquer período que aparece em dctf_declaracoes:
 *  - "YYYY-MM" ou "MM/YYYY" → mensal
 *  - "YYYY" → anual (13º salário); `mes` = null
 */
export function parsePeriodoDCTF(
  periodo: string | null | undefined,
): { ano: number; mes: number | null; anual: boolean } | null {
  if (!periodo) return null;
  const p = periodo.trim();
  let m = p.match(/^(\d{2})\/(\d{4})$/);
  if (m) return valida(parseInt(m[2], 10), parseInt(m[1], 10));
  m = p.match(/^(\d{4})-(\d{2})$/);
  if (m) return valida(parseInt(m[1], 10), parseInt(m[2], 10));
  m = p.match(/^(\d{4})$/);
  if (m) return { ano: parseInt(m[1], 10), mes: null, anual: true };
  return null;

  function valida(ano: number, mes: number) {
    return mes >= 1 && mes <= 12 ? { ano, mes, anual: false } : null;
  }
}

/**
 * Formata período para MM/YYYY
 */
export function formatarPeriodo(mes: number, ano: number): string {
  return `${String(mes).padStart(2, '0')}/${ano}`;
}
