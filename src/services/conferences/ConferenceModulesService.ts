/**
 * SERVIÇO PRINCIPAL DE CONFERÊNCIAS - ESTRUTURA MODULAR
 *
 * Carrega a base de dados UMA vez (dados/baseConferencia.ts — 4 SELECTs) e
 * roda cada módulo sobre ela. Falha de um módulo não derruba os outros: a
 * lista dele sai vazia e o erro vai em `erros` (antes virava [] em silêncio).
 *
 * Falha de CARGA: cada fonte (clientes, declarações, host_dados) é lida à
 * parte. Fonte indisponível → erro `carga:<fonte>` em `erros`, e os módulos
 * que DEPENDEM dela (DEPENDENCIAS_MODULOS) saem vazios com erro próprio. Sem
 * host_dados não há como confirmar dispensa nem movimento: os cards de
 * pendência (vigente, anteriores, dispensados, fora do cadastro) também saem
 * vazios, e os `totais` ficam indisponíveis (números em null) — nunca um zero
 * que pareça "sem pendência".
 *
 * Compatibilidade: as chaves antigas do JSON continuam (inclusive
 * `estatisticas.totalIssues` e `dctfsPeriodoInconsistente`, aposentado e
 * sempre vazio). O que é novo vem em chaves novas: `competenciasAnterioresVencidas`,
 * `totais`, `erros`, `dadosAtualizadosEm`, `janelaDados`, `foraDoCadastro`, `regras`,
 * `alertasCadastro`. Os itens de vigente, com movimento, competências
 * anteriores e fora do prazo trazem também `grupo` (grupoDoItem do item) e
 * `grupoCliente` (grupo do CNPJ nos totais; null se indisponíveis).
 */

import { listarClientesSemDCTFVigente, ClienteSemDCTFVigente } from './modules/ClientesSemDCTFVigenteModule';
import { listarClientesSemDCTFComMovimento, ClienteSemDCTFComMovimento } from './modules/ClientesSemDCTFComMovimentoModule';
import { listarDCTFsForaDoPrazo, DCTFForaDoPrazo } from './modules/DCTFsForaDoPrazoModule';
import type { DCTFPeriodoInconsistente } from './modules/DCTFsPeriodoInconsistenteModule';
import { listarClientesSemMovimentacao, ClienteSemMovimentacao } from './modules/ClientesSemMovimentacaoModule';
import { listarDCTFsEmAndamento, DCTFEmAndamento } from './modules/ClientesEmAndamentoModule';
import { listarClientesDispensadosDCTF, ClienteDispensadoDCTF } from './modules/ClientesDispensadosDCTFModule';
import {
  listarCompetenciasAnterioresVencidas,
  CompetenciaAnteriorVencida,
} from './modules/CompetenciasAnterioresVencidasModule';
import {
  calcularForaDoCadastro,
  calcularMatrizesNaoCadastradas,
  CnpjForaDoCadastro,
  MatrizNaoCadastrada,
} from './modules/ForaDoCadastroModule';
import { carregarBaseConferencia, DEPENDENCIAS_MODULOS, FonteBase, ModuloConferencia } from './dados/baseConferencia';
import {
  anotarGrupos,
  calcularTotais,
  classificarCnpjsConferencia,
  ComGrupo,
  TotaisConferencia,
  totaisIndisponiveis,
} from './regras/totais';
import { simplesSoFolhaLigada } from './regras/movimento';
import type { BaseLegal } from './legislacao-dctf';
import {
  BASE_LEGAL_SEM_DCTF_VIGENTE,
  BASE_LEGAL_SEM_DCTF_COM_MOVIMENTO,
  BASE_LEGAL_FORA_DO_PRAZO,
  BASE_LEGAL_PERIODO_INCONSISTENTE,
  BASE_LEGAL_SEM_MOVIMENTACAO,
  BASE_LEGAL_EM_ANDAMENTO,
  BASE_LEGAL_DISPENSADOS,
  BASE_LEGAL_COMPETENCIAS_ANTERIORES,
  getRecomendacaoSemDCTFVigente,
  RECOMENDACAO_SEM_DCTF_COM_MOVIMENTO,
  RECOMENDACAO_FORA_DO_PRAZO,
  RECOMENDACAO_PERIODO_INCONSISTENTE,
  RECOMENDACAO_SEM_MOVIMENTACAO,
  RECOMENDACAO_EM_ANDAMENTO,
  RECOMENDACAO_DISPENSADOS,
  RECOMENDACAO_COMPETENCIAS_ANTERIORES,
} from './legislacao-dctf';
import { calcularVencimentoCivil, formatarDataBR, formatarPeriodo } from './utils/dateUtils';

