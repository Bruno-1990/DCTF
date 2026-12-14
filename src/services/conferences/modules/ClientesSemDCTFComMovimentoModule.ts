/**
 * MÓDULO 2: Clientes sem DCTF mas COM Movimento (ou indício de obrigação)
 *
 * Clientes obrigados sem DCTF transmitida na competência (por padrão, a
 * vigente) e que têm INDÍCIO DE OBRIGAÇÃO no mês:
 *  - movimento no SCI (host_dados) NO MESMO MÊS da competência — o fato
 *    gerador da competência X é o movimento de X; ou
 *  - débito declarado na DCTFWeb em alguma das 3 competências anteriores
 *    (debitoRecenteNaDCTF): a FPG do SCI é incompleta, e a própria
 *    declaração recente com débito é prova de fato gerador recorrente.
 *
 * - Movimento é casado pela RAIZ do CNPJ: movimento de filial obriga a DCTF da
 *   matriz.
 * - Dispensados ficam fora (mesma regra do módulo de dispensa).
 * - Cada item informa os tipos de movimento do mês (folha/fiscal/contábil),
 *   as `evidencias` e o `motivo` em texto, e `requerAnalise` com os MESMOS
 *   marcadores dos outros cards (avaliarMarcadores).
 * - Simples Nacional: qualquer movimento do mês põe o cliente aqui. A regra
 *   "Simples: só folha" (simplesSoFolhaQuebraDispensa) vale SÓ para a quebra
 *   da dispensa — não tira ninguém deste card. Simples sem folha e sem débito
 *   recente fica com `requerAnalise` ("a conferir"), nunca pendência firme.
 *
 * Fonte de dados: MySQL (clientes, host_dados, dctf_declaracoes) via baseConferencia.
 */

import {
  BaseConferencia,
  DEPENDENCIAS_MODULOS,
  avaliarMarcadores,
  carregarBaseExigindo,
  clientesSemDeclaracaoNaCompetencia,
  coletaAteOVencimento,
  debitoRecenteNaDCTF,
} from '../dados/baseConferencia';
import {
  Competencia,
  calcularDiasAteVencimento,
  calcularVencimento,
  formatarPeriodo,
} from '../utils/dateUtils';
import type { TiposMovimento } from '../regras/movimento';
import type { StatusVencimento } from './ClientesSemDCTFVigenteModule';

export interface ClienteSemDCTFComMovimento {
  cnpj: string;
  razao_social: string;
  regime_tributario?: string | null;
  cod_emp: number | null;
  competencia_obrigacao: string; // Competência que deveria ter DCTF
  competencia_movimento: string; // Competência do movimento (= mesma da obrigação)
  ano_movimento: number;
  mes_movimento: number;
  tipos_movimento: string[];
  total_movimentacoes: number;
  prazoVencimento: string;
  diasAteVencimento: number;
  possivelObrigacaoEnvio: boolean;
  motivoObrigacao?: string;
  /** Tipos de movimento do mês (todos false quando o indício é só o débito recente). */
  movimentos: TiposMovimento;
  /** Declarou débito na DCTFWeb em alguma das 3 competências anteriores. */
  debitoRecenteNaDCTF: boolean;
  competenciaDebitoRecente: string | null;
  /** Folha recorrente na janela e nenhuma DCTF coletada: omissão firme. */
  movimentoRecorrenteSemDCTF: boolean;
  /** Evidências de obrigação em texto ("folha no SCI", "faturamento (não Simples)", "débito declarado..."). */
  evidencias: string[];
  /** Por que o item está aqui, em texto. */
  motivo: string;
  /** Conferir antes de cobrar (mesmos marcadores dos outros cards). */
  requerAnalise: boolean;
  motivoAnalise: string | null;
  /**
   * Competência vencida e a coleta do e-CAC terminou até o vencimento: a DCTF
   * pode ter sido transmitida no prazo e ainda não coletada → "a conferir".
   * (Mesmo marcador do card da vigente.)
   */
  coletaAteOVencimento: boolean;
  status: StatusVencimento;
  diasParaVencer: number | null;
}

