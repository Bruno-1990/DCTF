/**
 * Base legal e regras de conferência DCTF
 *
 * Centraliza referências à legislação vigente para manutenção e auditoria.
 * Usado pelo ConferenceModulesService e pelos componentes de conferência no
 * frontend.
 *
 * Normas:
 *  - IN RFB 2.237/2024 (alterada pelas IN RFB 2.248/2025, 2.267/2025,
 *    2.319/2026 e 2.325/2026): DCTFWeb — prazo (último dia útil do mês
 *    seguinte), obrigatoriedade de toda PJ (inclusive Simples, imunes e
 *    inativas), "sem movimento" entregue só no primeiro mês sem fato gerador
 *    (art. 6º, § 2º, II) e tributos do Simples Nacional fora da DCTFWeb
 *    (art. 8º, § 4º).
 *  - Lei 10.426/2002, art. 7º: multa por atraso ou falta de entrega.
 *  (A IN RFB 1.787/2018 está revogada; a Lei 10.168/2000 — CIDE — não trata
 *  de DCTF e era citada por engano.)
 */

export interface BaseLegal {
  norma: string;
  descricao: string;
}

export const IN_DCTFWEB =
  'IN RFB 2.237/2024 (alterada pelas IN RFB 2.248/2025, 2.267/2025, 2.319/2026 e 2.325/2026)';
export const LEI_MULTA = 'Lei 10.426/2002, art. 7º';

/** Competência vigente: mês anterior à data atual (regra administrativa RFB). */
export const COMPETENCIA_VIGENTE_DESCRICAO =
  'Competência vigente é o mês anterior à data atual. A DCTF refere-se aos fatos geradores do mês de apuração.';

/** Vencimento: último dia útil do mês seguinte à competência. */
export const VENCIMENTO_NORMA = IN_DCTFWEB;
export const VENCIMENTO_DESCRICAO =
  'O prazo para entrega da DCTFWeb é o último dia útil do mês seguinte ao da competência (sábados, domingos e feriados nacionais não são dias úteis).';

/** Dispensa: "sem movimento" – IN RFB 2.237/2024. */
export const DISPENSA_ORIGINAL_SEM_MOVIMENTO: BaseLegal = {
  norma: 'IN RFB 2.237/2024, art. 6º, § 2º, II',
  descricao:
    'A declaração sem movimento é entregue apenas no primeiro mês sem fato gerador; nas competências seguintes o declarante fica dispensado até que volte a ter movimento.',
};

/**
 * Simples Nacional: tributos apurados no Simples não são declarados na
 * DCTFWeb; a obrigação do optante vem de folha/pró-labore (eSocial),
 * retenções (EFD-Reinf) e CPP do Anexo IV. Fundamenta a opção
 * simplesSoFolhaQuebraDispensa (regras/movimento.ts; LIGADA por padrão, env
 * CONFERENCIA_SIMPLES_SO_FOLHA=false desliga): para o Simples, só folha (FPG)
 * quebra a dispensa do "sem movimento". Confirmada pela base real: 29 de 29
 * Simples com só FISE/FISS/CTB depois de um "sem movimento" entregaram "sem
 * movimento" de novo (0 com débito). A opção NÃO tira ninguém dos cards de
 * pendência: lá o Simples sem folha fica "a conferir" (requerAnalise).
 */
export const SIMPLES_FORA_DA_DCTFWEB: BaseLegal = {
  norma: 'IN RFB 2.237/2024, art. 8º, § 4º',
  descricao:
    'Os tributos apurados no Simples Nacional não são declarados na DCTFWeb; para o optante, a obrigação decorre de folha/pró-labore, retenções e CPP do Anexo IV.',
};

/** Multa por atraso ou falta de entrega. */
export const MULTA_ATRASO: BaseLegal = {
  norma: LEI_MULTA,
  descricao:
    'A entrega da DCTFWeb após o prazo, ou a falta de entrega, sujeita o declarante à multa do art. 7º da Lei 10.426/2002.',
};

/** Base legal por tipo de conferência (para API e frontend). */
export const BASE_LEGAL_SEM_DCTF_VIGENTE: BaseLegal = {
  norma: `${IN_DCTFWEB} e ${LEI_MULTA}`,
  descricao: `Toda pessoa jurídica é obrigada à DCTFWeb, salvo dispensa por "sem movimento". ${VENCIMENTO_DESCRICAO}`,
};

