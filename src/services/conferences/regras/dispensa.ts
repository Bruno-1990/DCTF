/**
 * REGRA DA DISPENSA "SEM MOVIMENTO" (função pura, sem banco)
 *
 * IN RFB 2.237/2024: toda PJ é obrigada à DCTFWeb; a declaração "sem
 * movimento" é entregue só no PRIMEIRO mês sem fato gerador e, a partir daí,
 * a empresa fica dispensada nas competências seguintes até voltar a ter
 * movimento.
 *
 * Uma empresa está DISPENSADA na competência X quando:
 *  1. existe um período P < X cuja declaração vigente (a última transmitida
 *     para P) é do tipo sem movimento — "Original sem movimento", "Original
 *     zerada", "Retificadora sem movimento" ou "Retificadora zerada";
 *  2. não houve movimento no SCI (host_dados) em nenhum mês de (P, X];
 *  3. não há declaração COM movimento transmitida para nenhum período de (P, X).
 * Basta olhar o P mais recente: se a dispensa dele está quebrada, a de
 * qualquer P anterior também está.
 *
 * Períodos anuais ("2021", 13º) e declarações de categoria diferente de
 * "Geral" (aferição de obra/CNO, reclamatória trabalhista, espetáculo
 * desportivo) não geram nem quebram dispensa mensal.
 *
 * "Movimento" segue regras/movimento.ts (movimentoQuebraDispensa):
 *  - LUCRO PRESUMIDO/REAL (e demais): qualquer movimento do SCI (FPG, FISE,
 *    FISS, CTB) quebra a dispensa;
 *  - SIMPLES NACIONAL: só a folha (FPG) quebra — IN RFB 2.237/2024, art. 8º,
 *    § 4º (o tributo do Simples vai no PGDAS-D/DAS, não na DCTFWeb).
 *    Evidência real: depois de um "sem movimento", 29 de 29 Simples com só
 *    FISE/FISS/CTB entregaram "sem movimento" de novo (0 com débito).
 *    Opção simplesSoFolhaQuebraDispensa, LIGADA por padrão (inclusive com
 *    opções `{}`); env CONFERENCIA_SIMPLES_SO_FOLHA=false desliga.
 *
 * Só evidência POSTERIOR ao "sem movimento" quebra a dispensa: débito
 * declarado ANTES dele (ver debitoRecenteNaDCTF em dados/baseConferencia)
 * nunca é usado aqui.
 *
 * Declaração vigente de um período = a última transmitida. Empate na data de
 * transmissão: Retificadora vence Original; persistindo, o maior `id`.
 *
 * LIMITE DA JANELA: dctf_declaracoes só tem a janela da última coleta do
 * e-CAC. Um "sem movimento" transmitido antes dela não aparece aqui — então a
 * regra só reconhece dispensas cuja declaração-base está dentro da janela.
 */

import { Competencia, indiceCompetencia, periodoSql } from '../utils/dateUtils';
import { isCategoriaMensalGeral, isRetificadora, isSemMovimento, isTransmitida } from './declaracoes';
import { movimentoQuebraDispensa, OpcoesMovimento, opcoesMovimentoPadrao } from './movimento';

/** Movimento do mês (opcional): os relatórios só são lidos pelas opções de movimento. */
export interface MovimentoParaDispensa {
  relatorios?: Iterable<string>;
}

export interface DeclaracaoParaDispensa {
  id?: string;
  categoria?: string | null;
  ano: number | null;
  mes: number | null;
  anual?: boolean;
  tipo: string | null;
  situacao: string | null;
  data_transmissao: Date | null;
  periodo_apuracao?: string;
}

/** Ver OpcoesMovimento (ignorarMesSoContabil, simplesSoFolhaQuebraDispensa). */
export type OpcoesDispensa = OpcoesMovimento;

/** Opções padrão (env CONFERENCIA_SIMPLES_SO_FOLHA). */
export const opcoesDispensaPadrao = opcoesMovimentoPadrao;

/** Dados do contribuinte que mudam o que conta como movimento. */
export interface ContextoDispensa {
  simplesNacional?: boolean;
}

/**
 * Desempate determinístico entre duas declarações do MESMO período:
 * > 0 se `a` substitui `b`. Data de transmissão mais recente vence; empate →
 * Retificadora vence Original; persistindo, o maior id.
 */
