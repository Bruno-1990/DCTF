/**
 * Serviço para buscar dados de conferências (Nova estrutura modular)
 */

import api from './api';

/** Tipos de movimento do SCI no mês (folha = FPG, fiscal = FISE/FISS, contábil = CTB). */
export interface TiposMovimento {
  folha: boolean;
  fiscal: boolean;
  contabil: boolean;
}

/**
 * Marcadores "conferir antes de cobrar", os MESMOS nos itens da vigente, de
 * "com movimento" e das competências anteriores (backend: avaliarMarcadores).
 */
export interface MarcadoresConferencia {
  movimentos?: TiposMovimento | null;
  semMovimentoNoSCI?: boolean;
  /** O CNPJ não tem nenhuma declaração na janela da coleta do e-CAC. */
  semDeclaracaoNaJanela?: boolean;
  /** A coleta do e-CAC terminou até o vencimento: transmissões posteriores podem faltar. */
  coletaAteOVencimento?: boolean;
  debitoRecenteNaDCTF?: boolean;
  competenciaDebitoRecente?: string | null;
  /** Folha recorrente e nenhuma DCTF na coleta (omissão firme). */
  movimentoRecorrenteSemDCTF?: boolean;
  evidencias?: string[];
  /** Por que o item está aqui, em texto. */
  motivo?: string;
  requerAnalise?: boolean;
  motivoAnalise?: string | null;
}

/** Grupo (disjunto) da partição dos totais (backend regras/totais.ts). */
export type GrupoConferencia = 'firme' | 'aConferir' | 'aVencer' | 'foraDoCadastro';

/**
 * Grupo pronto, calculado no backend (o frontend NÃO replica a regra):
 *  - `grupo`: grupo do próprio item (selo da linha, recorte por grupo);
 *  - `grupoCliente`: grupo do CNPJ nos totais (o card conta o cliente por
 *    ele); null quando os totais estão indisponíveis.
 */
export interface GrupoDoItem {
  grupo: GrupoConferencia;
  grupoCliente: GrupoConferencia | null;
}

export interface ClienteSemDCTFVigente extends MarcadoresConferencia, GrupoDoItem {
  id: string;
  cnpj: string;
  razao_social: string;
  regime_tributario?: string | null;
  competencia_vigente: string;
  vencimento: string;
  diasAteVencimento: number;
  severidade: 'high' | 'medium' | 'low';
  mensagem: string;
  status?: 'a_vencer' | 'vencida';
  diasParaVencer?: number | null;
}

export interface ClienteSemDCTFComMovimento extends MarcadoresConferencia, GrupoDoItem {
  cnpj: string;
  razao_social: string;
  regime_tributario?: string | null;
  cod_emp: number | null;
  competencia_obrigacao: string;
  competencia_movimento: string;
  tipos_movimento: string[];
  total_movimentacoes: number;
  prazoVencimento: string;
  diasAteVencimento: number;
  possivelObrigacaoEnvio: boolean;
  motivoObrigacao?: string;
  status?: 'a_vencer' | 'vencida';
  diasParaVencer?: number | null;
}

/** Competência anterior à vigente, já vencida, sem DCTF (dentro da janela da coleta). */
export interface CompetenciaAnteriorVencida extends MarcadoresConferencia, GrupoDoItem {
  id: string;
  cnpj: string;
  razao_social: string;
  regime_tributario: string | null;
  /** MM/AAAA */
  competencia: string;
  /** AAAA-MM */
  periodo_apuracao: string;
  vencimento: string;
  diasAtraso: number;
  severidade: 'high' | 'medium' | 'low';
  mensagem: string;
}

export interface DCTFForaDoPrazo extends GrupoDoItem {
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
  foraDoCadastro?: boolean;
}

export interface ClienteSemMovimentacao {
  id: string;
  cnpj: string;
  razao_social: string;
  ultima_movimentacao: string | null;
  meses_sem_movimentacao: number;
  ultima_dctf: string | null;
  severidade: 'high' | 'medium' | 'low';
  mensagem: string;
  /** Nunca teve movimento no SCI desde o início da contagem (substitui o antigo "999 meses"). */
  nunca_teve_movimentacao?: boolean;
  contagem_desde?: string | null;
}

export interface DCTFEmAndamento {
  id: string;
  cnpj: string;
  razao_social: string | null;
  periodo_apuracao: string;
  situacao: string | null;
  tipo: string | null;
  data_transmissao: string | null;
}

export interface ClienteDispensadoDCTF {
  id: string;
  cnpj: string;
  razao_social: string;
  periodo_original_sem_movimento: string;
  data_transmissao_original: string;
  competencia_vigente: string;
  tem_movimentacao_atual: boolean;
  mensagem: string;
}

export type TipoOcorrenciaForaDoCadastro = 'foraDoPrazo' | 'emAndamento' | 'dispensado';

/** CNPJ com DCTF coletada que não está no cadastro de clientes (agrupado, com as ocorrências). */
export interface CnpjForaDoCadastro {
  /** Formatado. */
  cnpj: string;
  tipos: TipoOcorrenciaForaDoCadastro[];
  ocorrencias: Array<{ tipo: TipoOcorrenciaForaDoCadastro; periodo_apuracao: string; mensagem: string }>;
  mensagem: string;
}

