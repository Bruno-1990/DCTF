/**
 * BASE DE DADOS DAS CONFERÊNCIAS
 *
 * Carrega de uma vez (4 SELECTs) tudo o que os módulos de conferência precisam
 * e monta índices em memória. Os módulos viram funções puras sobre esta base:
 * acabou o N+1 (antes, só o módulo de dispensa fazia 3 queries por cliente) e
 * todos aplicam a MESMA regra de "tem DCTF", "dispensado" e "teve movimento".
 *
 * Volume atual: ~250 clientes, ~1.600 declarações, ~17 mil linhas de host_dados
 * (agregadas por CNPJ/mês/relatório) — cabe folgado em memória.
 *
 * JANELA DOS DADOS — dctf_declaracoes NÃO é histórico acumulado: a rotina
 * mensal esvazia a tabela e re-sincroniza a partir da coleta do e-CAC, que só
 * traz as transmissões de uma janela (ex.: 29/04/2026 a 30/11/2026). Ausência
 * de declaração de uma competência antiga não prova omissão — pode só estar
 * fora da janela. Por isso `inicioJanela` = primeira competência cujo prazo de
 * transmissão inteiro está dentro da janela (o 1º dia do mês seguinte a ela é
 * ≥ data da transmissão mais antiga da tabela). Regras que olham para trás
 * (competências anteriores vencidas) não acusam nada antes desse início.
 * O FIM da janela é a transmissão mais recente da tabela (`ultimaTransmissao`):
 * transmissões posteriores a ela ainda não foram coletadas.
 *
 * CATEGORIA — só declarações da categoria "Geral" (a DCTFWeb mensal) entram em
 * `declaracoesPorCnpj` e, portanto, em "tem DCTF", dispensa, fora do prazo e
 * em andamento. "13º Salário", "Aferição - CNO ..." etc. ficam só em
 * `declaracoes` (servem para a janela), com `mensalGeral: false`.
 *
 * FONTES — cada SELECT é carregado à parte. Se um falhar, a base sai com a
 * fonte em `fontesIndisponiveis` e o erro em `errosCarga`; o summary decide o
 * que dá para calcular sem ela (a página não cai inteira). Quem carrega a base
 * SOZINHO (rotas, `listar*` sem base) usa `carregarBaseExigindo`, que LANÇA
 * erro se faltar fonte necessária — falha de carga nunca vira lista vazia.
 *
 * CLIENTES INATIVOS — quando o cliente sai do escritório a procuração às vezes
 * continua ativa e a coleta do e-CAC segue trazendo as declarações dele. Elas
 * ficam em dctf_declaracoes, mas NADA de cliente inativo aparece nas
 * conferências: nem nas listas, nem nos totais, nem em `foraDoCadastro`
 * (ver classificarCnpj).
 */

import { executeQuery } from '../../../config/mysql';
import {
  Competencia,
  DataCivil,
  calcularCompetenciaVigente,
  calcularVencimentoCivil,
  compararDatas,
  dataCivilSaoPaulo,
  deslocarCompetencia,
  formatarPeriodo,
  indiceCompetencia,
  parsePeriodoDCTF,
  periodoSql,
} from '../utils/dateUtils';
import { normalizarCNPJ, raizCNPJ } from '../utils/cnpjUtils';
import { isCategoriaMensalGeral, isSemMovimento, isTransmitida } from '../regras/declaracoes';
import { avaliarDispensa, compararVigencia, OpcoesDispensa, opcoesDispensaPadrao, ResultadoDispensa } from '../regras/dispensa';
import {
  avaliarRequerAnalise,
  classificarMovimento,
  evidenciasDoMovimento,
  isSimplesNacional,
  movimentoGeraObrigacao,
  TiposMovimento,
} from '../regras/movimento';

export interface ClienteConferencia {
  id: string;
  cnpj: string; // 14 dígitos
  razao_social: string;
  regime_tributario: string | null;
  tipo_empresa: string | null;
  situacao_cadastral: string | null;
  ativo: boolean;
  abertura: string | null; // YYYY-MM-DD
}

export interface DeclaracaoConferencia {
  id: string;
  cnpj: string; // 14 dígitos (a coleta já grava limpo)
  periodo_apuracao: string;
  ano: number | null;
  mes: number | null; // null = período anual ("2021")
  anual: boolean;
  tipo: string | null;
  situacao: string | null;
  data_transmissao: Date | null;
  categoria: string | null;
  /** Categoria "Geral" (DCTFWeb mensal). As demais não cumprem nem geram atraso mensal. */
  mensalGeral: boolean;
  /** debito_apurado da declaração (null = não informado). "Sem movimento"/zerada vêm com 0. */
  debito: number | null;
}

export interface MovimentoMes {
  relatorios: Set<string>; // FPG, FISE, FISS, CTB
  total: number;
  cod_emp: number | null;
}

