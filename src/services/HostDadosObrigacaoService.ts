import { executeQuery } from '../config/mysql';
import {
  listarClientesSemDCTFComMovimento,
  type ClienteSemDCTFComMovimento,
} from './conferences/modules/ClientesSemDCTFComMovimentoModule';

/**
 * Serviço de consultas sobre os dados de movimentação do SCI (host_dados).
 *
 * A regra de obrigação da DCTFWeb vive SÓ nas conferências
 * (conferences/regras + dados/baseConferencia). A rota antiga
 * GET /api/host-dados/obrigacoes (verificarObrigacoesPorCompetencia), que
 * duplicava essa regra e não tinha consumidor, foi removida em 12/2026.
 */
export class HostDadosObrigacaoService {
  /**
   * Retorna movimentação por cliente na competência (ano/mes), usando o MESMO cruzamento
   * da conferência e da tela Cliente > Lançamentos SCI: clientes + host_dados por
   * cnpj_limpo normalizado ou cod_emp. Garante que quantidade e áreas (tipos) batem
   * com o que a conferência e a tela de lançamentos exibem.
   */
  async listarMovimentacaoPorCompetenciaPorCliente(
    ano: number,
    mes: number,
  ): Promise<{ cnpj: string; tipos_movimento: string[]; total_movimentacoes: number }[]> {
    // Sem try/catch: falha de banco PROPAGA (o relatório aborta em vez de
    // mostrar "sem movimento" para todo mundo).
    const rows = await executeQuery<{
      cnpj_limpo: string;
      tipos_movimento: string | null;
      total_movimentacoes: number;
    }>(
      `
      SELECT
        c.cnpj_limpo,
        GROUP_CONCAT(DISTINCT h.relatorio SEPARATOR ',') AS tipos_movimento,
        COALESCE(SUM(h.movimentacao), 0) AS total_movimentacoes
      FROM clientes c
      INNER JOIN host_dados h ON (
        REPLACE(REPLACE(REPLACE(h.cnpj, '.', ''), '/', ''), '-', '') = c.cnpj_limpo
        OR (h.cod_emp = c.cod_emp AND h.cod_emp IS NOT NULL AND c.cod_emp IS NOT NULL)
      )
      WHERE c.ativo = 1
        AND h.ano = ? AND h.mes = ?
        AND (h.movimentacao IS NULL OR h.movimentacao > 0)
      GROUP BY c.id, c.cnpj_limpo
      ORDER BY c.cnpj_limpo ASC
      `,
      [ano, mes],
    );
    return rows.map((row) => ({
      cnpj: row.cnpj_limpo,
      tipos_movimento: row.tipos_movimento
        ? row.tipos_movimento.split(',').map((t) => t.trim()).filter(Boolean)
        : [],
      total_movimentacoes: Number(row.total_movimentacoes) || 0,
    }));
  }

  /**
   * Clientes sem DCTF transmitida na competência e COM movimento no SCI no
   * MESMO mês da competência, ou débito declarado nas 3 competências
   * anteriores (padrão: competência vigente). Lança FonteIndisponivelError se
   * a carga de alguma fonte falhar — nunca devolve [] por falha de carga.
   *
   * A regra vive em conferences/modules/ClientesSemDCTFComMovimentoModule —
   * este método só delega, para a rota /host-dados e o card de conferências
   * darem sempre o mesmo resultado. (A versão anterior olhava o movimento do
   * mês ANTERIOR e ainda refazia uma query por cliente para "validar" o
   * próprio resultado.)
   */
  async listarClientesSemDCTFComMovimento(ano?: number, mes?: number): Promise<ClienteSemDCTFComMovimento[]> {
    return listarClientesSemDCTFComMovimento(ano, mes);
  }

  /**
   * Lista lançamentos de host_dados para um cliente (CNPJ limpo),
   * opcionalmente filtrando por ano/mes.
   */
  async listarLancamentosPorCliente(params: {
    cnpj: string;
    ano?: number;
    mes?: number;
  }): Promise<{
    ano: number;
    mes: number;
    competencia: string;
    cod_emp: number | null;
    razao: string;
    cnpj: string;
    relatorio: string;
    tipo: string;
    especie: string | null;
    movimentacao: number;
  }[]> {
    const cnpjLimpo = params.cnpj.replace(/\D/g, '');

    const filters: string[] = [];
    const values: any[] = [];

    // Comparar sempre CNPJ limpo, independente de como veio do Firebird historicamente
    filters.push("REPLACE(REPLACE(REPLACE(h.cnpj, '.', ''), '/', ''), '-', '') = ?");
    values.push(cnpjLimpo);

    if (params.ano) {
      filters.push('h.ano = ?');
      values.push(params.ano);
    }

    if (params.mes) {
      filters.push('h.mes = ?');
      values.push(params.mes);
    }

    const whereClause = filters.length > 0 ? `WHERE ${filters.join(' AND ')}` : '';

    const rows = await executeQuery<{
      ano: number;
      mes: number;
      cod_emp: number | null;
      razao: string;
      cnpj: string;
      relatorio: string;
      tipo: string;
      especie: string | null;
      movimentacao: number;
    }>(
      `
      SELECT
        h.ano,
        h.mes,
        h.cod_emp,
        h.razao,
        h.cnpj,
        h.relatorio,
        h.tipo,
        h.especie,
        h.movimentacao
      FROM host_dados h
      ${whereClause}
      ORDER BY h.ano DESC, h.mes DESC, h.relatorio, h.tipo, h.especie
      `,
      values,
    );

    return rows.map((row) => ({
      ...row,
      competencia: `${String(row.mes).padStart(2, '0')}/${row.ano}`,
    }));
  }
}
