/**
 * Totais do painel de conferências (função pura).
 *
 * PARTIÇÃO — cada CNPJ cai em UM grupo só, nesta ordem de prioridade:
 *  1. pendência FIRME (`clientesComPendencia`) = omissas ∪ entreguesComAtraso:
 *      · `omissas`: CNPJs com competência VENCIDA sem DCTF e sem marcador
 *        "a conferir" (vigente com status 'vencida' ou competências
 *        anteriores, sem `requerAnalise`, sem `coletaAteOVencimento`);
 *      · `entreguesComAtraso`: CNPJs com DCTF transmitida fora do prazo
 *        (janela de 12 competências).
 *     Omissas e entreguesComAtraso PODEM se sobrepor (o mesmo cliente pode ter
 *     uma competência omissa e outra entregue com atraso); por isso
 *     `clientesComPendencia` é a UNIÃO deles, sem dupla contagem — e pode ser
 *     menor que omissas + entreguesComAtraso.
 *  2. `pendenciaAConferir`: CNPJs fora da pendência firme com algum item "a
 *     conferir" — item vencido com `requerAnalise`/`coletaAteOVencimento`, ou
 *     item da vigente (a vencer) com `requerAnalise`.
 *  3. `aVencer`: CNPJs fora dos grupos acima com item na vigente ainda no
 *     prazo e SEM `requerAnalise`.
 *  4. `foraDoCadastro`: CNPJs que não estão no cadastro de clientes (grupo
 *     próprio; disjunto dos demais por construção — esses CNPJs nunca estão
 *     nas listas principais).
 * Cliente inativo não entra em nenhum grupo (ver classificarCnpj).
 *
 * Informativos (sem movimentação, em andamento, dispensados) NÃO somam
 * pendência. Cada um é `null` quando o card correspondente (ou a fonte de
 * dados dele) falhou — "indisponível", nunca um zero enganoso.
 *
 * A MESMA classificação por CNPJ (classificarCnpjsConferencia) é usada pelo
 * relatório DCTF (ReportDataFactory): REVISAR = firme, A_CONFERIR = a
 * conferir, A_VENCER = a vencer.
 *
 * DISPONIBILIDADE — se algum card necessário falhou (fonte de dados
 * indisponível), os totais NÃO são calculados: `disponivel: false`,
 * `indisponivelMotivo` e os números em null (ver totaisIndisponiveis).
 */

import { normalizarCNPJ } from '../utils/cnpjUtils';

export interface TotaisConferencia {
  /** false quando algum card necessário falhou: números em null. */
  disponivel: boolean;
  indisponivelMotivo: string | null;
  /** CNPJs com competência vencida sem DCTF (firme). */
  omissas: number | null;
  /** CNPJs com DCTF entregue fora do prazo. */
  entreguesComAtraso: number | null;
  /** omissas ∪ entreguesComAtraso (CNPJs distintos). */
  clientesComPendencia: number | null;
  /** CNPJs só com itens "a conferir" (fora da pendência firme). */
  pendenciaAConferir: number | null;
  /** CNPJs fora do cadastro de clientes com algum item. */
  foraDoCadastro: number | null;
  /** CNPJs só com a vigente ainda no prazo e sem marcador de análise. */
  aVencer: number | null;
  informativos: InformativosConferencia;
}

/** Contagens informativas; null = card/fonte em erro (indisponível). */
export interface InformativosConferencia {
  semMovimentacao: number | null;
  emAndamento: number | null;
  dispensados: number | null;
}

/** Marcadores que tiram um item da pendência firme. Todos opcionais. */
export interface MarcadoresItem {
  cnpj: string;
  requerAnalise?: boolean;
  coletaAteOVencimento?: boolean;
  foraDoCadastro?: boolean;
}

export interface EntradaTotais {
  semDCTFVigente: ReadonlyArray<MarcadoresItem & { status: 'a_vencer' | 'vencida' }>;
  competenciasAnteriores: ReadonlyArray<MarcadoresItem>;
  foraDoPrazo: ReadonlyArray<MarcadoresItem>;
  /** Grupo próprio dos CNPJs fora do cadastro (qualquer ocorrência). */
  foraDoCadastro?: ReadonlyArray<{ cnpj: string }>;
  semMovimentacao: number | null;
  emAndamento: number | null;
  dispensados: number | null;
}

/** Grupo (disjunto) de um CNPJ na partição dos totais. */
export type GrupoConferencia = 'firme' | 'aConferir' | 'aVencer' | 'foraDoCadastro';

export interface ClassificacaoConferencia {
  /** CNPJ normalizado (14 dígitos) → grupo, já com a prioridade aplicada. */
  grupoPorCnpj: Map<string, GrupoConferencia>;
  omissas: Set<string>;
  entreguesComAtraso: Set<string>;
}

/** De que lista o item veio: a regra de grupo depende disso. */
export type OrigemItem = 'vigente' | 'anterior' | 'foraDoPrazo';

/**
 * Grupo de UM item (antes da prioridade entre itens do mesmo CNPJ). Fonte
 * única: usada por classificarCnpjsConferencia (status/totais) e pelo
 * relatório DCTF para escolher a descrição — a descrição nunca contradiz o
 * status.
 *  - fora do cadastro → 'foraDoCadastro';
 *  - DCTF entregue fora do prazo → 'firme';
 *  - vigente ainda no prazo → 'aConferir' se `requerAnalise`, senão 'aVencer';
 *  - competência vencida (vigente vencida ou anterior) → 'aConferir' se
 *    `requerAnalise`/`coletaAteOVencimento`, senão 'firme' (omissa).
 */