export const BASE_LEGAL_COMPETENCIAS_ANTERIORES: BaseLegal = {
  norma: `${IN_DCTFWEB} e ${LEI_MULTA}`,
  descricao:
    'Competência com prazo vencido sem DCTFWeb transmitida: omissão sujeita à multa do art. 7º da Lei 10.426/2002, salvo dispensa por "sem movimento".',
};

export const BASE_LEGAL_SEM_DCTF_COM_MOVIMENTO: BaseLegal = {
  norma: IN_DCTFWEB,
  descricao:
    'Quando há movimentação na competência, o declarante deve transmitir a DCTFWeb dessa competência até o último dia útil do mês seguinte.',
};

export const BASE_LEGAL_FORA_DO_PRAZO: BaseLegal = MULTA_ATRASO;

/** @deprecated Card "período inconsistente" aposentado (sem base legal). */
export const BASE_LEGAL_PERIODO_INCONSISTENTE: BaseLegal = {
  norma: 'Descontinuado',
  descricao:
    'Conferência descontinuada: transmitir declaração de competência diferente do mês anterior não é, por si, irregularidade. Atrasos aparecem em "fora do prazo".',
};

export const BASE_LEGAL_SEM_MOVIMENTACAO: BaseLegal = {
  norma: 'Informativo',
  descricao:
    'Cliente sem movimentação recente. Verificar se há dispensa (IN RFB 2.237/2024 – sem movimento) ou se deve transmitir DCTFWeb.',
};

export const BASE_LEGAL_HISTORICO_ATRASO: BaseLegal = {
  norma: LEI_MULTA,
  descricao:
    'Histórico de transmissões em atraso. Recomenda-se regularizar e evitar novos atrasos para não incorrer em multas.',
};

export const BASE_LEGAL_EM_ANDAMENTO: BaseLegal = {
  norma: 'Informativo',
  descricao:
    'DCTFs com situação "Em andamento" ainda não foram transmitidas; só aparecem se não houver declaração transmitida para o mesmo período.',
};

export const BASE_LEGAL_DISPENSADOS: BaseLegal = DISPENSA_ORIGINAL_SEM_MOVIMENTO;

/** Recomendações por tipo de conferência ("O que fazer"). */
export function getRecomendacaoSemDCTFVigente(competencia: string, vencimentoFormatado: string): string {
  return `Transmitir DCTFWeb da competência ${competencia} até ${vencimentoFormatado}, ou verificar se há dispensa (IN RFB 2.237/2024 – sem movimento).`;
}

export const RECOMENDACAO_COMPETENCIAS_ANTERIORES =
  'Transmitir a DCTFWeb em atraso o quanto antes (a multa do art. 7º da Lei 10.426/2002 corre por mês-calendário). Se o item estiver sem movimento no SCI, conferir antes se há "sem movimento" transmitido antes da janela da coleta.';

export const RECOMENDACAO_SEM_DCTF_COM_MOVIMENTO =
  'Transmitir a DCTFWeb da competência indicada até o vencimento. Itens marcados "requer análise" (só contábil, ou Simples sem folha) devem ser conferidos antes.';

export const RECOMENDACAO_FORA_DO_PRAZO =
  'Transmissão após o prazo sujeita a multa do art. 7º da Lei 10.426/2002. Acompanhar a notificação de multa e evitar novos atrasos.';

/** @deprecated Card "período inconsistente" aposentado. */
export const RECOMENDACAO_PERIODO_INCONSISTENTE = 'Conferência descontinuada — nenhuma ação.';

export const RECOMENDACAO_SEM_MOVIMENTACAO =
  'Conferir se o cliente está dispensado (já transmitiu "sem movimento") ou se deve enviar DCTFWeb para a competência vigente.';

export const RECOMENDACAO_HISTORICO_ATRASO =
  'Acompanhar prazos e evitar novas transmissões em atraso. Regularizar pendências quando houver.';

export const RECOMENDACAO_EM_ANDAMENTO =
  'Concluir a transmissão das declarações em andamento ou descartá-las no e-CAC.';

export const RECOMENDACAO_DISPENSADOS =
  'Nenhuma ação necessária. Cliente dispensado na competência vigente pela IN RFB 2.237/2024 (sem movimento); a obrigação volta quando houver movimento.';
