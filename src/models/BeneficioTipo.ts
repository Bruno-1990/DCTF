/**
 * Modelo BeneficioTipo - Tabela mestra de tipos de benefício fiscal.
 *
 * Catálogo/domínio dos tipos (ex.: SUBSTITUTO, FUNDAP, COMPETE), distinto da
 * coluna string clientes.beneficios_fiscais. Nomes sempre em MAIÚSCULO e únicos.
 */

import { executeQuery } from '../config/mysql';

const TABLE_NAME = 'beneficios';

export interface IBeneficioTipo {
  id: number;
  nome: string;
  /** Nome mostrado nas telas; o valor gravado no cliente continua `nome`. */
  nome_exibicao: string | null;
}

/**
 * Nome oficial (planilha da SEFAZ) → nome exibido, alinhado ao catálogo do
 * OneClick. Só muda a exibição: `clientes.beneficios_fiscais` continua com o
 * nome oficial, que é o que a comparação com a planilha usa.
 */
export const NOMES_EXIBICAO_PADRAO: Record<string, string> = {
  'COMPETE SETOR COML ATACADISTA': 'COMPETE ATACADISTA',
  'COMP SETOR VENDA NÃO PRESENC': 'COMPETE E-COMMERCE',
};

export class BeneficioTipo {
  constructor() {
    this.ensureTableExists().catch(() => {});
  }

  private async ensureTableExists(): Promise<void> {
    try {
      await executeQuery(`
        CREATE TABLE IF NOT EXISTS ${TABLE_NAME} (
          id INT UNSIGNED NOT NULL AUTO_INCREMENT,
          nome VARCHAR(120) NOT NULL,
          ativo TINYINT(1) NOT NULL DEFAULT 1,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          UNIQUE KEY uq_beneficios_nome (nome)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      const cols = await executeQuery<{ n: number }>(
        `SELECT COUNT(*) AS n FROM information_schema.columns
          WHERE table_schema = DATABASE() AND table_name = '${TABLE_NAME}' AND column_name = 'nome_exibicao'`
      );
      if (!Number(cols[0]?.n)) {
        await executeQuery(`ALTER TABLE ${TABLE_NAME} ADD COLUMN nome_exibicao VARCHAR(120) NULL AFTER nome`);
      }
      // Preenche só onde ainda não há nome de exibição (não sobrescreve ajuste manual).
      for (const [nome, exibicao] of Object.entries(NOMES_EXIBICAO_PADRAO)) {
        await executeQuery(
          `UPDATE ${TABLE_NAME} SET nome_exibicao = ? WHERE nome = ? AND nome_exibicao IS NULL`,
          [exibicao, nome]
        );
      }
      // Tipo antigo que virou só nome de exibição de outro, e que nenhum cliente
      // ativo usa mais, sai da lista — senão a tela mostraria "COMPETE ATACADISTA" duas vezes.
      await executeQuery(
        `UPDATE ${TABLE_NAME} b
            SET b.ativo = 0
          WHERE b.ativo = 1
            AND b.nome IN (SELECT x.nome_exibicao FROM (SELECT nome_exibicao FROM ${TABLE_NAME} WHERE nome_exibicao IS NOT NULL) x)
            AND NOT EXISTS (
              SELECT 1 FROM clientes c
               WHERE c.ativo = 1
                 AND CONCAT(',', REPLACE(UPPER(c.beneficios_fiscais), ', ', ','), ',') COLLATE utf8mb4_unicode_ci
                     LIKE CONCAT('%,', b.nome, ',%')
            )`
      );
    } catch (err: any) {
      console.warn('[BENEFICIO_TIPO] ensureTable:', err.message);
    }
  }

  async listar(): Promise<IBeneficioTipo[]> {
    return executeQuery<IBeneficioTipo>(
      `SELECT id, nome, nome_exibicao FROM ${TABLE_NAME} WHERE ativo = 1 ORDER BY COALESCE(nome_exibicao, nome) ASC`
    );
  }

  async upsert(nome: string): Promise<IBeneficioTipo> {
    const normalizado = (nome ?? '').trim().toUpperCase();
    if (!normalizado) {
      throw new Error('Nome do benefício é obrigatório.');
    }

    await executeQuery(
      `INSERT INTO ${TABLE_NAME} (nome, nome_exibicao) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE nome = VALUES(nome), ativo = 1,
         nome_exibicao = COALESCE(nome_exibicao, VALUES(nome_exibicao))`,
      [normalizado, NOMES_EXIBICAO_PADRAO[normalizado] ?? null]
    );

    const rows = await executeQuery<IBeneficioTipo>(
      `SELECT id, nome, nome_exibicao FROM ${TABLE_NAME} WHERE nome = ?`,
      [normalizado]
    );
    return rows[0];
  }
}
