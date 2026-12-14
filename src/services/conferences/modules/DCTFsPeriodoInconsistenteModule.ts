/**
 * MÓDULO APOSENTADO: DCTFs com Período de Apuração "Inconsistente"
 *
 * @deprecated Não calcula mais nada — devolve sempre lista vazia.
 *
 * A regra antiga ("DCTF transmitida no mês X deve ser da competência X-1")
 * não tem base legal: entrega em atraso, antecipada ou de competência antiga
 * é perfeitamente válida, e a retificação não depende disso. Com a coleta do
 * e-CAC cheia de transmissões de períodos antigos, o card acusava ~100 falsos
 * positivos. Atraso de verdade já é coberto por "DCTFs fora do prazo".
 *
 * A chave `dctfsPeriodoInconsistente` continua no JSON do summary (lista
 * vazia) só para o frontend atual não quebrar; remover junto com o card.
 */

export interface DCTFPeriodoInconsistente {
  id: string;
  cnpj: string;
  razao_social: string | null;
  periodo_apuracao: string;
  periodo_esperado: string;
  data_transmissao: string;
  situacao: string | null;
  tipo: string | null;
  severidade: 'high' | 'medium' | 'low';
  mensagem: string;
}

/** @deprecated Card aposentado — sempre []. */
export async function listarDCTFsPeriodoInconsistente(): Promise<DCTFPeriodoInconsistente[]> {
  return [];
}