export interface ModuloMeta {
  baseLegal?: BaseLegal;
  recomendacao?: string;
  /** Card informativo: não soma pendência. */
  informativo?: boolean;
  /** Card aposentado: mantido só por compatibilidade. */
  deprecated?: boolean;
}

export interface ErroModulo {
  modulo: string;
  mensagem: string;
}

export interface ConferenceSummary {
  generatedAt: string;
  competenciaVigente: {
    mes: number;
    ano: number;
    competencia: string; // MM/YYYY
  };
  modulos: {
    clientesSemDCTFVigente: ComGrupo<ClienteSemDCTFVigente>[];
    clientesSemDCTFComMovimento: ComGrupo<ClienteSemDCTFComMovimento>[];
    dctfsForaDoPrazo: ComGrupo<DCTFForaDoPrazo>[];
    /** @deprecated Card aposentado — sempre []. Mantido para o frontend atual não quebrar. */
    dctfsPeriodoInconsistente: DCTFPeriodoInconsistente[];
    clientesSemMovimentacao: ClienteSemMovimentacao[];
    dctfsEmAndamento: DCTFEmAndamento[];
    clientesDispensadosDCTF: ClienteDispensadoDCTF[];
    /** NOVO: competências anteriores (já vencidas, dentro da janela dos dados) sem DCTF. */
    competenciasAnterioresVencidas: ComGrupo<CompetenciaAnteriorVencida>[];
  };
  /** Base legal e recomendação por módulo, para exibição no frontend. */
  modulosMeta: {
    clientesSemDCTFVigente: ModuloMeta;
    clientesSemDCTFComMovimento: ModuloMeta;
    dctfsForaDoPrazo: ModuloMeta;
    dctfsPeriodoInconsistente: ModuloMeta;
    clientesSemMovimentacao: ModuloMeta;
    dctfsEmAndamento: ModuloMeta;
    clientesDispensadosDCTF: ModuloMeta;
    competenciasAnterioresVencidas: ModuloMeta;
  };
  estatisticas: {
    totalClientesSemDCTFVigente: number;
    totalClientesSemDCTFComMovimento: number;
    totalDCTFsForaDoPrazo: number;
    /** @deprecated sempre 0 */
    totalDCTFsPeriodoInconsistente: number;
    totalClientesSemMovimentacao: number;
    totalDCTFsEmAndamento: number;
    totalClientesDispensadosDCTF: number;
    totalCompetenciasAnterioresVencidas: number;
    /**
     * @deprecated Soma antiga dos cards (conta o mesmo cliente várias vezes e
     * mistura informativos). Mantida por compatibilidade; use `totais`.
     */
    totalIssues: number;
  };
  /** Totais novos: CNPJs distintos em grupos disjuntos (ver regras/totais.ts); informativos à parte. */
  totais: TotaisConferencia;
  /** NOVO: CNPJs fora do cadastro de clientes, agrupados, com os tipos de ocorrência. */
  foraDoCadastro: CnpjForaDoCadastro[];
  /** Alertas de cadastro (informativos, não somam pendência). */
  alertasCadastro: {
    /** Matrizes (0001) com DCTF coletada, fora do cadastro, com filial ATIVA cadastrada. null = indisponível. */
    matrizesNaoCadastradas: MatrizNaoCadastrada[] | null;
  };
  /** Módulos (ou fontes de dados, `carga:<fonte>`) que falharam. */
  erros: ErroModulo[];
  dadosAtualizadosEm: {
    /** Fim da janela coletada do e-CAC: transmissão mais recente em dctf_declaracoes (ISO). */
    declaracoes: string | null;
    /** Horário da última gravação do sync de dctf_declaracoes (ISO). */
    declaracoesSync: string | null;
    /** Última gravação em host_dados (ISO). */
    hostDados: string | null;
  };
  /** Janela coberta por dctf_declaracoes (a tabela não é histórico acumulado). */
  janelaDados: {
    primeiraTransmissao: string | null;
    /** Transmissão mais recente coletada (fim da janela). */
    ultimaTransmissao: string | null;
    inicioCompetencias: string | null; // MM/YYYY
    observacao: string;
  };
  /** Opções de regra em vigor nesta execução. */
  regras: {
    simplesSoFolhaQuebraDispensa: boolean;
    ignorarMesSoContabil: boolean;
  };
}

