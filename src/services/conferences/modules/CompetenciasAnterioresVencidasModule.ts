/**
 * MÓDULO: Competências Anteriores Vencidas sem DCTF
 *
 * Para cada competência ANTERIOR à vigente cujo prazo já venceu (até 12),
 * lista os clientes ativos, matriz, não BAIXADA, sem DCTF transmitida naquele
 * período e não dispensados naquele período (regra do "sem movimento").
 * Uma linha por cliente × competência.
 *
 * JANELA DOS DADOS: dctf_declaracoes só guarda a janela da última coleta do
 * e-CAC (a rotina mensal esvazia e re-sincroniza a tabela). Só avaliamos
 * competências a partir de `base.inicioJanela` — a primeira cujo prazo inteiro
 * está coberto pela coleta. Antes disso, "não achei declaração" não significa
 * omissão, e o módulo não acusa nada.
 *
 * Também por causa da janela, uma dispensa cuja declaração "sem movimento"
 * foi transmitida ANTES da janela não é visível. Quando o SCI não mostra
 * movimento no mês, o item sai com `semMovimentoNoSCI: true` — sinal de que
 * pode ser dispensa antiga, a conferir antes de cobrar.
 */

import { randomUUID } from 'crypto';
import {
  BaseConferencia,
  DEPENDENCIAS_MODULOS,
  avaliarMarcadores,
  carregarBaseExigindo,
  clientesSemDeclaracaoNaCompetencia,
  coletaAteOVencimento as coletaTerminouAteOVencimento,
} from '../dados/baseConferencia';
import {
  Competencia,
  calcularDiasAteVencimento,
  calcularVencimento,
  calcularVencimentoCivil,
  deslocarCompetencia,
  formatarDataBR,
  formatarPeriodo,
  indiceCompetencia,
  periodoSql,
} from '../utils/dateUtils';
import type { TiposMovimento } from '../regras/movimento';

export interface CompetenciaAnteriorVencida {
  id: string;
  cnpj: string;
  razao_social: string;
  regime_tributario: string | null;
  competencia: string; // MM/YYYY
  periodo_apuracao: string; // YYYY-MM
  vencimento: string; // ISO
  diasAtraso: number;
  severidade: 'high' | 'medium' | 'low';
  /** Tipos de movimento do SCI no mês (null = sem movimento registrado). */
  movimentos: TiposMovimento | null;
  /** Sem movimento no SCI no mês: pode ser dispensa por "sem movimento" anterior à janela. */
  semMovimentoNoSCI: boolean;
  /**
   * A transmissão mais recente coletada (fim da janela) é do dia do vencimento
   * ou anterior: transmissões feitas depois dela, ainda no prazo, podem faltar.
   */
  coletaAteOVencimento: boolean;
  /** O CNPJ não tem NENHUMA declaração na janela da coleta (dispensa antiga ou CNPJ fora da coleta?). */
  semDeclaracaoNaJanela: boolean;
  /** Declarou débito na DCTFWeb em alguma das 3 competências anteriores a esta. */
  debitoRecenteNaDCTF: boolean;
  competenciaDebitoRecente: string | null;
  /** Folha recorrente na janela e nenhuma DCTF coletada: omissão firme (verificar procuração/e-CAC). */
  movimentoRecorrenteSemDCTF: boolean;
  /** Evidências de obrigação em texto. */
  evidencias: string[];
  /** Por que o item está aqui, em texto. */
  motivo: string;
  /** Conferir antes de cobrar: sem movimento no SCI, só CTB, Simples sem folha ou sem declaração na janela. */
  requerAnalise: boolean;
  motivoAnalise: string | null;
  mensagem: string;
}

/** Competências anteriores à vigente, vencidas e dentro da janela dos dados (até `limite`). */
export function competenciasAnterioresAvaliaveis(base: BaseConferencia, limite = 12): Competencia[] {
  if (!base.inicioJanela) return [];
  const inicio = indiceCompetencia(base.inicioJanela);
  const lista: Competencia[] = [];
  for (let k = 1; k <= limite; k++) {
    const c = deslocarCompetencia(base.vigente, -k);
    if (indiceCompetencia(c) < inicio) break;
    if (calcularDiasAteVencimento(c.ano, c.mes, base.hoje) >= 0) continue; // ainda no prazo
    lista.push(c);
  }
  return lista;
}

export function calcularCompetenciasAnterioresVencidas(base: BaseConferencia): CompetenciaAnteriorVencida[] {
  const itens: CompetenciaAnteriorVencida[] = [];

  for (const c of competenciasAnterioresAvaliaveis(base)) {
    const competencia = formatarPeriodo(c.mes, c.ano);
    const vencCivil = calcularVencimentoCivil(c.ano, c.mes);
    const vencimento = calcularVencimento(c.ano, c.mes);
    const diasAtraso = -calcularDiasAteVencimento(c.ano, c.mes, base.hoje);
    const coletaAteOVencimento = coletaTerminouAteOVencimento(base, c);
    const severidade: 'high' | 'medium' = diasAtraso > 30 ? 'high' : 'medium';

    for (const { cliente, movimento } of clientesSemDeclaracaoNaCompetencia(base, c)) {
      const mk = avaliarMarcadores(base, cliente, movimento, c);
      itens.push({
        id: randomUUID(),
        cnpj: cliente.cnpj,
        razao_social: cliente.razao_social,
        regime_tributario: cliente.regime_tributario,
        competencia,
        periodo_apuracao: periodoSql(c),
        vencimento: vencimento.toISOString(),
        diasAtraso,
        severidade,
        movimentos: mk.movimentos,
        semMovimentoNoSCI: mk.semMovimentoNoSCI,
        coletaAteOVencimento,
        semDeclaracaoNaJanela: mk.semDeclaracaoNaJanela,
        debitoRecenteNaDCTF: mk.debitoRecenteNaDCTF,
        competenciaDebitoRecente: mk.competenciaDebitoRecente,
        movimentoRecorrenteSemDCTF: mk.movimentoRecorrenteSemDCTF,
        evidencias: mk.evidencias,
        motivo: mk.motivo,
        requerAnalise: mk.requerAnalise,
        motivoAnalise: mk.motivoAnalise,
        mensagem:
          `Sem DCTF transmitida na competência ${competencia} (venceu em ${formatarDataBR(vencCivil)}, ${diasAtraso} dia(s) de atraso).` +
          (mk.movimentoRecorrenteSemDCTF
            ? ` Folha recorrente no SCI e nenhuma DCTF na coleta: ${mk.motivo}.`
            : movimento || mk.debitoRecenteNaDCTF
              ? ''
              : ' Sem movimento no SCI no mês: conferir se há "sem movimento" anterior à janela da coleta.'),
      });
    }
  }
  return itens;
}

export async function listarCompetenciasAnterioresVencidas(base?: BaseConferencia): Promise<CompetenciaAnteriorVencida[]> {
  return calcularCompetenciasAnterioresVencidas(
    base ?? (await carregarBaseExigindo(DEPENDENCIAS_MODULOS.competenciasAnterioresVencidas)),
  );
}
