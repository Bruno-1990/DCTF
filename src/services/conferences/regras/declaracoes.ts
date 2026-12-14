/**
 * Classificação dos registros de dctf_declaracoes (regras puras, sem banco).
 *
 * Tipos que aparecem na coleta do e-CAC: "Original", "Retificadora",
 * "Original sem movimento", "Retificadora sem movimento", "Original zerada",
 * "Retificadora zerada". Situações: "Ativa" e "Em andamento".
 * (A coluna `status` é sempre 'pendente' e não significa nada — não usar.)
 */

export function isRetificadora(tipo: string | null | undefined): boolean {
  return /retificadora/i.test(tipo ?? '');
}

/**
 * Declaração "sem movimento": Original/Retificadora sem movimento e
 * Original/Retificadora zerada. É a que gera a dispensa das competências
 * seguintes (IN RFB 2.237/2024).
 */
export function isSemMovimento(tipo: string | null | undefined): boolean {
  return /sem\s*movimento|zerada/i.test(tipo ?? '');
}

export function isEmAndamento(situacao: string | null | undefined): boolean {
  return /andamento/i.test(situacao ?? '');
}

/**
 * Declaração efetivamente transmitida: tem data de transmissão e não está
 * "Em andamento" (nem cancelada/excluída, se um dia a coleta trouxer isso).
 */
export function isTransmitida(d: { situacao: string | null; data_transmissao: Date | null }): boolean {
  if (!d.data_transmissao) return false;
  return !/andamento|cancel|exclu/i.test(d.situacao ?? '');
}

/**
 * Categoria da declaração (coluna `categoria`, vinda da coleta do e-CAC).
 * Valores vistos no banco: "Geral" (a DCTFWeb mensal), "13º Salário" (anual),
 * "Aferição - CNO ..." (obra). Também existem, no e-CAC, reclamatória
 * trabalhista e espetáculo desportivo.
 *
 * Só a categoria "Geral" é a obrigação MENSAL que as conferências cobram:
 * declaração de outra categoria não cumpre a mensal, não gera dispensa, não
 * entra em "fora do prazo" nem em "em andamento". Categoria vazia (registro
 * antigo, antes da coluna existir) é tratada como "Geral".
 */
export function isCategoriaMensalGeral(categoria: string | null | undefined): boolean {
  const c = (categoria ?? '').trim();
  return c === '' || /^geral$/i.test(c);
}
