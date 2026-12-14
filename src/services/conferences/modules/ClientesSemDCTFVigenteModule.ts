/**
 * MÓDULO 1: Clientes sem DCTF na Competência Vigente
 *
 * Lista os clientes obrigados que NÃO têm DCTF TRANSMITIDA para a competência
 * vigente (mês anterior ao atual):
 *  - ativos, matriz, situação cadastral diferente de BAIXADA;
 *  - "tem DCTF" = declaração efetivamente transmitida, de qualquer tipo
 *    (Original, Retificadora, sem movimento, zerada). 'Em andamento' NÃO conta;
 *  - dispensados pela regra do "sem movimento" (IN RFB 2.237/2024) ficam fora —
 *    ver regras/dispensa.ts.
 * Cada item diz se a competência está 'a_vencer' (com diasParaVencer) ou
 * 'vencida', e traz os MESMOS marcadores do card de competências anteriores
 * (semMovimentoNoSCI, semDeclaracaoNaJanela, debitoRecenteNaDCTF,
 * movimentoRecorrenteSemDCTF, evidencias/motivo, requerAnalise/motivoAnalise)
 * — ver avaliarMarcadores em dados/baseConferencia. `coletaAteOVencimento`
 * só é calculado com a competência já vencida (antes disso é sempre false).
 *
 * Fonte de dados: MySQL (clientes, dctf_declaracoes, host_dados) via baseConferencia.
 */

import { randomUUID } from 'crypto';
import {
  BaseConferencia,
  DEPENDENCIAS_MODULOS,
  avaliarMarcadores,
  carregarBaseExigindo,
  clientesSemDeclaracaoNaCompetencia,
  coletaAteOVencimento,
} from '../dados/baseConferencia';
import type { TiposMovimento } from '../regras/movimento';
import {
  calcularDiasAteVencimento,
  calcularVencimento,
  formatarPeriodo,
} from '../utils/dateUtils';

export type StatusVencimento = 'a_vencer' | 'vencida';

export interface ClienteSemDCTFVigente {
  id: string;
  cnpj: string;
  razao_social: string;
  /** Regime tributário do cliente (informativo). */
  regime_tributario?: string | null;
  competencia_vigente: string;
  vencimento: string;
  /** Dias até o vencimento (negativo se já vencido). */
  diasAteVencimento: number;
  severidade: 'high' | 'medium' | 'low';
  mensagem: string;
  /** 'a_vencer' enquanto o prazo não passou; 'vencida' depois. */
  status: StatusVencimento;
  /** Dias que faltam (0 = vence hoje); null quando vencida. */
  diasParaVencer: number | null;
  /** Tipos de movimento do SCI no mês (null = sem movimento registrado). */
  movimentos: TiposMovimento | null;
  /** Sem movimento no SCI no mês: pode ser dispensa por "sem movimento" anterior à janela. */
  semMovimentoNoSCI: boolean;
  /** Nenhuma declaração deste CNPJ na janela da coleta do e-CAC. */
  semDeclaracaoNaJanela: boolean;
  /** A coleta do e-CAC terminou até o vencimento: transmissões posteriores podem faltar. Só com status 'vencida'. */
  coletaAteOVencimento: boolean;
  /** Declarou débito na DCTFWeb em alguma das 3 competências anteriores. */
  debitoRecenteNaDCTF: boolean;
  competenciaDebitoRecente: string | null;
  /** Folha recorrente na janela e nenhuma DCTF coletada: omissão firme. */
  movimentoRecorrenteSemDCTF: boolean;
  /** Evidências de obrigação em texto ("folha no SCI", "débito declarado nas últimas competências"...). */
  evidencias: string[];
  /** Por que o item está aqui, em texto. */
  motivo: string;
  /** Conferir antes de cobrar: sem movimento no SCI, só CTB, Simples sem folha ou sem declaração na janela. */
  requerAnalise: boolean;
  motivoAnalise: string | null;
}

export function calcularClientesSemDCTFVigente(base: BaseConferencia): ClienteSemDCTFVigente[] {
  const { ano, mes } = base.vigente;
  const competencia = formatarPeriodo(mes, ano);
  const vencimento = calcularVencimento(ano, mes);
  const diasAteVencimento = calcularDiasAteVencimento(ano, mes, base.hoje);
  const status: StatusVencimento = diasAteVencimento < 0 ? 'vencida' : 'a_vencer';
  const severidade: 'high' | 'medium' = diasAteVencimento <= 5 ? 'high' : 'medium';
  // Só faz sentido depois do vencimento: antes dele nada pode estar "faltando na coleta".
  const coleta = status === 'vencida' ? coletaAteOVencimento(base, base.vigente) : false;

  return clientesSemDeclaracaoNaCompetencia(base, base.vigente).map(({ cliente, movimento }) => {
    const mk = avaliarMarcadores(base, cliente, movimento, base.vigente);
    return {
    id: randomUUID(),
    cnpj: cliente.cnpj,
    razao_social: cliente.razao_social,
    regime_tributario: cliente.regime_tributario,
    competencia_vigente: competencia,
    vencimento: vencimento.toISOString(),
    diasAteVencimento,
    severidade,
    mensagem:
      status === 'vencida'
        ? `Cliente sem DCTF transmitida na competência ${competencia} — prazo vencido.`
        : `Cliente sem DCTF transmitida na competência ${competencia}. Prazo em ${diasAteVencimento} dia(s).`,
    status,
    diasParaVencer: status === 'a_vencer' ? diasAteVencimento : null,
    movimentos: mk.movimentos,
    semMovimentoNoSCI: mk.semMovimentoNoSCI,
    semDeclaracaoNaJanela: mk.semDeclaracaoNaJanela,
    coletaAteOVencimento: coleta,
    debitoRecenteNaDCTF: mk.debitoRecenteNaDCTF,
    competenciaDebitoRecente: mk.competenciaDebitoRecente,
    movimentoRecorrenteSemDCTF: mk.movimentoRecorrenteSemDCTF,
    evidencias: mk.evidencias,
    motivo: mk.motivo,
    requerAnalise: mk.requerAnalise,
    motivoAnalise: mk.motivoAnalise,
    };
  });
}

/**
 * Lista clientes sem DCTF na competência vigente.
 * @param base base já carregada (o summary carrega uma vez para todos os módulos).
 *   Sem base, carrega e LANÇA erro se faltar fonte (nunca devolve [] por falha de carga).
 */
export async function listarClientesSemDCTFVigente(base?: BaseConferencia): Promise<ClienteSemDCTFVigente[]> {
  return calcularClientesSemDCTFVigente(base ?? (await carregarBaseExigindo(DEPENDENCIAS_MODULOS.clientesSemDCTFVigente)));
}