/**
 * Gera o resumo completo de conferências usando todos os módulos
 */
export async function gerarResumoConferencias(today: Date = new Date()): Promise<ConferenceSummary> {
  const base = await carregarBaseConferencia(today);
  const { ano: competenciaAno, mes: competenciaMes } = base.vigente;
  const competencia = formatarPeriodo(competenciaMes, competenciaAno);

  const simplesSoFolha = simplesSoFolhaLigada(base.opcoesDispensa);
  const erros: ErroModulo[] = base.errosCarga.map((e) => ({ modulo: `carga:${e.fonte}`, mensagem: e.mensagem }));
  const indisponiveis = new Set<FonteBase>(base.fontesIndisponiveis);
  const rodar = async <T>(modulo: ModuloConferencia, fn: () => Promise<T[]>): Promise<T[]> => {
    const faltando = DEPENDENCIAS_MODULOS[modulo].filter((d: FonteBase) => indisponiveis.has(d));
    if (faltando.length) {
      erros.push({ modulo, mensagem: `Não calculado: fonte de dados indisponível (${faltando.join(', ')}).` });
      return [];
    }
    try {
      return await fn();
    } catch (error: any) {
      console.error(`[Conferências] Erro no módulo ${modulo}:`, error);
      erros.push({ modulo, mensagem: error?.message ?? String(error) });
      return [];
    }
  };

  const [
    clientesSemDCTFVigente,
    clientesSemDCTFComMovimento,
    dctfsForaDoPrazo,
    clientesSemMovimentacao,
    dctfsEmAndamento,
    clientesDispensadosDCTF,
    competenciasAnterioresVencidas,
    foraDoCadastro,
    matrizesNaoCadastradas,
  ] = await Promise.all([
    rodar('clientesSemDCTFVigente', () => listarClientesSemDCTFVigente(base)),
    rodar('clientesSemDCTFComMovimento', () => listarClientesSemDCTFComMovimento(competenciaAno, competenciaMes, base)),
    rodar('dctfsForaDoPrazo', () => listarDCTFsForaDoPrazo(base)),
    rodar('clientesSemMovimentacao', () => listarClientesSemMovimentacao(base)),
    rodar('dctfsEmAndamento', () => listarDCTFsEmAndamento(base)),
    rodar('clientesDispensadosDCTF', () => listarClientesDispensadosDCTF(base)),
    rodar('competenciasAnterioresVencidas', () => listarCompetenciasAnterioresVencidas(base)),
    rodar('foraDoCadastro', async () => calcularForaDoCadastro(base)),
    rodar('matrizesNaoCadastradas', async () => calcularMatrizesNaoCadastradas(base)),
  ]);
  // Aposentado: não calcula mais (ver DCTFsPeriodoInconsistenteModule).
  const dctfsPeriodoInconsistente: DCTFPeriodoInconsistente[] = [];

  // Fórmula antiga, mantida por compatibilidade.
  const totalIssues =
    clientesSemDCTFVigente.length +
    clientesSemDCTFComMovimento.length +
    dctfsForaDoPrazo.length +
    dctfsPeriodoInconsistente.length +
    clientesSemMovimentacao.length +
    dctfsEmAndamento.length;

  // Totais firmes só com todos os cards que os compõem calculados.
  const necessariosTotais: string[] = [
    'clientesSemDCTFVigente',
    'competenciasAnterioresVencidas',
    'dctfsForaDoPrazo',
    'foraDoCadastro',
  ];
  const falhou = (m: string) => erros.some((e) => e.modulo === m);
  const falhosTotais = necessariosTotais.filter(falhou);
  // Informativo de módulo em erro (ou sem a fonte dele) = null ("indisponível"), nunca 0.
  const informativo = (modulo: ModuloConferencia, lista: readonly unknown[]): number | null =>
    falhou(modulo) ? null : lista.length;
  const informativos = {
    semMovimentacao: informativo('clientesSemMovimentacao', clientesSemMovimentacao),
    emAndamento: informativo('dctfsEmAndamento', dctfsEmAndamento),
    dispensados: informativo('clientesDispensadosDCTF', clientesDispensadosDCTF),
  };
  const entradaTotais = {
    semDCTFVigente: clientesSemDCTFVigente,
    competenciasAnteriores: competenciasAnterioresVencidas,
    foraDoPrazo: dctfsForaDoPrazo,
    foraDoCadastro,
    ...informativos,
  };
  // Uma classificação só: alimenta os totais E o `grupoCliente` dos itens.
  const classificacao = falhosTotais.length ? null : classificarCnpjsConferencia(entradaTotais);
  const totais: TotaisConferencia = classificacao
    ? calcularTotais(entradaTotais, classificacao)
    : totaisIndisponiveis(`Não calculados: falha em ${falhosTotais.join(', ')}.`, informativos);
  const grupoPorCnpj = classificacao?.grupoPorCnpj ?? null;

  const vencimentoFormatado = formatarDataBR(calcularVencimentoCivil(competenciaAno, competenciaMes));

  return {
    generatedAt: today.toISOString(),
    competenciaVigente: {
      mes: competenciaMes,
      ano: competenciaAno,
      competencia,
    },
    modulos: {
      // "com movimento" é recorte da vigente (mesma competência): origem 'vigente'.
      clientesSemDCTFVigente: anotarGrupos(clientesSemDCTFVigente, 'vigente', grupoPorCnpj),
      clientesSemDCTFComMovimento: anotarGrupos(clientesSemDCTFComMovimento, 'vigente', grupoPorCnpj),
      dctfsForaDoPrazo: anotarGrupos(dctfsForaDoPrazo, 'foraDoPrazo', grupoPorCnpj),
      dctfsPeriodoInconsistente,
      clientesSemMovimentacao,
      dctfsEmAndamento,
      clientesDispensadosDCTF,
      competenciasAnterioresVencidas: anotarGrupos(competenciasAnterioresVencidas, 'anterior', grupoPorCnpj),
    },
    modulosMeta: {
      clientesSemDCTFVigente: {
        baseLegal: BASE_LEGAL_SEM_DCTF_VIGENTE,
        recomendacao: getRecomendacaoSemDCTFVigente(competencia, vencimentoFormatado),
      },
      clientesSemDCTFComMovimento: {
        baseLegal: BASE_LEGAL_SEM_DCTF_COM_MOVIMENTO,
        recomendacao: RECOMENDACAO_SEM_DCTF_COM_MOVIMENTO,
      },
      dctfsForaDoPrazo: {
        baseLegal: BASE_LEGAL_FORA_DO_PRAZO,
        recomendacao: RECOMENDACAO_FORA_DO_PRAZO,
      },
      dctfsPeriodoInconsistente: {
        baseLegal: BASE_LEGAL_PERIODO_INCONSISTENTE,
        recomendacao: RECOMENDACAO_PERIODO_INCONSISTENTE,
        deprecated: true,
      },
      clientesSemMovimentacao: {
        baseLegal: BASE_LEGAL_SEM_MOVIMENTACAO,
        recomendacao: RECOMENDACAO_SEM_MOVIMENTACAO,
        informativo: true,
      },
      dctfsEmAndamento: {
        baseLegal: BASE_LEGAL_EM_ANDAMENTO,
        recomendacao: RECOMENDACAO_EM_ANDAMENTO,
        informativo: true,
      },
      clientesDispensadosDCTF: {
        baseLegal: BASE_LEGAL_DISPENSADOS,
        recomendacao: RECOMENDACAO_DISPENSADOS,
        informativo: true,
      },
      competenciasAnterioresVencidas: {
        baseLegal: BASE_LEGAL_COMPETENCIAS_ANTERIORES,
        recomendacao: RECOMENDACAO_COMPETENCIAS_ANTERIORES,
      },
    },
    estatisticas: {
      totalClientesSemDCTFVigente: clientesSemDCTFVigente.length,
      totalClientesSemDCTFComMovimento: clientesSemDCTFComMovimento.length,
      totalDCTFsForaDoPrazo: dctfsForaDoPrazo.length,
      totalDCTFsPeriodoInconsistente: 0,
      totalClientesSemMovimentacao: clientesSemMovimentacao.length,
      totalDCTFsEmAndamento: dctfsEmAndamento.length,
      totalClientesDispensadosDCTF: clientesDispensadosDCTF.length,
      totalCompetenciasAnterioresVencidas: competenciasAnterioresVencidas.length,
      totalIssues,
    },
    totais,
    foraDoCadastro,
    alertasCadastro: {
      matrizesNaoCadastradas: falhou('matrizesNaoCadastradas') ? null : matrizesNaoCadastradas,
    },
    erros,
    dadosAtualizadosEm: base.dadosAtualizadosEm,
    janelaDados: {
      primeiraTransmissao: base.primeiraTransmissao ? base.primeiraTransmissao.toISOString() : null,
      ultimaTransmissao: base.ultimaTransmissao ? base.ultimaTransmissao.toISOString() : null,
      inicioCompetencias: base.inicioJanela ? formatarPeriodo(base.inicioJanela.mes, base.inicioJanela.ano) : null,
      observacao:
        'dctf_declaracoes guarda só a janela da última coleta do e-CAC (não é histórico acumulado). ' +
        'Competências anteriores ao início da janela não são cobradas, e dispensas por "sem movimento" ' +
        'transmitido antes dela não são visíveis. O fim da janela é a transmissão mais recente coletada: ' +
        'o que foi transmitido depois dela ainda não aparece (itens com coletaAteOVencimento).',
    },
    regras: {
      simplesSoFolhaQuebraDispensa: simplesSoFolha,
      ignorarMesSoContabil: !!base.opcoesDispensa.ignorarMesSoContabil,
    },
  };
}

/**
 * Erros do summary que impedem usar o resultado de `modulos` (para e-mail e
 * relatório): falha de carga de clientes/declarações/host_dados, ou falha de
 * um dos módulos informados. (`carga:atualizacoes` só afeta os horários de
 * "dados atualizados em" e não impede.)
 */
export function errosQueImpedem(summary: Pick<ConferenceSummary, 'erros'>, modulos: readonly string[]): ErroModulo[] {
  return summary.erros.filter(
    (e) => (e.modulo.startsWith('carga:') && e.modulo !== 'carga:atualizacoes') || modulos.includes(e.modulo),
  );
}
