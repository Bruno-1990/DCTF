/**
 * MÓDULO: DCTFs Em Andamento (INFORMATIVO — não soma pendência)
 *
 * Declarações com situação "Em andamento" (rascunho/processamento no e-CAC):
 *  - só das últimas 12 competências;
 *  - some quando já existe declaração transmitida (Ativa) para o mesmo
 *    CNPJ + período — o rascunho é resíduo, a obrigação já foi cumprida;
 *  - só categoria "Geral" (DCTFWeb mensal);
 *  - mesmo filtro de cliente dos outros cards (ativo, matriz, não BAIXADA);
 *    CNPJ fora do cadastro vai para o grupo `foraDoCadastro` do summary;
 *  - a coluna `status` (sempre 'pendente') não é usada.
 *
 * Fonte de dados: MySQL (dctf_declaracoes) via baseConferencia.
 */

import {
  BaseConferencia,
  DEPENDENCIAS_MODULOS,
  carregarBaseExigindo,
  classificarCnpj,
  dentroDasUltimasCompetencias,
  temDeclaracaoTransmitida,
} from '../dados/baseConferencia';
import { isEmAndamento } from '../regras/declaracoes';
import { formatarCNPJ } from '../utils/cnpjUtils';

export interface DCTFEmAndamento {
  id: string;
  cnpj: string;
  razao_social: string | null;
  periodo_apuracao: string;
  situacao: string | null;
  tipo: string | null;
  data_transmissao: string | null;
  /** Sempre true: card informativo. */
  informativo: true;
  /** Nas listas do summary é sempre false (os de fora do cadastro vão para `foraDoCadastro`). */
  foraDoCadastro: boolean;
}

/** Todas as ocorrências, inclusive de CNPJ fora do cadastro (marcadas). */
export function avaliarDCTFsEmAndamento(base: BaseConferencia): DCTFEmAndamento[] {
  return base.declaracoes
    .filter((d) => {
      if (!d.mensalGeral || !isEmAndamento(d.situacao)) return false;
      if (d.ano === null || d.mes === null) return false;
      if (!dentroDasUltimasCompetencias(base, d.ano, d.mes)) return false;
      if (classificarCnpj(base, d.cnpj).situacao === 'excluido') return false;
      return !temDeclaracaoTransmitida(base, d.cnpj, { ano: d.ano, mes: d.mes });
    })
    .sort((a, b) => a.cnpj.localeCompare(b.cnpj) || a.periodo_apuracao.localeCompare(b.periodo_apuracao) || a.id.localeCompare(b.id))
    .map((d) => {
      const cliente = base.clientePorCnpj.get(d.cnpj) ?? null;
      return {
        id: d.id,
        cnpj: formatarCNPJ(d.cnpj),
        razao_social: cliente?.razao_social ?? null,
        periodo_apuracao: d.periodo_apuracao || '—',
        situacao: d.situacao,
        tipo: d.tipo,
        data_transmissao: d.data_transmissao ? d.data_transmissao.toISOString() : null,
        informativo: true as const,
        foraDoCadastro: !cliente,
      };
    });
}

export function calcularDCTFsEmAndamento(base: BaseConferencia): DCTFEmAndamento[] {
  return avaliarDCTFsEmAndamento(base).filter((i) => !i.foraDoCadastro);
}

/**
 * Lista as DCTFs "Em andamento" ainda sem declaração transmitida no período.
 */
export async function listarDCTFsEmAndamento(base?: BaseConferencia): Promise<DCTFEmAndamento[]> {
  return calcularDCTFsEmAndamento(base ?? (await carregarBaseExigindo(DEPENDENCIAS_MODULOS.dctfsEmAndamento)));
}