export function grupoDoItem(
  i: Omit<MarcadoresItem, 'cnpj'> & { status?: 'a_vencer' | 'vencida' | string },
  origem: OrigemItem,
): GrupoConferencia {
  if (i.foraDoCadastro) return 'foraDoCadastro';
  if (origem === 'foraDoPrazo') return 'firme';
  if (origem === 'vigente' && i.status !== 'vencida') return i.requerAnalise ? 'aConferir' : 'aVencer';
  return i.requerAnalise || i.coletaAteOVencimento ? 'aConferir' : 'firme';
}

/**
 * Classifica cada CNPJ num grupo só (ver PARTIÇÃO acima). Fonte única para
 * os totais do painel e para o status do relatório DCTF.
 */
export function classificarCnpjsConferencia(
  e: Pick<EntradaTotais, 'semDCTFVigente' | 'competenciasAnteriores' | 'foraDoPrazo' | 'foraDoCadastro'>,
): ClassificacaoConferencia {
  const omissas = new Set<string>();
  const atraso = new Set<string>();
  const aConferir = new Set<string>();
  const aVencer = new Set<string>();
  const fora = new Set<string>();
  const norm = (cnpj: string) => normalizarCNPJ(cnpj);

  const sets: Record<GrupoConferencia, Set<string>> = { firme: omissas, aConferir, aVencer, foraDoCadastro: fora };
  const incluir = (i: MarcadoresItem & { status?: string }, origem: OrigemItem) => {
    const n = norm(i.cnpj);
    if (!n) return;
    const g = grupoDoItem(i, origem);
    // firme de "fora do prazo" é entregue com atraso, não omissa
    (g === 'firme' && origem === 'foraDoPrazo' ? atraso : sets[g]).add(n);
  };

  for (const i of e.semDCTFVigente) incluir(i, 'vigente');
  for (const i of e.competenciasAnteriores) incluir(i, 'anterior');
  for (const i of e.foraDoPrazo) incluir(i, 'foraDoPrazo');
  for (const i of e.foraDoCadastro ?? []) {
    const n = norm(i.cnpj);
    if (n) fora.add(n);
  }

  const firmes = new Set<string>([...omissas, ...atraso]);
  for (const n of firmes) {
    aConferir.delete(n);
    aVencer.delete(n);
    fora.delete(n);
  }
  for (const n of aConferir) {
    aVencer.delete(n);
    fora.delete(n);
  }
  for (const n of aVencer) fora.delete(n);

  const grupoPorCnpj = new Map<string, GrupoConferencia>();
  for (const n of fora) grupoPorCnpj.set(n, 'foraDoCadastro');
  for (const n of aVencer) grupoPorCnpj.set(n, 'aVencer');
  for (const n of aConferir) grupoPorCnpj.set(n, 'aConferir');
  for (const n of firmes) grupoPorCnpj.set(n, 'firme');
  return { grupoPorCnpj, omissas, entreguesComAtraso: atraso };
}

/**
 * Item anotado com o grupo dele e o do cliente (CNPJ). O summary manda os dois
 * prontos para o frontend não replicar a regra:
 *  - `grupo`: grupoDoItem do PRÓPRIO item (selo da linha, recorte por grupo);
 *  - `grupoCliente`: grupo do CNPJ após a prioridade entre itens (o que conta
 *    nos totais). null quando os totais estão indisponíveis.
 */
export type ComGrupo<T> = T & { grupo: GrupoConferencia; grupoCliente: GrupoConferencia | null };

/** Anota `grupo`/`grupoCliente` numa lista (cópias rasas; a lista original não muda). */
export function anotarGrupos<T extends Omit<MarcadoresItem, 'cnpj'> & { cnpj: string; status?: string }>(
  itens: readonly T[],
  origem: OrigemItem,
  grupoPorCnpj: ReadonlyMap<string, GrupoConferencia> | null,
): ComGrupo<T>[] {
  return itens.map((i) => {
    const n = normalizarCNPJ(i.cnpj);
    return {
      ...i,
      grupo: grupoDoItem(i, origem),
      grupoCliente: grupoPorCnpj && n ? (grupoPorCnpj.get(n) ?? null) : null,
    };
  });
}

export function calcularTotais(
  e: EntradaTotais,
  classificacao: ClassificacaoConferencia = classificarCnpjsConferencia(e),
): TotaisConferencia {
  const { grupoPorCnpj, omissas, entreguesComAtraso } = classificacao;
  const conta = (g: GrupoConferencia) => {
    let n = 0;
    for (const v of grupoPorCnpj.values()) if (v === g) n++;
    return n;
  };
  return {
    disponivel: true,
    indisponivelMotivo: null,
    omissas: omissas.size,
    entreguesComAtraso: entreguesComAtraso.size,
    clientesComPendencia: conta('firme'),
    pendenciaAConferir: conta('aConferir'),
    foraDoCadastro: conta('foraDoCadastro'),
    aVencer: conta('aVencer'),
    informativos: {
      semMovimentacao: e.semMovimentacao,
      emAndamento: e.emAndamento,
      dispensados: e.dispensados,
    },
  };
}

/** Totais quando algum card necessário falhou: nada de número "firme" calculado sobre dados faltando. */
export function totaisIndisponiveis(motivo: string, informativos: TotaisConferencia['informativos']): TotaisConferencia {
  return {
    disponivel: false,
    indisponivelMotivo: motivo,
    omissas: null,
    entreguesComAtraso: null,
    clientesComPendencia: null,
    pendenciaAConferir: null,
    foraDoCadastro: null,
    aVencer: null,
    informativos,
  };
}
