/**
 * MÓDULO: Clientes sem Movimentação há 12 meses ou mais (INFORMATIVO)
 *
 * Clientes elegíveis (o MESMO filtro dos outros cards: ativos, matriz, não
 * BAIXADA — clienteElegivel), sem movimento no SCI (host_dados) em 12
 * competências cheias ou mais (ex.: último movimento 11/2025, vigente 11/2026
 * → 12/2025..11/2026 = 12 competências sem movimento → entra). Não soma pendência: serve para conferir dispensa ("sem
 * movimento") ou inatividade.
 *
 * Contagem: em COMPETÊNCIAS, a partir da competência vigente (não do mês
 * corrente) — meses = vigente − último mês com movimento (= nº de
 * competências sem movimento depois dele, até a vigente inclusive).
 * Sem movimento algum: conta desde o início da contagem, que é o MAIS
 * RECENTE entre a abertura da empresa e o primeiro mês de dados do SCI
 * (host_dados só tem dados a partir de ~11/2024). Empresa aberta há pouco
 * não aparece mais com "999 meses".
 *
 * O movimento é casado pela RAIZ do CNPJ (8 primeiros dígitos): filial cujo
 * movimento é lançado na matriz (ou o contrário) não aparece como parada.
 */

import { randomUUID } from 'crypto';
import {
  BaseConferencia,
  DEPENDENCIAS_MODULOS,
  carregarBaseExigindo,
  clienteElegivel,
  mesesComMovimento,
} from '../dados/baseConferencia';
import { Competencia, formatarPeriodo, indiceCompetencia } from '../utils/dateUtils';
import { formatarCNPJ } from '../utils/cnpjUtils';
import { isTransmitida } from '../regras/declaracoes';

export interface ClienteSemMovimentacao {
  id: string;
  cnpj: string;
  razao_social: string;
  ultima_movimentacao: string | null;
  meses_sem_movimentacao: number;
  ultima_dctf: string | null;
  severidade: 'high' | 'medium' | 'low';
  mensagem: string;
  /** Sempre true: card informativo. */
  informativo: true;
  /** Nunca teve movimento no SCI desde o início da contagem. */
  nunca_teve_movimentacao: boolean;
  /** Competência (YYYY-MM) em que a contagem começa quando nunca houve movimento. */
  contagem_desde: string | null;
}

function competenciaDaAbertura(abertura: string | null): Competencia | null {
  if (!abertura) return null;
  const [a, m] = abertura.split('-').map(Number);
  return a && m >= 1 && m <= 12 ? { ano: a, mes: m } : null;
}

export function calcularClientesSemMovimentacao(base: BaseConferencia): ClienteSemMovimentacao[] {
  const idxVigente = indiceCompetencia(base.vigente);
  const itens: ClienteSemMovimentacao[] = [];

  for (const cliente of base.clientes) {
    if (!clienteElegivel(cliente) || base.clientePorCnpj.get(cliente.cnpj) !== cliente) continue;

    let ultimaChave: string | null = null;
    for (const chave of mesesComMovimento(base, cliente.cnpj).keys()) {
      if (!ultimaChave || chave > ultimaChave) ultimaChave = chave;
    }

    let meses: number;
    let desde: Competencia | null = null;
    let desdeAbertura = false;
    if (ultimaChave) {
      const [a, m] = ultimaChave.split('-').map(Number);
      meses = idxVigente - indiceCompetencia({ ano: a, mes: m });
    } else {
      const abertura = competenciaDaAbertura(cliente.abertura);
      const inicioSCI = base.primeiroMesMovimento;
      if (abertura && (!inicioSCI || indiceCompetencia(abertura) >= indiceCompetencia(inicioSCI))) {
        desde = abertura;
        desdeAbertura = true;
      } else {
        desde = inicioSCI ?? abertura;
      }
      // Competências sem movimento de `desde` até a vigente, inclusive.
      meses = desde ? idxVigente - indiceCompetencia(desde) + 1 : 0;
    }
    if (meses < 12) continue;

    let ultimaDctf: Date | null = null;
    for (const d of base.declaracoesPorCnpj.get(cliente.cnpj) ?? []) {
      if (isTransmitida(d) && (!ultimaDctf || d.data_transmissao! > ultimaDctf)) ultimaDctf = d.data_transmissao;
    }

    const severidade: 'high' | 'medium' | 'low' = meses > 24 ? 'high' : meses > 18 ? 'medium' : 'low';
    const ultima = ultimaChave ? `${ultimaChave}-01` : null;
    const desdeTxt = desde ? formatarPeriodo(desde.mes, desde.ano) : null;
    itens.push({
      id: randomUUID(),
      cnpj: formatarCNPJ(cliente.cnpj),
      razao_social: cliente.razao_social,
      ultima_movimentacao: ultima,
      meses_sem_movimentacao: meses,
      ultima_dctf: ultimaDctf ? ultimaDctf.toISOString() : null,
      severidade,
      mensagem: ultimaChave
        ? `Cliente sem movimentação há ${meses} meses. Última movimentação: ${ultimaChave.slice(5, 7)}/${ultimaChave.slice(0, 4)}.`
        : desdeAbertura
          ? `Cliente sem movimentação registrada no SCI desde a abertura (${desdeTxt}) — ${meses} meses.`
          : `Cliente sem movimentação registrada no SCI desde ${desdeTxt} (início dos dados do SCI) — ${meses} meses.`,
      informativo: true,
      nunca_teve_movimentacao: !ultimaChave,
      contagem_desde: desde ? `${desde.ano}-${String(desde.mes).padStart(2, '0')}` : null,
    });
  }

  return itens.sort((a, b) => b.meses_sem_movimentacao - a.meses_sem_movimentacao || a.cnpj.localeCompare(b.cnpj));
}

/**
 * Lista clientes sem movimentação há 12 meses ou mais
 */
export async function listarClientesSemMovimentacao(base?: BaseConferencia): Promise<ClienteSemMovimentacao[]> {
  return calcularClientesSemMovimentacao(base ?? (await carregarBaseExigindo(DEPENDENCIAS_MODULOS.clientesSemMovimentacao)));
}