export type FonteBase = 'clientes' | 'declaracoes' | 'hostDados' | 'atualizacoes';

export interface ErroCarga {
  fonte: FonteBase;
  mensagem: string;
}

export interface BaseConferencia {
  hoje: Date;
  vigente: Competencia;
  clientes: ClienteConferencia[];
  clientePorCnpj: Map<string, ClienteConferencia>;
  /** Clientes por RAIZ do CNPJ (8 dígitos) — para reconhecer CNPJ de cliente inativo. */
  clientesPorRaiz: Map<string, ClienteConferencia[]>;
  /** Todas as declarações (qualquer categoria). */
  declaracoes: DeclaracaoConferencia[];
  /** Só declarações da categoria "Geral" (obrigação mensal), por CNPJ. */
  declaracoesPorCnpj: Map<string, DeclaracaoConferencia[]>;
  /** Movimento do SCI por RAIZ do CNPJ (matriz + filiais) → 'YYYY-MM' → movimento. */
  movimentoPorRaiz: Map<string, Map<string, MovimentoMes>>;
  /** Primeiro mês com movimento em host_dados (início da contagem do SCI). */
  primeiroMesMovimento: Competencia | null;
  primeiraTransmissao: Date | null;
  /** Transmissão mais recente da tabela = fim da janela coletada do e-CAC. */
  ultimaTransmissao: Date | null;
  inicioJanela: Competencia | null;
  dadosAtualizadosEm: {
    /** Fim da janela coletada: MAX(data_transmissao) de dctf_declaracoes. */
    declaracoes: string | null;
    /** Horário da última gravação do sync (created_at/updated_at). */
    declaracoesSync: string | null;
    hostDados: string | null;
  };
  /** Opções de movimento/dispensa (padrão: qualquer movimento conta nos cards; Simples: só folha quebra a dispensa). */
  opcoesDispensa: OpcoesDispensa;
  /** Fontes que falharam na carga (a base segue sem elas). */
  fontesIndisponiveis: FonteBase[];
  errosCarga: ErroCarga[];
}

// ---------------------------------------------------------------------------
// Linhas cruas (formato do banco) e montagem
// ---------------------------------------------------------------------------

export interface LinhaCliente {
  id: string;
  cnpj_limpo: string | null;
  razao_social: string | null;
  regime_tributario: string | null;
  tipo_empresa: string | null;
  situacao_cadastral: string | null;
  ativo: number | boolean | null;
  abertura: string | Date | null;
}

export interface LinhaDeclaracao {
  id: string;
  cnpj: string | null;
  periodo_apuracao: string | null;
  tipo: string | null;
  situacao: string | null;
  data_transmissao: string | Date | null;
  categoria?: string | null;
  debito_apurado?: number | string | null;
}

export interface LinhaMovimento {
  cnpj: string;
  ano: number;
  mes: number;
  relatorio: string;
  total: number;
  cod_emp: number | null;
}

export interface DadosBrutosConferencia {
  clientes: LinhaCliente[];
  declaracoes: LinhaDeclaracao[];
  movimentos: LinhaMovimento[];
  /** Horário do sync de dctf_declaracoes (created_at/updated_at). */
  atualizadoDeclaracoes?: string | Date | null;
  atualizadoHostDados?: string | Date | null;
  fontesIndisponiveis?: FonteBase[];
  errosCarga?: ErroCarga[];
}

function paraDate(v: string | Date | null | undefined): Date | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function paraDataISO(v: string | Date | null | undefined): string | null {
  if (!v) return null;
  if (typeof v === 'string') return v.slice(0, 10);
  const d = dataCivilSaoPaulo(v);
  return `${d.ano}-${String(d.mes).padStart(2, '0')}-${String(d.dia).padStart(2, '0')}`;
}

/** Chave do movimento: raiz do CNPJ; o que não é CNPJ (CPF) fica pelo número inteiro. */
function chaveMovimento(cnpj: string): string | null {
  return raizCNPJ(cnpj) ?? normalizarCNPJ(cnpj);
}

/**
 * Primeira competência integralmente coberta pela coleta: aquela cujo mês
 * seguinte começa em data ≥ à transmissão mais antiga.
 */
export function calcularInicioJanela(primeiraTransmissao: Date | null): Competencia | null {
  if (!primeiraTransmissao) return null;
  const t = dataCivilSaoPaulo(primeiraTransmissao);
  return t.dia === 1 ? deslocarCompetencia({ ano: t.ano, mes: t.mes }, -1) : { ano: t.ano, mes: t.mes };
}