export interface BaseLegal {
  norma: string;
  descricao: string;
}

export interface ModuloMeta {
  baseLegal?: BaseLegal;
  recomendacao?: string;
  /** Não soma pendência. */
  informativo?: boolean;
}

/** Módulo (ou fonte `carga:<fonte>`) que falhou no backend. */
export interface ErroModulo {
  modulo: string;
  mensagem: string;
}

/** Totais em CNPJs distintos, grupos disjuntos (ver backend regras/totais.ts). */
export interface TotaisConferencia {
  /** false quando algum card necessário falhou: números em null. */
  disponivel: boolean;
  indisponivelMotivo: string | null;
  omissas: number | null;
  entreguesComAtraso: number | null;
  clientesComPendencia: number | null;
  pendenciaAConferir: number | null;
  foraDoCadastro: number | null;
  aVencer: number | null;
  /** null = indisponível (o card ou a fonte de dados dele falhou). */
  informativos: {
    semMovimentacao: number | null;
    emAndamento: number | null;
    dispensados: number | null;
  };
}

/** Matriz (0001) com DCTF coletada, fora do cadastro, com filial ativa cadastrada. */
export interface MatrizNaoCadastrada {
  cnpj: string;
  razao_social: string | null;
  filiaisAtivas: Array<{ cnpj: string; razao_social: string }>;
  totalDeclaracoes: number;
  ultimoPeriodo: string | null;
  mensagem: string;
}

/** Módulos que têm lista no summary (a chave aposentada `dctfsPeriodoInconsistente` é ignorada). */
export interface ModulosConferencia {
  clientesSemDCTFVigente: ClienteSemDCTFVigente[];
  clientesSemDCTFComMovimento: ClienteSemDCTFComMovimento[];
  dctfsForaDoPrazo: DCTFForaDoPrazo[];
  clientesSemMovimentacao: ClienteSemMovimentacao[];
  dctfsEmAndamento: DCTFEmAndamento[];
  clientesDispensadosDCTF: ClienteDispensadoDCTF[];
  competenciasAnterioresVencidas: CompetenciaAnteriorVencida[];
}

export interface ConferenceSummary {
  generatedAt: string;
  competenciaVigente: {
    mes: number;
    ano: number;
    competencia: string;
  };
  modulos: ModulosConferencia;
  /** Base legal e recomendação por módulo. */
  modulosMeta?: Partial<Record<keyof ModulosConferencia, ModuloMeta>>;
  totais?: TotaisConferencia;
  /** CNPJs fora do cadastro de clientes, agrupados. */
  foraDoCadastro?: CnpjForaDoCadastro[];
  /** Módulos/fontes que falharam: a página mostra um aviso (lista vazia ≠ sem pendência). */
  erros?: ErroModulo[];
  /** Alertas de cadastro (informativos). null = indisponível. */
  alertasCadastro?: {
    matrizesNaoCadastradas: MatrizNaoCadastrada[] | null;
  };
  dadosAtualizadosEm?: {
    /** Fim da janela coletada do e-CAC: transmissão mais recente em dctf_declaracoes (ISO). */
    declaracoes: string | null;
    declaracoesSync: string | null;
    /** Última gravação em host_dados (ISO). */
    hostDados: string | null;
  };
  janelaDados?: {
    primeiraTransmissao: string | null;
    ultimaTransmissao: string | null;
    inicioCompetencias: string | null;
    observacao: string;
  };
}

/**
 * Busca o resumo completo de conferências
 */
export async function fetchConferenceSummary(): Promise<ConferenceSummary> {
  try {
    const response = await api.get('/conferencias/summary');
    return response.data.data; // A resposta vem como { success: true, data: {...} }
  } catch (error: any) {
    console.error('Erro ao buscar conferências:', error);
    if (error.response) {
      // Erro da API
      throw new Error(error.response.data?.error || `Erro ${error.response.status}: ${error.response.statusText}`);
    } else if (error.request) {
      // Requisição feita mas sem resposta
      throw new Error('Erro ao conectar com o servidor. Verifique se o backend está rodando.');
    } else {
      // Erro ao configurar a requisição
      throw new Error(error.message || 'Erro desconhecido ao carregar conferências.');
    }
  }
}

/**
 * Envia email com o relatório "Clientes sem DCTF mas com Movimento" (corpo HTML formatado).
 * Reutiliza a mesma lógica de validação de destinatário do envio de DCTFs em andamento.
 * @param to - Email completo ou apenas o nome (sufixo @central-rnc.com.br aplicado no backend se faltar)
 */
export async function sendEmailSemDCTFComMovimento(to: string): Promise<{ success: boolean; message: string; total?: number }> {
  const response = await api.post<{ success: boolean; message: string; data?: { total: number; destinatario: string } }>(
    '/conferencias/send-email-sem-dctf-com-movimento',
    { to: to.trim() }
  );
  return {
    success: response.data.success,
    message: response.data.message,
    total: response.data.data?.total,
  };
}



