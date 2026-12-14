/**
 * MÓDULO: DCTFs Enviadas Fora do Prazo
 *
 * DCTF da competência X vence no último dia útil do mês X+1 (sábados, domingos
 * e feriados nacionais excluídos — ver utils/dateUtils). Fora do prazo é a
 * transmissão cuja DATA, no fuso de São Paulo, é posterior ao dia do
 * vencimento: transmitir no próprio dia, a qualquer hora, é no prazo. (A
 * versão anterior comparava o instante contra 12:00 UTC e marcava como
 * atrasada toda transmissão feita depois das 09:00 do último dia.)
 *
 * - Só as últimas 12 competências (vigente inclusive).
 * - Só declarações TRANSMITIDAS (isTransmitida) da categoria "Geral" (DCTFWeb
 *   mensal); 13º, aferição de obra etc. não geram atraso mensal.
 * - Retificadoras são ignoradas: o prazo é da declaração original.
 * - Um item por CNPJ + período: se houver mais de uma Original para o mesmo
 *   período, vale a PRIMEIRA transmissão (desempate: menor id).
 * - Mesmo filtro de cliente dos outros cards (ativo, matriz, não BAIXADA).
 *   CNPJ fora do cadastro não entra na lista: vai para o grupo `foraDoCadastro`
 *   do summary (ver avaliarDCTFsForaDoPrazo + ForaDoCadastroModule).
 *
 * Base legal da multa: Lei 10.426/2002, art. 7º (ver legislacao-dctf.ts).
 */

import { randomUUID } from 'crypto';
import {
  BaseConferencia,
  DeclaracaoConferencia,
  DEPENDENCIAS_MODULOS,
  carregarBaseExigindo,
  classificarCnpj,
  dentroDasUltimasCompetencias,
} from '../dados/baseConferencia';
import { isRetificadora, isTransmitida } from '../regras/declaracoes';
import {
  calcularDiasAtraso,
  calcularVencimento,
  calcularVencimentoCivil,
  dataCivilSaoPaulo,
  formatarDataBR,
} from '../utils/dateUtils';
import { formatarCNPJ } from '../utils/cnpjUtils';

export interface DCTFForaDoPrazo {
  id: string;
  cnpj: string;
  razao_social: string | null;
  periodo_apuracao: string;
  data_transmissao: string;
  data_vencimento: string;
  dias_atraso: number;
  situacao: string | null;
  tipo: string | null;
  severidade: 'high' | 'medium' | 'low';
  mensagem: string;
  /** CNPJ fora do cadastro de clientes. Nas listas do summary é sempre false (esses vão para `foraDoCadastro`). */
  foraDoCadastro: boolean;
}

/** Todas as ocorrências, inclusive de CNPJ fora do cadastro (marcadas). */
export function avaliarDCTFsForaDoPrazo(base: BaseConferencia): DCTFForaDoPrazo[] {
  // Primeira Original transmitida por CNPJ + período.
  const primeira = new Map<string, DeclaracaoConferencia>();
  for (const d of base.declaracoes) {
    if (!d.mensalGeral || d.ano === null || d.mes === null) continue;
    if (!isTransmitida(d) || isRetificadora(d.tipo)) continue;
    if (!dentroDasUltimasCompetencias(base, d.ano, d.mes)) continue;
    const chave = `${d.cnpj}|${d.ano}-${d.mes}`;
    const atual = primeira.get(chave);
    const t = d.data_transmissao!.getTime();
    const ta = atual?.data_transmissao?.getTime();
    if (!atual || t < ta! || (t === ta && d.id < atual.id)) primeira.set(chave, d);
  }

  const itens: DCTFForaDoPrazo[] = [];
  for (const d of primeira.values()) {
    const { situacao, cliente } = classificarCnpj(base, d.cnpj);
    if (situacao === 'excluido') continue;

    const diasAtraso = calcularDiasAtraso(d.data_transmissao!, d.ano!, d.mes!);
    if (diasAtraso <= 0) continue;

    const severidade: 'high' | 'medium' | 'low' = diasAtraso > 30 ? 'high' : diasAtraso > 10 ? 'medium' : 'low';
    const venc = calcularVencimentoCivil(d.ano!, d.mes!);
    itens.push({
      id: randomUUID(),
      cnpj: formatarCNPJ(d.cnpj),
      razao_social: cliente?.razao_social ?? null,
      periodo_apuracao: d.periodo_apuracao,
      data_transmissao: d.data_transmissao!.toISOString(),
      data_vencimento: calcularVencimento(d.ano!, d.mes!).toISOString(),
      dias_atraso: diasAtraso,
      situacao: d.situacao,
      tipo: d.tipo,
      severidade,
      mensagem: `DCTF enviada com ${diasAtraso} dia${diasAtraso !== 1 ? 's' : ''} de atraso. Prazo: ${formatarDataBR(venc)}, Enviada: ${formatarDataBR(dataCivilSaoPaulo(d.data_transmissao!))}`,
      foraDoCadastro: situacao === 'foraDoCadastro',
    });
  }

  return itens.sort(
    (a, b) => b.dias_atraso - a.dias_atraso || a.cnpj.localeCompare(b.cnpj) || a.periodo_apuracao.localeCompare(b.periodo_apuracao),
  );
}

/** Lista do card: só clientes do cadastro (elegíveis). */
export function calcularDCTFsForaDoPrazo(base: BaseConferencia): DCTFForaDoPrazo[] {
  return avaliarDCTFsForaDoPrazo(base).filter((i) => !i.foraDoCadastro);
}

/**
 * Lista DCTFs enviadas fora do prazo
 */
export async function listarDCTFsForaDoPrazo(base?: BaseConferencia): Promise<DCTFForaDoPrazo[]> {
  return calcularDCTFsForaDoPrazo(base ?? (await carregarBaseExigindo(DEPENDENCIAS_MODULOS.dctfsForaDoPrazo)));
}