export function montarBaseConferencia(
  dados: DadosBrutosConferencia,
  hoje: Date = new Date(),
  opcoesDispensa: OpcoesDispensa = {},
): BaseConferencia {
  const vig = calcularCompetenciaVigente(hoje);

  const clientes: ClienteConferencia[] = [];
  const clientePorCnpj = new Map<string, ClienteConferencia>();
  const clientesPorRaiz = new Map<string, ClienteConferencia[]>();
  for (const r of dados.clientes) {
    const cnpj = normalizarCNPJ(r.cnpj_limpo);
    if (!cnpj) continue;
    const c: ClienteConferencia = {
      id: r.id,
      cnpj,
      razao_social: r.razao_social ?? '',
      regime_tributario: r.regime_tributario ?? null,
      tipo_empresa: r.tipo_empresa ?? null,
      situacao_cadastral: r.situacao_cadastral ?? null,
      ativo: r.ativo === true || Number(r.ativo) === 1,
      abertura: paraDataISO(r.abertura),
    };
    clientes.push(c);
    // Se houver duplicado, o ativo prevalece.
    const existente = clientePorCnpj.get(cnpj);
    if (!existente || (!existente.ativo && c.ativo)) clientePorCnpj.set(cnpj, c);
    const raiz = raizCNPJ(cnpj);
    if (raiz) {
      const lista = clientesPorRaiz.get(raiz);
      if (lista) lista.push(c);
      else clientesPorRaiz.set(raiz, [c]);
    }
  }

  const declaracoes: DeclaracaoConferencia[] = [];
  const declaracoesPorCnpj = new Map<string, DeclaracaoConferencia[]>();
  let primeiraTransmissao: Date | null = null;
  let ultimaTransmissao: Date | null = null;
  for (const r of dados.declaracoes) {
    const cnpj = normalizarCNPJ(r.cnpj);
    if (!cnpj) continue;
    const p = parsePeriodoDCTF(r.periodo_apuracao);
    const d: DeclaracaoConferencia = {
      id: r.id,
      cnpj,
      periodo_apuracao: (r.periodo_apuracao ?? '').trim(),
      ano: p?.ano ?? null,
      mes: p?.mes ?? null,
      anual: p?.anual ?? false,
      tipo: r.tipo ?? null,
      situacao: r.situacao ?? null,
      data_transmissao: paraDate(r.data_transmissao),
      categoria: r.categoria ?? null,
      mensalGeral: isCategoriaMensalGeral(r.categoria),
      debito: r.debito_apurado === null || r.debito_apurado === undefined || r.debito_apurado === '' ? null : Number(r.debito_apurado),
    };
    declaracoes.push(d);
    if (d.mensalGeral) {
      const lista = declaracoesPorCnpj.get(cnpj);
      if (lista) lista.push(d);
      else declaracoesPorCnpj.set(cnpj, [d]);
    }
    if (d.data_transmissao && (!primeiraTransmissao || d.data_transmissao < primeiraTransmissao)) {
      primeiraTransmissao = d.data_transmissao;
    }
    if (d.data_transmissao && (!ultimaTransmissao || d.data_transmissao > ultimaTransmissao)) {
      ultimaTransmissao = d.data_transmissao;
    }
  }

  const movimentoPorRaiz = new Map<string, Map<string, MovimentoMes>>();
  let primeiroMesMovimento: Competencia | null = null;
  for (const r of dados.movimentos) {
    if (!(Number(r.total) > 0)) continue;
    const cm = { ano: Number(r.ano), mes: Number(r.mes) };
    if (cm.mes >= 1 && cm.mes <= 12 && (!primeiroMesMovimento || indiceCompetencia(cm) < indiceCompetencia(primeiroMesMovimento))) {
      primeiroMesMovimento = cm;
    }
    const chave = chaveMovimento(r.cnpj);
    if (!chave) continue;
    let meses = movimentoPorRaiz.get(chave);
    if (!meses) movimentoPorRaiz.set(chave, (meses = new Map()));
    const k = periodoSql({ ano: Number(r.ano), mes: Number(r.mes) });
    let m = meses.get(k);
    if (!m) meses.set(k, (m = { relatorios: new Set(), total: 0, cod_emp: null }));
    m.relatorios.add(String(r.relatorio).trim().toUpperCase());
    m.total += Number(r.total);
    if (r.cod_emp !== null && r.cod_emp !== undefined) m.cod_emp = m.cod_emp ?? Number(r.cod_emp);
  }

  const iso = (v: string | Date | null | undefined) => paraDate(v)?.toISOString() ?? null;

  return {
    hoje,
    vigente: { ano: vig.ano, mes: vig.mes },
    clientes,
    clientePorCnpj,
    clientesPorRaiz,
    declaracoes,
    declaracoesPorCnpj,
    movimentoPorRaiz,
    primeiroMesMovimento,
    primeiraTransmissao,
    ultimaTransmissao,
    inicioJanela: calcularInicioJanela(primeiraTransmissao),
    dadosAtualizadosEm: {
      declaracoes: ultimaTransmissao ? ultimaTransmissao.toISOString() : null,
      declaracoesSync: iso(dados.atualizadoDeclaracoes),
      hostDados: iso(dados.atualizadoHostDados),
    },
    opcoesDispensa,
    fontesIndisponiveis: [...(dados.fontesIndisponiveis ?? [])],
    errosCarga: [...(dados.errosCarga ?? [])],
  };
}