export function compararVigencia(a: DeclaracaoParaDispensa, b: DeclaracaoParaDispensa): number {
  const ta = a.data_transmissao ? a.data_transmissao.getTime() : -Infinity;
  const tb = b.data_transmissao ? b.data_transmissao.getTime() : -Infinity;
  if (ta !== tb) return ta > tb ? 1 : -1;
  const ra = isRetificadora(a.tipo) ? 1 : 0;
  const rb = isRetificadora(b.tipo) ? 1 : 0;
  if (ra !== rb) return ra - rb;
  return String(a.id ?? '').localeCompare(String(b.id ?? ''));
}

export interface ResultadoDispensa<D extends DeclaracaoParaDispensa = DeclaracaoParaDispensa> {
  dispensado: boolean;
  /** Declaração sem movimento que fundamenta a dispensa (ou a última, se quebrada). */
  declaracaoBase?: D;
  motivo: string;
}

/**
 * @param declaracoes todas as declarações do CNPJ (qualquer período/situação)
 * @param mesesComMovimento chaves 'YYYY-MM' com movimento no SCI (Set ou Map)
 * @param competencia competência a avaliar
 */
export function avaliarDispensa<D extends DeclaracaoParaDispensa>(
  declaracoes: readonly D[],
  mesesComMovimento: ReadonlySet<string> | ReadonlyMap<string, MovimentoParaDispensa | unknown>,
  competencia: Competencia,
  opcoes: OpcoesDispensa = {},
  contexto: ContextoDispensa = {},
): ResultadoDispensa<D> {
  const idxX = indiceCompetencia(competencia);
  const conta = (chave: string): boolean => {
    if (!mesesComMovimento.has(chave)) return false;
    if (!(mesesComMovimento instanceof Map)) return true;
    const mov = mesesComMovimento.get(chave) as MovimentoParaDispensa | undefined;
    return movimentoQuebraDispensa(mov?.relatorios ?? null, !!contexto.simplesNacional, opcoes);
  };

  if (conta(periodoSql(competencia))) {
    return { dispensado: false, motivo: 'Há movimento no SCI na própria competência.' };
  }

  // Declaração vigente (última transmitida) de cada período mensal anterior a X.
  const vigentePorPeriodo = new Map<number, D>();
  for (const d of declaracoes) {
    if (d.anual || d.ano === null || d.mes === null) continue;
    if (!isCategoriaMensalGeral(d.categoria)) continue;
    if (!isTransmitida(d)) continue;
    const idx = indiceCompetencia({ ano: d.ano, mes: d.mes });
    if (idx >= idxX) continue;
    const atual = vigentePorPeriodo.get(idx);
    if (!atual || compararVigencia(d, atual) > 0) {
      vigentePorPeriodo.set(idx, d);
    }
  }

  let idxP = -Infinity;
  let base: D | undefined;
  for (const [idx, d] of vigentePorPeriodo) {
    if (isSemMovimento(d.tipo) && idx > idxP) {
      idxP = idx;
      base = d;
    }
  }
  if (!base) {
    return { dispensado: false, motivo: 'Não há declaração "sem movimento" anterior na janela de dados.' };
  }

  for (const chave of mesesComMovimento.keys()) {
    if (!conta(String(chave))) continue;
    const [a, m] = String(chave).split('-').map(Number);
    const idx = indiceCompetencia({ ano: a, mes: m });
    if (idx > idxP && idx <= idxX) {
      return {
        dispensado: false,
        declaracaoBase: base,
        motivo: `Dispensa quebrada: movimento no SCI em ${String(m).padStart(2, '0')}/${a}.`,
      };
    }
  }

  for (const [idx, d] of vigentePorPeriodo) {
    if (idx > idxP && !isSemMovimento(d.tipo)) {
      return {
        dispensado: false,
        declaracaoBase: base,
        motivo: `Dispensa quebrada: DCTF com movimento transmitida para ${d.periodo_apuracao ?? `${d.mes}/${d.ano}`}.`,
      };
    }
  }

  return {
    dispensado: true,
    declaracaoBase: base,
    motivo: `Dispensado: "${base.tipo}" em ${String(base.mes).padStart(2, '0')}/${base.ano} e sem movimento desde então.`,
  };
}
