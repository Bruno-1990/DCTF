/**
 * GRUPO: CNPJs fora do cadastro de clientes
 *
 * Declarações coletadas no e-CAC cujo CNPJ não está em `clientes`. Não entram
 * nas listas principais (que só mostram clientes ativos, matriz, não BAIXADA)
 * nem na pendência firme: ficam aqui, agrupadas por CNPJ, com os tipos de
 * ocorrência (fora do prazo, em andamento, dispensado). Decidir se o CNPJ deve
 * ser cadastrado ou se é coleta de terceiro é tarefa humana.
 *
 * Cliente INATIVO nunca entra aqui: CNPJ de cliente com ativo=0 e CNPJ fora do
 * cadastro cuja raiz só tem clientes inativos (ex-cliente com procuração ainda
 * ativa no e-CAC) são ocultados (classificarCnpj → 'excluido').
 */

import { BaseConferencia } from '../dados/baseConferencia';
import { avaliarDCTFsForaDoPrazo } from './DCTFsForaDoPrazoModule';
import { avaliarDCTFsEmAndamento } from './ClientesEmAndamentoModule';
import { avaliarClientesDispensadosDCTF } from './ClientesDispensadosDCTFModule';
import { formatarCNPJ, normalizarCNPJ, raizCNPJ } from '../utils/cnpjUtils';

export type TipoOcorrenciaForaDoCadastro = 'foraDoPrazo' | 'emAndamento' | 'dispensado';

export interface OcorrenciaForaDoCadastro {
  tipo: TipoOcorrenciaForaDoCadastro;
  periodo_apuracao: string;
  mensagem: string;
}

export interface CnpjForaDoCadastro {
  cnpj: string; // formatado
  tipos: TipoOcorrenciaForaDoCadastro[];
  ocorrencias: OcorrenciaForaDoCadastro[];
  mensagem: string;
}

export function calcularForaDoCadastro(base: BaseConferencia): CnpjForaDoCadastro[] {
  const grupos = new Map<string, CnpjForaDoCadastro>();
  const add = (cnpj: string, o: OcorrenciaForaDoCadastro) => {
    const chave = normalizarCNPJ(cnpj) ?? cnpj;
    let g = grupos.get(chave);
    if (!g) grupos.set(chave, (g = { cnpj, tipos: [], ocorrencias: [], mensagem: '' }));
    g.ocorrencias.push(o);
    if (!g.tipos.includes(o.tipo)) g.tipos.push(o.tipo);
  };

  for (const i of avaliarDCTFsForaDoPrazo(base)) {
    if (i.foraDoCadastro) add(i.cnpj, { tipo: 'foraDoPrazo', periodo_apuracao: i.periodo_apuracao, mensagem: i.mensagem });
  }
  for (const i of avaliarDCTFsEmAndamento(base)) {
    if (i.foraDoCadastro) {
      add(i.cnpj, { tipo: 'emAndamento', periodo_apuracao: i.periodo_apuracao, mensagem: 'DCTF "Em andamento" sem declaração transmitida no período.' });
    }
  }
  for (const i of avaliarClientesDispensadosDCTF(base)) {
    if (i.foraDoCadastro) add(i.cnpj, { tipo: 'dispensado', periodo_apuracao: i.periodo_original_sem_movimento, mensagem: i.mensagem });
  }

  const rotulo: Record<TipoOcorrenciaForaDoCadastro, string> = {
    foraDoPrazo: 'fora do prazo',
    emAndamento: 'em andamento',
    dispensado: 'dispensado',
  };
  return Array.from(grupos.values())
    .map((g) => ({
      ...g,
      tipos: [...g.tipos].sort(),
      mensagem: `CNPJ fora do cadastro de clientes com ${g.ocorrencias.length} ocorrência(s): ${g.tipos.map((t) => rotulo[t]).join(', ')}. Cadastrar o cliente ou confirmar que não é da carteira.`,
    }))
    .sort((a, b) => a.cnpj.localeCompare(b.cnpj));
}

// ---------------------------------------------------------------------------
// ALERTA DE CADASTRO: matrizes não cadastradas com filial ativa (INFORMATIVO)
// ---------------------------------------------------------------------------

export interface FilialAtivaDaMatriz {
  cnpj: string; // formatado
  razao_social: string;
}

export interface MatrizNaoCadastrada {
  cnpj: string; // formatado
  /**
   * dctf_declaracoes não guarda razão social: usa a da filial cadastrada
   * (mesma raiz = mesma empresa). null se nenhuma filial tiver razão social.
   */
  razao_social: string | null;
  filiaisAtivas: FilialAtivaDaMatriz[];
  /** Declarações (qualquer categoria) da matriz na janela coletada. */
  totalDeclaracoes: number;
  /** Período de apuração mais recente entre as declarações da matriz. */
  ultimoPeriodo: string | null;
  mensagem: string;
}

/**
 * CNPJs MATRIZ (ordem 0001) com declaração em dctf_declaracoes que NÃO estão
 * em `clientes`, mas cuja raiz tem filial ATIVA cadastrada. É a matriz que
 * transmite a DCTFWeb do grupo todo (a filial declara pela matriz) — sem ela no
 * cadastro, a obrigação da empresa não é conferida.
 *
 * Informativo (não soma pendência). Raiz só de clientes inativos NÃO entra
 * (ex-cliente — ver raizSoDeInativos).
 */
export function calcularMatrizesNaoCadastradas(base: BaseConferencia): MatrizNaoCadastrada[] {
  const porMatriz = new Map<string, { total: number; ultimo: string | null; idxUltimo: number }>();
  for (const d of base.declaracoes) {
    const cnpj = normalizarCNPJ(d.cnpj);
    if (!cnpj || cnpj.length !== 14 || cnpj.slice(8, 12) !== '0001') continue;
    if (base.clientePorCnpj.has(cnpj)) continue;
    const idx = d.ano !== null ? d.ano * 100 + (d.mes ?? 0) : -1;
    const atual = porMatriz.get(cnpj) ?? { total: 0, ultimo: null, idxUltimo: -Infinity };
    atual.total++;
    if (idx > atual.idxUltimo) {
      atual.idxUltimo = idx;
      atual.ultimo = d.periodo_apuracao || null;
    }
    porMatriz.set(cnpj, atual);
  }

  const itens: MatrizNaoCadastrada[] = [];
  for (const [cnpj, info] of porMatriz) {
    const raiz = raizCNPJ(cnpj);
    const ativos = (raiz ? base.clientesPorRaiz.get(raiz) ?? [] : []).filter((c) => c.ativo);
    if (!ativos.length) continue;
    const filiais = ativos
      .map((c) => ({ cnpj: formatarCNPJ(c.cnpj), razao_social: c.razao_social }))
      .sort((a, b) => a.cnpj.localeCompare(b.cnpj));
    itens.push({
      cnpj: formatarCNPJ(cnpj),
      razao_social: filiais.find((f) => f.razao_social)?.razao_social ?? null,
      filiaisAtivas: filiais,
      totalDeclaracoes: info.total,
      ultimoPeriodo: info.ultimo,
      mensagem:
        `Matriz ${formatarCNPJ(cnpj)} tem ${info.total} declaração(ões) coletada(s) mas não está no cadastro; ` +
        `${filiais.length} filial(is) ativa(s) cadastrada(s). Cadastrar a matriz para que a DCTFWeb da empresa seja conferida.`,
    });
  }
  return itens.sort((a, b) => a.cnpj.localeCompare(b.cnpj));
}