/**
 * Lê o banco (só SELECT) e monta a base. O REPLACE fica só do lado de
 * host_dados, que tem CNPJ com máscara; clientes.cnpj_limpo e
 * dctf_declaracoes.cnpj já são 14 dígitos limpos. ORDER BY explícito em
 * todos os SELECTs: a ordem de chegada não pode mudar o resultado.
 *
 * Cada fonte é carregada à parte (try/catch): a falha de uma não derruba a
 * base — ela sai em `fontesIndisponiveis`/`errosCarga`.
 */
export async function carregarBaseConferencia(
  hoje: Date = new Date(),
  opcoesDispensa: OpcoesDispensa = opcoesDispensaPadrao(),
): Promise<BaseConferencia> {
  const fontesIndisponiveis: FonteBase[] = [];
  const errosCarga: ErroCarga[] = [];
  const carregar = async <T>(fonte: FonteBase, sql: string): Promise<T[]> => {
    try {
      return await executeQuery<T>(sql);
    } catch (error: any) {
      console.error(`[Conferências] Falha ao carregar ${fonte}:`, error);
      fontesIndisponiveis.push(fonte);
      errosCarga.push({ fonte, mensagem: error?.message ?? String(error) });
      return [];
    }
  };

  const [clientes, declaracoes, movimentos, atualizacoes] = await Promise.all([
    carregar<LinhaCliente>(
      'clientes',
      `SELECT id, cnpj_limpo, razao_social, regime_tributario, tipo_empresa,
              situacao_cadastral, ativo, abertura
         FROM clientes
        ORDER BY id`,
    ),
    carregar<LinhaDeclaracao>(
      'declaracoes',
      `SELECT id, cnpj, periodo_apuracao, tipo, situacao, data_transmissao, categoria, debito_apurado
         FROM dctf_declaracoes
        WHERE cnpj IS NOT NULL AND periodo_apuracao IS NOT NULL
        ORDER BY cnpj, periodo_apuracao, data_transmissao, id`,
    ),
    carregar<LinhaMovimento>(
      'hostDados',
      `SELECT REPLACE(REPLACE(REPLACE(REPLACE(h.cnpj, '.', ''), '/', ''), '-', ''), ' ', '') AS cnpj,
              h.ano, h.mes, h.relatorio,
              SUM(h.movimentacao) AS total,
              MAX(h.cod_emp) AS cod_emp
         FROM host_dados h
        WHERE h.movimentacao > 0
        GROUP BY 1, h.ano, h.mes, h.relatorio
        ORDER BY 1, h.ano, h.mes, h.relatorio`,
    ),
    carregar<{ d_c: string | Date | null; d_u: string | Date | null; h_c: string | Date | null; h_u: string | Date | null }>(
      'atualizacoes',
      `SELECT
         (SELECT MAX(created_at) FROM dctf_declaracoes) AS d_c,
         (SELECT MAX(updated_at) FROM dctf_declaracoes) AS d_u,
         (SELECT MAX(created_at) FROM host_dados) AS h_c,
         (SELECT MAX(updated_at) FROM host_dados) AS h_u`,
    ),
  ]);

  const maisRecente = (...vs: Array<string | Date | null | undefined>) =>
    vs.map(paraDate).reduce<Date | null>((acc, d) => (d && (!acc || d > acc) ? d : acc), null);
  const a = atualizacoes[0];

  return montarBaseConferencia(
    {
      clientes,
      declaracoes,
      movimentos,
      atualizadoDeclaracoes: maisRecente(a?.d_c, a?.d_u),
      atualizadoHostDados: maisRecente(a?.h_c, a?.h_u),
      fontesIndisponiveis,
      errosCarga,
    },
    hoje,
    opcoesDispensa,
  );
}

/** Fontes de dados de que cada card depende (o summary e os `listar*` usam o MESMO mapa). */
export const DEPENDENCIAS_MODULOS = {
  clientesSemDCTFVigente: ['clientes', 'declaracoes', 'hostDados'],
  clientesSemDCTFComMovimento: ['clientes', 'declaracoes', 'hostDados'],
  dctfsForaDoPrazo: ['clientes', 'declaracoes'],
  clientesSemMovimentacao: ['clientes', 'hostDados'],
  dctfsEmAndamento: ['clientes', 'declaracoes'],
  clientesDispensadosDCTF: ['clientes', 'declaracoes', 'hostDados'],
  competenciasAnterioresVencidas: ['clientes', 'declaracoes', 'hostDados'],
  foraDoCadastro: ['clientes', 'declaracoes', 'hostDados'],
  matrizesNaoCadastradas: ['clientes', 'declaracoes'],
} as const satisfies Record<string, readonly FonteBase[]>;

