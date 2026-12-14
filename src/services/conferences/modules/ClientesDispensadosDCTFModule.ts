/**
 * MÓDULO: Clientes Dispensados de Transmitir DCTF (INFORMATIVO)
 *
 * Empresas dispensadas na competência vigente pela regra do "sem movimento"
 * (IN RFB 2.237/2024): transmitiram declaração sem movimento — Original/
 * Retificadora sem movimento ou Original/Retificadora zerada — num período
 * anterior e não voltaram a ter movimento (SCI) nem DCTF com movimento desde
 * então. A regra em si está em regras/dispensa.ts e é a MESMA usada para
 * excluir dispensados dos cards de pendência.
 *
 * Sem N+1: tudo sai da base carregada de uma vez (dados/baseConferencia.ts).
 * Períodos só com ano ("2021", anual do 13º) são ignorados pela regra.
 *
 * Limite: só enxerga "sem movimento" transmitido dentro da janela da coleta
 * do e-CAC (dctf_declaracoes não é histórico acumulado).
 *
 * Mesmo filtro de cliente dos outros cards (ativo, matriz, não BAIXADA). CNPJ
 * fora do cadastro não entra na lista: vai para o grupo `foraDoCadastro` do
 * summary.
 */

import { randomUUID } from 'crypto';
import { BASE_LEGAL_DISPENSADOS } from '../legislacao-dctf';
import {
  BaseConferencia,
  avaliarDispensaNaBase,
  DEPENDENCIAS_MODULOS,
  carregarBaseExigindo,
  classificarCnpj,
  temDeclaracaoTransmitida,
} from '../dados/baseConferencia';
import { formatarPeriodo } from '../utils/dateUtils';
import { formatarCNPJ } from '../utils/cnpjUtils';

export interface ClienteDispensadoDCTF {
  id: string;
  cnpj: string;
  razao_social: string;
  periodo_original_sem_movimento: string; // Período da declaração sem movimento que gera a dispensa
  data_transmissao_original: string; // Data de transmissão dessa declaração
  competencia_vigente: string; // Competência atual (mês anterior)
  tem_movimentacao_atual: boolean; // Se tem movimentação na competência vigente
  mensagem: string;
  /** Tipo da declaração que gerou a dispensa (ex.: "Original sem movimento", "Original zerada"). */
  tipo_declaracao_sem_movimento: string | null;
  /** Sempre true: card informativo. */
  informativo: true;
  /** CNPJ fora do cadastro. Nas listas do summary é sempre false (esses vão para `foraDoCadastro`). */
  foraDoCadastro: boolean;
}

/** Todas as ocorrências, inclusive de CNPJ fora do cadastro (marcadas). */
export function avaliarClientesDispensadosDCTF(base: BaseConferencia): ClienteDispensadoDCTF[] {
  const competencia = formatarPeriodo(base.vigente.mes, base.vigente.ano);
  const itens: ClienteDispensadoDCTF[] = [];

  for (const cnpj of base.declaracoesPorCnpj.keys()) {
    const { situacao, cliente } = classificarCnpj(base, cnpj);
    if (situacao === 'excluido') continue;
    if (temDeclaracaoTransmitida(base, cnpj, base.vigente)) continue;

    const r = avaliarDispensaNaBase(base, cnpj, base.vigente);
    if (!r.dispensado || !r.declaracaoBase) continue;
    const decl = r.declaracaoBase;

    itens.push({
      id: randomUUID(),
      cnpj: formatarCNPJ(cnpj),
      razao_social: cliente?.razao_social ?? '',
      periodo_original_sem_movimento: decl.periodo_apuracao,
      data_transmissao_original: decl.data_transmissao ? decl.data_transmissao.toISOString() : '',
      competencia_vigente: competencia,
      tem_movimentacao_atual: false,
      mensagem: `Cliente dispensado de transmitir DCTF para ${competencia}. Transmitiu "${decl.tipo}" em ${decl.periodo_apuracao} e não teve movimentação desde então (${BASE_LEGAL_DISPENSADOS.norma}).`,
      tipo_declaracao_sem_movimento: decl.tipo,
      informativo: true,
      foraDoCadastro: !cliente,
    });
  }

  return itens.sort((a, b) => a.razao_social.localeCompare(b.razao_social) || a.cnpj.localeCompare(b.cnpj));
}

export function calcularClientesDispensadosDCTF(base: BaseConferencia): ClienteDispensadoDCTF[] {
  return avaliarClientesDispensadosDCTF(base).filter((i) => !i.foraDoCadastro);
}

/**
 * Lista clientes dispensados de transmitir DCTF na competência vigente
 */
export async function listarClientesDispensadosDCTF(base?: BaseConferencia): Promise<ClienteDispensadoDCTF[]> {
  return calcularClientesDispensadosDCTF(base ?? (await carregarBaseExigindo(DEPENDENCIAS_MODULOS.clientesDispensadosDCTF)));
}