export function calcularClientesSemDCTFComMovimento(
  base: BaseConferencia,
  competencia: Competencia = base.vigente,
): ClienteSemDCTFComMovimento[] {
  const { ano, mes } = competencia;
  const comp = formatarPeriodo(mes, ano);
  const prazo = calcularVencimento(ano, mes).toISOString();
  const diasAteVencimento = calcularDiasAteVencimento(ano, mes, base.hoje);
  const status: StatusVencimento = diasAteVencimento < 0 ? 'vencida' : 'a_vencer';
  const semMovimento: TiposMovimento = { folha: false, fiscal: false, contabil: false };
  const coleta = status === 'vencida' ? coletaAteOVencimento(base, competencia) : false;

  const itens: ClienteSemDCTFComMovimento[] = [];
  for (const x of clientesSemDeclaracaoNaCompetencia(base, competencia)) {
    const { cliente, movimento } = x;
    const debito = debitoRecenteNaDCTF(base, cliente.cnpj, competencia);
    if (movimento === null && !debito) continue;

    const mk = avaliarMarcadores(base, cliente, movimento, competencia);
    itens.push({
      cnpj: cliente.cnpj,
      razao_social: cliente.razao_social,
      regime_tributario: cliente.regime_tributario,
      cod_emp: movimento?.cod_emp ?? null,
      competencia_obrigacao: comp,
      competencia_movimento: comp,
      ano_movimento: ano,
      mes_movimento: mes,
      tipos_movimento: movimento ? Array.from(movimento.relatorios).sort() : [],
      total_movimentacoes: movimento?.total ?? 0,
      prazoVencimento: prazo,
      diasAteVencimento,
      possivelObrigacaoEnvio: true,
      motivoObrigacao: mk.requerAnalise
        ? mk.motivoAnalise!
        : `${mk.motivo.charAt(0).toUpperCase()}${mk.motivo.slice(1)} — obrigação de DCTFWeb na competência ${comp} (IN RFB 2.237/2024).`,
      movimentos: mk.movimentos ?? semMovimento,
      debitoRecenteNaDCTF: mk.debitoRecenteNaDCTF,
      competenciaDebitoRecente: mk.competenciaDebitoRecente,
      movimentoRecorrenteSemDCTF: mk.movimentoRecorrenteSemDCTF,
      evidencias: mk.evidencias,
      motivo: mk.motivo,
      requerAnalise: mk.requerAnalise,
      motivoAnalise: mk.motivoAnalise,
      coletaAteOVencimento: coleta,
      status,
      diasParaVencer: status === 'a_vencer' ? diasAteVencimento : null,
    });
  }
  return itens.sort((a, b) => a.razao_social.localeCompare(b.razao_social) || a.cnpj.localeCompare(b.cnpj));
}

/**
 * Lista clientes sem DCTF mas com movimento no SCI (ou débito recente).
 * @param ano/mes competência (padrão: vigente)
 * @param base base já carregada (opcional). Sem base, carrega e LANÇA erro se
 *   faltar fonte (clientes, declarações ou host_dados) — nunca devolve [] por
 *   falha de carga.
 */
export async function listarClientesSemDCTFComMovimento(
  ano?: number,
  mes?: number,
  base?: BaseConferencia,
): Promise<ClienteSemDCTFComMovimento[]> {
  if (ano !== undefined || mes !== undefined) {
    const anoOk = Number.isInteger(ano) && (ano as number) >= 2000 && (ano as number) <= 2100;
    const mesOk = Number.isInteger(mes) && (mes as number) >= 1 && (mes as number) <= 12;
    if (!anoOk || !mesOk) {
      throw new RangeError(`Competência inválida: mes=${mes}, ano=${ano} (mês 1-12 e ano 2000-2100, os dois juntos).`);
    }
  }
  const b = base ?? (await carregarBaseExigindo(DEPENDENCIAS_MODULOS.clientesSemDCTFComMovimento));
  const competencia = ano && mes ? { ano, mes } : b.vigente;
  return calcularClientesSemDCTFComMovimento(b, competencia);
}