export type ModuloConferencia = keyof typeof DEPENDENCIAS_MODULOS;

/** Fonte de dados necessária indisponível: a conferência NÃO pode ser calculada. */
export class FonteIndisponivelError extends Error {
  constructor(
    public readonly fontes: FonteBase[],
    public readonly erros: ErroCarga[] = [],
  ) {
    super(
      `Fonte de dados indisponível (${fontes.join(', ')}): a conferência não foi calculada.` +
        (erros.length ? ` ${erros.map((e) => `${e.fonte}: ${e.mensagem}`).join('; ')}` : ''),
    );
    this.name = 'FonteIndisponivelError';
  }
}

/** Lança FonteIndisponivelError se alguma das fontes faltou na carga desta base. */
export function exigirFontes(base: BaseConferencia, fontes: readonly FonteBase[]): void {
  const faltando = fontes.filter((f) => base.fontesIndisponiveis.includes(f));
  if (faltando.length) {
    throw new FonteIndisponivelError(faltando, base.errosCarga.filter((e) => faltando.includes(e.fonte)));
  }
}

/**
 * Carrega a base e EXIGE as fontes informadas — para quem não recebe a base
 * pronta do summary (rotas avulsas, `listar*` sem base). Falha de carga lança
 * erro em vez de virar lista vazia.
 */
export async function carregarBaseExigindo(
  fontes: readonly FonteBase[],
  hoje: Date = new Date(),
): Promise<BaseConferencia> {
  const base = await carregarBaseConferencia(hoje);
  exigirFontes(base, fontes);
  return base;
}

// ---------------------------------------------------------------------------
// Consultas sobre a base (usadas pelos módulos)
// ---------------------------------------------------------------------------

/** Meses ('YYYY-MM') com movimento no SCI para a empresa (raiz do CNPJ). */
export function mesesComMovimento(base: BaseConferencia, cnpj: string): Map<string, MovimentoMes> {
  const chave = chaveMovimento(cnpj);
  return (chave && base.movimentoPorRaiz.get(chave)) || new Map();
}

export function movimentoNoMes(base: BaseConferencia, cnpj: string, c: Competencia): MovimentoMes | null {
  return mesesComMovimento(base, cnpj).get(periodoSql(c)) ?? null;
}

export function declaracoesDaCompetencia(
  base: BaseConferencia,
  cnpj: string,
  c: Competencia,
): DeclaracaoConferencia[] {
  return (base.declaracoesPorCnpj.get(cnpj) ?? []).filter((d) => d.ano === c.ano && d.mes === c.mes);
}

/** Há declaração TRANSMITIDA (qualquer tipo, inclusive retificadora) para o CNPJ na competência? */
export function temDeclaracaoTransmitida(base: BaseConferencia, cnpj: string, c: Competencia): boolean {
  return declaracoesDaCompetencia(base, cnpj, c).some(isTransmitida);
}

export function avaliarDispensaNaBase(base: BaseConferencia, cnpj: string, c: Competencia): ResultadoDispensa {
  const cliente = base.clientePorCnpj.get(cnpj);
  return avaliarDispensa(base.declaracoesPorCnpj.get(cnpj) ?? [], mesesComMovimento(base, cnpj), c, base.opcoesDispensa, {
    simplesNacional: isSimplesNacional(cliente?.regime_tributario),
  });
}

/**
 * Situação de um CNPJ diante do cadastro — o MESMO filtro em todos os cards:
 *  - 'elegivel': cliente ativo, matriz, não BAIXADA → entra nas listas;
 *  - 'excluido': cliente inativo (ativo=0), filial ou BAIXADA → fica fora de
 *    TUDO (listas, totais e `foraDoCadastro`);
 *  - 'foraDoCadastro': CNPJ que não está em `clientes` → vai para o grupo
 *    próprio `foraDoCadastro` do summary, nunca para as listas principais.
 *
 * CNPJ que não está no cadastro mas cuja RAIZ só tem clientes INATIVOS (ex.:
 * a matriz de um ex-cliente cadastrado pela filial, ou uma filial dele) é
 * tratado como cliente inativo → 'excluido'. Se a raiz tiver algum cliente
 * ATIVO, o CNPJ continua 'foraDoCadastro' (pode ser um estabelecimento ainda
 * não cadastrado de um cliente da carteira).
 */
export type SituacaoCnpj = 'elegivel' | 'excluido' | 'foraDoCadastro';

export function clienteElegivel(cliente: ClienteConferencia): boolean {
  if (!cliente.ativo) return false;
  if ((cliente.tipo_empresa ?? '').trim().toLowerCase() === 'filial') return false;
  if ((cliente.situacao_cadastral ?? '').trim().toUpperCase() === 'BAIXADA') return false;
  return true;
}

/** A raiz do CNPJ só tem clientes inativos no cadastro (ex-cliente). */
export function raizSoDeInativos(base: BaseConferencia, cnpj: string): boolean {
  const raiz = raizCNPJ(cnpj);
  const daRaiz = raiz ? base.clientesPorRaiz.get(raiz) : undefined;
  return !!daRaiz && daRaiz.length > 0 && daRaiz.every((c) => !c.ativo);
}

/**
 * Predicado "este CNPJ é de cliente inativo e deve sumir da exibição", para
 * quem não usa a base (ex.: relatórios do painel antigo). Mesma regra de
 * classificarCnpj: CNPJ exato inativo (sem duplicado ativo), ou CNPJ fora do
 * cadastro cuja raiz só tem clientes inativos.
 */
export function criarFiltroInativos(
  clientes: ReadonlyArray<{ cnpj_limpo: string | null; ativo: number | boolean | null }>,
): (cnpj: string | null | undefined) => boolean {
  const ativoPorCnpj = new Map<string, boolean>();
  const raizTemAtivo = new Map<string, boolean>();
  for (const c of clientes) {
    const cnpj = normalizarCNPJ(c.cnpj_limpo);
    if (!cnpj) continue;
    const ativo = c.ativo === true || Number(c.ativo) === 1;
    ativoPorCnpj.set(cnpj, (ativoPorCnpj.get(cnpj) ?? false) || ativo);
    const raiz = raizCNPJ(cnpj);
    if (raiz) raizTemAtivo.set(raiz, (raizTemAtivo.get(raiz) ?? false) || ativo);
  }
  return (valor) => {
    const cnpj = normalizarCNPJ(valor);
    if (!cnpj) return false;
    const exato = ativoPorCnpj.get(cnpj);
    if (exato !== undefined) return !exato;
    const raiz = raizCNPJ(cnpj);
    return raiz !== null && raizTemAtivo.get(raiz) === false;
  };
}

/** Carrega o cadastro (só SELECT) e devolve o predicado de criarFiltroInativos. */
export async function carregarFiltroInativos(): Promise<(cnpj: string | null | undefined) => boolean> {
  const linhas = await executeQuery<{ cnpj_limpo: string | null; ativo: number | null }>(
    'SELECT cnpj_limpo, ativo FROM clientes ORDER BY id',
  );
  return criarFiltroInativos(linhas);
}

export function classificarCnpj(base: BaseConferencia, cnpj: string): { situacao: SituacaoCnpj; cliente: ClienteConferencia | null } {
  const cliente = base.clientePorCnpj.get(cnpj) ?? null;
  if (!cliente) {
    if (raizSoDeInativos(base, cnpj)) return { situacao: 'excluido', cliente: null };
    return { situacao: 'foraDoCadastro', cliente: null };
  }
  return { situacao: clienteElegivel(cliente) ? 'elegivel' : 'excluido', cliente };
}

/** Último dia da competência (para comparar com a data de abertura). */
function ultimoDiaCompetencia(c: Competencia): DataCivil {
  return { ano: c.ano, mes: c.mes, dia: new Date(Date.UTC(c.ano, c.mes, 0)).getUTCDate() };
}

function aberturaPosterior(cliente: ClienteConferencia, c: Competencia): boolean {
  if (!cliente.abertura) return false;
  const [a, m, d] = cliente.abertura.split('-').map(Number);
  if (!a || !m || !d) return false;
  return compararDatas({ ano: a, mes: m, dia: d }, ultimoDiaCompetencia(c)) > 0;
}

export interface ClienteSemDeclaracao {
  cliente: ClienteConferencia;
  movimento: MovimentoMes | null;
}

/**
 * Clientes OBRIGADOS e SEM DCTF transmitida na competência:
 *  - ativos na carteira, matriz (filial declara pela matriz), não BAIXADA;
 *  - aberta até o fim da competência;
 *  - sem declaração transmitida ('Em andamento' não conta);
 *  - não dispensados pela regra do "sem movimento" (IN RFB 2.237/2024).
 */
export function clientesSemDeclaracaoNaCompetencia(base: BaseConferencia, c: Competencia): ClienteSemDeclaracao[] {
  const resultado: ClienteSemDeclaracao[] = [];
  for (const cliente of base.clientes) {
    if (!clienteElegivel(cliente)) continue;
    if (base.clientePorCnpj.get(cliente.cnpj) !== cliente) continue; // duplicado
    if (aberturaPosterior(cliente, c)) continue;
    if (temDeclaracaoTransmitida(base, cliente.cnpj, c)) continue;
    if (avaliarDispensaNaBase(base, cliente.cnpj, c).dispensado) continue;
    resultado.push({ cliente, movimento: movimentoNoMes(base, cliente.cnpj, c) });
  }
  return resultado;
}

/**
 * EVIDÊNCIA: débito declarado na DCTFWeb nas competências recentes.
 *
 * O CNPJ transmitiu DCTF "Geral" com débito (debito_apurado > 0) em alguma das
 * `n` competências anteriores a `c` (padrão 3) presentes na janela coletada.
 * A FPG do SCI é incompleta (muitas empresas declaram débito todo mês sem FPG
 * no host_dados) — a própria declaração recente é a melhor prova de que a
 * empresa tem fato gerador recorrente.
 *
 * Olha da competência mais recente para a mais antiga e PARA num "sem
 * movimento": débito anterior a um "sem movimento" não é evidência (a
 * empresa declarou que parou). Esta evidência NUNCA quebra dispensa
 * (regras/dispensa.ts só usa fatos posteriores ao "sem movimento").
 */
export function debitoRecenteNaDCTF(
  base: BaseConferencia,
  cnpj: string,
  c: Competencia,
  n = 3,
): { competencia: Competencia; declaracao: DeclaracaoConferencia } | null {
  const lista = base.declaracoesPorCnpj.get(cnpj);
  if (!lista?.length) return null;
  const idxC = indiceCompetencia(c);
  const vigentePorPeriodo = new Map<number, DeclaracaoConferencia>();
  for (const d of lista) {
    if (d.anual || d.ano === null || d.mes === null || !isTransmitida(d)) continue;
    const idx = indiceCompetencia({ ano: d.ano, mes: d.mes });
    if (idx >= idxC || idx < idxC - n) continue;
    const atual = vigentePorPeriodo.get(idx);
    if (!atual || compararVigencia(d, atual) > 0) vigentePorPeriodo.set(idx, d);
  }
  for (let idx = idxC - 1; idx >= idxC - n; idx--) {
    const d = vigentePorPeriodo.get(idx);
    if (!d) continue;
    if (isSemMovimento(d.tipo)) return null;
    if ((d.debito ?? 0) > 0) return { competencia: { ano: d.ano!, mes: d.mes! }, declaracao: d };
  }
  return null;
}

/**
 * RECORRÊNCIA de movimento: quantos meses, nas 12 competências até a VIGENTE
 * (vigente-11 .. vigente), o CNPJ teve folha (FPG no SCI, pela RAIZ — matriz +
 * filiais) OU débito declarado na DCTFWeb (declaração "Geral" transmitida com
 * debito_apurado > 0). Cada mês conta uma vez, mesmo com as duas evidências.
 *
 * ATENÇÃO — no único uso (o `recorrente` de avaliarMarcadores) a regra exige
 * `semDeclaracaoNaJanela`, isto é, NENHUMA declaração do CNPJ na coleta: aí a
 * parte do débito nunca soma nada, e na prática a contagem é só de meses com
 * FOLHA (FPG) nos 12 meses até a vigente. A parte do débito fica aqui para um
 * eventual uso sem essa exigência (e está coberta por teste).
 *
 * O SCI NÃO é limitado pela janela da coleta do e-CAC (host_dados tem
 * histórico desde 11/2024): folha anterior ao início da janela prova
 * recorrência igual. A contagem é sempre até a vigente, para que o 1º mês da
 * janela não fique "a conferir" só por ser o primeiro.
 */
export function mesesComFolhaOuDebitoNos12Meses(base: BaseConferencia, cnpj: string): number {
  const fim = indiceCompetencia(base.vigente);
  const inicio = fim - 11;
  const meses = new Set<number>();
  for (const [chave, mov] of mesesComMovimento(base, cnpj)) {
    if (!mov.relatorios.has('FPG')) continue;
    const [a, m] = chave.split('-').map(Number);
    const idx = indiceCompetencia({ ano: a, mes: m });
    if (idx >= inicio && idx <= fim) meses.add(idx);
  }
  for (const d of base.declaracoesPorCnpj.get(cnpj) ?? []) {
    if (d.anual || d.ano === null || d.mes === null || !isTransmitida(d)) continue;
    if ((d.debito ?? 0) <= 0) continue;
    const idx = indiceCompetencia({ ano: d.ano, mes: d.mes });
    if (idx >= inicio && idx <= fim) meses.add(idx);
  }
  return meses.size;
}

export const MOTIVO_MOVIMENTO_RECORRENTE_SEM_DCTF =
  'movimento recorrente e nenhuma DCTF na coleta — verificar procuração/e-CAC';

/**
 * Marcadores de "conferir antes de cobrar" de um cliente sem DCTF na
 * competência — os MESMOS no card da vigente, no de "com movimento" e no de
 * competências anteriores.
 */
export interface MarcadoresAnalise {
  /** Tipos de movimento do SCI no mês (null = sem movimento registrado). */
  movimentos: TiposMovimento | null;
  /** Sem movimento no SCI no mês: pode ser dispensa por "sem movimento" anterior à janela. */
  semMovimentoNoSCI: boolean;
  /** O movimento do mês conta como fato gerador (opção só-CTB; a regra do Simples só vale para a dispensa). */
  movimentoGeraObrigacao: boolean;
  /** O CNPJ não tem NENHUMA declaração mensal na janela da coleta. */
  semDeclaracaoNaJanela: boolean;
  /** Declarou débito na DCTFWeb em alguma das 3 competências anteriores (ver debitoRecenteNaDCTF). */
  debitoRecenteNaDCTF: boolean;
  /** Competência (MM/AAAA) do débito recente encontrado. */
  competenciaDebitoRecente: string | null;
  /**
   * Folha no SCI (FPG) em ≥ 2 das 12 competências até a vigente, movimento no
   * mês e NENHUMA declaração na coleta: omissão firme (provável procuração/
   * e-CAC fora da coleta), não "a conferir". Como não há declaração na coleta,
   * débito declarado não tem como contar aqui — na prática é só folha (ver
   * mesesComFolhaOuDebitoNos12Meses).
   */
  movimentoRecorrenteSemDCTF: boolean;
  /** Evidências de obrigação, em texto ("folha no SCI", "débito declarado ..."). */
  evidencias: string[];
  /** Por que o item está aqui (evidências ou motivo da análise), em texto. */
  motivo: string;
  requerAnalise: boolean;
  motivoAnalise: string | null;
}

export function avaliarMarcadores(
  base: BaseConferencia,
  cliente: ClienteConferencia,
  movimento: MovimentoMes | null,
  competencia: Competencia = base.vigente,
): MarcadoresAnalise {
  const movimentos = movimento ? classificarMovimento(movimento.relatorios) : null;
  const semDeclaracaoNaJanela = !base.declaracoesPorCnpj.has(cliente.cnpj);
  const gera = movimento
    ? movimentoGeraObrigacao(movimento.relatorios, base.opcoesDispensa)
    : false;
  const debito = debitoRecenteNaDCTF(base, cliente.cnpj, competencia);
  // Sem declaração na coleta, só a folha (FPG) conta na recorrência.
  const recorrente = semDeclaracaoNaJanela && gera && mesesComFolhaOuDebitoNos12Meses(base, cliente.cnpj) >= 2;

  const evidencias = evidenciasDoMovimento(movimentos, cliente.regime_tributario);
  if (debito) {
    evidencias.push(`débito declarado nas últimas competências (${formatarPeriodo(debito.competencia.mes, debito.competencia.ano)})`);
  }

  const motivos: string[] = [];
  if (!recorrente) {
    if (!movimento && !debito) motivos.push('Sem movimento no SCI no mês (possível dispensa anterior à janela)');
    else if (movimento) {
      const a = avaliarRequerAnalise(movimentos!, cliente.regime_tributario, { debitoRecente: !!debito });
      if (a.motivoAnalise) motivos.push(a.motivoAnalise);
    }
    if (semDeclaracaoNaJanela) motivos.push('Nenhuma declaração deste CNPJ na janela da coleta do e-CAC');
  }
  const requerAnalise = motivos.length > 0;
  const motivoAnalise = requerAnalise ? motivos.join('; ') : null;
  const motivo = recorrente
    ? MOTIVO_MOVIMENTO_RECORRENTE_SEM_DCTF
    : requerAnalise
      ? motivoAnalise!
      : evidencias.length
        ? evidencias.join('; ')
        : 'obrigação mensal sem dispensa visível';
  return {
    movimentos,
    semMovimentoNoSCI: !movimento,
    movimentoGeraObrigacao: gera,
    semDeclaracaoNaJanela,
    debitoRecenteNaDCTF: !!debito,
    competenciaDebitoRecente: debito ? formatarPeriodo(debito.competencia.mes, debito.competencia.ano) : null,
    movimentoRecorrenteSemDCTF: recorrente,
    evidencias,
    motivo,
    requerAnalise,
    motivoAnalise,
  };
}

/**
 * A coleta do e-CAC terminou até o dia do vencimento da competência? Então
 * transmissões feitas depois da última coletada (ainda no prazo) podem faltar.
 */
export function coletaAteOVencimento(base: BaseConferencia, c: Competencia): boolean {
  if (!base.ultimaTransmissao) return false;
  return compararDatas(dataCivilSaoPaulo(base.ultimaTransmissao), calcularVencimentoCivil(c.ano, c.mes)) <= 0;
}

/** Competências [vigente-(n-1) .. vigente], da mais recente para a mais antiga. */
export function ultimasCompetencias(base: BaseConferencia, n = 12): Competencia[] {
  return Array.from({ length: n }, (_, i) => deslocarCompetencia(base.vigente, -i));
}

export function dentroDasUltimasCompetencias(base: BaseConferencia, ano: number, mes: number, n = 12): boolean {
  const idx = indiceCompetencia({ ano, mes });
  const fim = indiceCompetencia(base.vigente);
  return idx <= fim && idx > fim - n;
}

/** Re-export útil para módulos que só precisam classificar tipos. */
export { isSemMovimento, isTransmitida };
