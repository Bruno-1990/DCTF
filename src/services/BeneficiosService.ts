/**
 * Serviço de Benefícios — parsing de planilha CSV/XLSX e importação (Compete + Invest)
 */

import * as XLSX from 'xlsx';
import { BeneficioCompete, IBeneficioCompete } from '../models/Beneficio';
import { BeneficioInvest, IBeneficioInvest } from '../models/BeneficioInvest';
import { BeneficioTipo } from '../models/BeneficioTipo';
import { OneClickService } from './OneClickService';
import { ProgramaBeneficio, mesclarBeneficios, mesmosBeneficios, corrigirMojibake } from './beneficiosSincronizacao';

export interface AlteracaoBeneficio {
  cliente_id: string;
  cnpj: string;
  razao_social: string;
  antes: string | null;
  depois: string | null;
}

// ─── Helpers de data ───

function isValidDate(y: number, m: number, d: number): boolean {
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
}

function toISODate(y: number, m: number, d: number): string | null {
  if (!isValidDate(y, m, d)) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function parseDate(value: any): string | null {
  if (value == null || value === '') return null;
  if (value instanceof Date) {
    if (isNaN(value.getTime())) return null;
    return toISODate(value.getFullYear(), value.getMonth() + 1, value.getDate());
  }
  if (typeof value === 'number') {
    if (value < 1 || value > 2958465) return null;
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed) return toISODate(parsed.y, parsed.m, parsed.d);
    return null;
  }
  const str = String(value).trim().replace(/\u00A0/g, ' ');
  if (!str) return null;
  const brMatch = str.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/);
  if (brMatch) return toISODate(parseInt(brMatch[3]), parseInt(brMatch[2]), parseInt(brMatch[1]));
  const isoMatch = str.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
  if (isoMatch) return toISODate(parseInt(isoMatch[1]), parseInt(isoMatch[2]), parseInt(isoMatch[3]));
  const nativeParsed = new Date(str);
  if (!isNaN(nativeParsed.getTime())) return toISODate(nativeParsed.getFullYear(), nativeParsed.getMonth() + 1, nativeParsed.getDate());
  return null;
}

// ─── Parser genérico de planilha ───

function parseRows(buffer: Buffer, filename: string): any[][] {
  const ext = filename.split('.').pop()?.toLowerCase();

  if (ext === 'csv') {
    // Detectar encoding
    let content = buffer.toString('utf-8');
    if (content.includes('�')) content = buffer.toString('latin1');

    // Detectar separador pela primeira linha
    const firstLine = content.split(/\r?\n/)[0] || '';
    const sep = (firstLine.match(/;/g) || []).length >= (firstLine.match(/,/g) || []).length ? ';' : ',';

    // Usar xlsx para parsear CSV — respeita aspas e quebras de linha dentro de campos
    // type 'string': o texto já está decodificado. Passar um Buffer fazia o xlsx
    // ler os bytes UTF-8 como latin1 e gravar "NÃO" como "NÃO".
    const workbook = XLSX.read(content, { type: 'string', raw: true, FS: sep });
    const sheetName = workbook.SheetNames[0];
    return XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, raw: true, defval: null });
  }

  const workbook = XLSX.read(buffer, { type: 'buffer', raw: true });
  const sheetName = workbook.SheetNames[0];
  return XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, raw: true, defval: null });
}

/** "Data de Início da Vigência" → "data_inicio_vigencia" (mesmo formato dos campos). */
export function normalizarCabecalho(h: any): string {
  return String(h ?? '')
    .replace(/^\uFEFF/, '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter(w => w && !['de', 'da', 'do', 'das', 'dos', 'e'].includes(w))
    .join('_');
}

/**
 * Em que coluna da planilha está cada campo. Procura pelo nome do cabeçalho —
 * a SEFAZ às vezes tira ou acrescenta coluna (ex.: a lista do Invest de 11/2026
 * veio sem "Base Legal"), e ler por posição deslizava tudo uma casa: o CNPJ
 * recebia a Inscrição Estadual e nada casava. Campo sem cabeçalho reconhecido
 * só usa a posição se a planilha tiver exatamente o número de colunas esperado.
 */
export function resolverColunas(cabecalho: any[], columnMap: string[]): Map<string, number> {
  const porNome = new Map<string, number>();
  cabecalho.forEach((h, i) => {
    const n = normalizarCabecalho(h);
    if (n && !porNome.has(n)) porNome.set(n, i);
  });
  const mesmoTamanho = cabecalho.filter(h => String(h ?? '').trim() !== '').length === columnMap.length;
  const indices = new Map<string, number>();
  columnMap.forEach((field, pos) => {
    const i = porNome.get(field);
    if (i !== undefined) indices.set(field, i);
    else if (mesmoTamanho) indices.set(field, pos);
  });
  return indices;
}

function mapRows<T>(rows: any[][], columnMap: string[], dateFields: Set<string>, requiredFields: string[]): T[] {
  if (rows.length < 2) throw new Error('Planilha vazia ou sem dados (apenas cabeçalho).');
  const indices = resolverColunas(rows[0] ?? [], columnMap);
  const faltando = requiredFields.filter(f => !indices.has(f));
  if (faltando.length) {
    throw new Error(`Colunas obrigatórias não encontradas no cabeçalho da planilha: ${faltando.join(', ')}.`);
  }
  const dataRows = rows.slice(1).filter(row => row.some(cell => cell != null && cell !== ''));

  const registros = dataRows
    .map(row => {
      const record: any = {};
      columnMap.forEach(field => {
        const index = indices.get(field);
        let value = index === undefined ? null : (row[index] ?? null);
        if (dateFields.has(field)) {
          value = parseDate(value);
        } else if (value != null) {
          value = String(value).trim() || null;
        }
        record[field] = value;
      });
      return record;
    })
    .filter(r => requiredFields.every(f => r[f]));

  // Trava contra coluna trocada: se a maioria dos "CNPJ" não tem 14 dígitos,
  // a planilha mudou de formato — melhor recusar do que gravar lixo.
  if (columnMap.includes('cnpj') && registros.length) {
    const validos = registros.filter((r: any) => String(r.cnpj ?? '').replace(/\D/g, '').length === 14).length;
    if (validos < registros.length / 2) {
      throw new Error('A coluna CNPJ da planilha não contém CNPJs válidos — o formato do arquivo mudou. Nada foi importado.');
    }
  }
  return registros as T[];
}

// ─── Compete ───

const COMPETE_COLUMNS: string[] = [
  'razao_social', 'inscricao_estadual', 'cnpj', 'municipio',
  'portaria_inclusao', 'data_portaria', 'portaria_exclusao', 'data_portaria_exclusao',
  'contrato', 'processo', 'processo_inclusao', 'processo_exclusao',
  'data_inicio', 'data_final',
];

const COMPETE_DATE_FIELDS = new Set(['data_portaria', 'data_portaria_exclusao', 'data_inicio', 'data_final']);

// ─── Invest ───

const INVEST_COLUMNS: string[] = [
  'numero', 'data_cadastro', 'processo', 'ementa', 'base_legal', 'tipo',
  'cnpj', 'inscricao_estadual', 'razao_social', 'municipio', 'situacao',
  'data_assinatura', 'data_publicacao_dio', 'data_inicio_vigencia', 'data_final_vigencia',
  'data_prorrogacao', 'data_cancelamento', 'data_suspensao', 'data_revogacao',
];

const INVEST_DATE_FIELDS = new Set([
  'data_cadastro', 'data_assinatura', 'data_publicacao_dio',
  'data_inicio_vigencia', 'data_final_vigencia',
  'data_prorrogacao', 'data_cancelamento', 'data_suspensao', 'data_revogacao',
]);

// ─── Service ───

export class BeneficiosService {
  private competeModel = new BeneficioCompete();
  private investModel = new BeneficioInvest();
  private tipoModel = new BeneficioTipo();

  // ─── Tipos (tabela mestra) ───

  async listarTipos() {
    return this.tipoModel.listar();
  }

  async criarTipo(nome: string) {
    return this.tipoModel.upsert(nome);
  }

  // ─── Compete ───

  parseCompete(buffer: Buffer, filename: string) {
    const rows = parseRows(buffer, filename);
    return mapRows<Omit<IBeneficioCompete, 'id' | 'created_at' | 'updated_at'>>(
      rows, COMPETE_COLUMNS, COMPETE_DATE_FIELDS, ['razao_social', 'cnpj']
    );
  }

  async importarCompete(buffer: Buffer, filename: string): Promise<{ importados: number; total: number }> {
    const registros = this.parseCompete(buffer, filename);
    await this.competeModel.limparTudo();
    const result = await this.competeModel.importarLote(registros);
    if (!result.success) throw new Error(result.error || 'Erro ao importar');
    return { importados: result.data!.importados, total: registros.length };
  }

  async listarCompete(page = 1, limit = 50, busca?: string) {
    const { mysqlPool } = await import('../config/mysql');
    const offset = (page - 1) * limit;
    let where = '';
    const params: any[] = [];
    if (busca) {
      where = `WHERE razao_social LIKE ? OR cnpj LIKE ? OR municipio LIKE ?`;
      const like = `%${busca}%`;
      params.push(like, like, like);
    }
    const [countRows] = await mysqlPool.query<any[]>(`SELECT COUNT(*) as total FROM beneficio_compete ${where}`, params);
    const total = countRows[0]?.total || 0;
    const [dataRows] = await mysqlPool.query<any[]>(
      `SELECT * FROM beneficio_compete ${where} ORDER BY razao_social ASC LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    return { items: dataRows, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  async comparacaoCompete(page = 1, limit = 50, busca?: string) {
    return this.comOneClick(await this.competeModel.listarComparacao(page, limit, busca));
  }

  async limparCompete() { return this.competeModel.limparTudo(); }

  // ─── Invest ───

  parseInvest(buffer: Buffer, filename: string) {
    const rows = parseRows(buffer, filename);
    return mapRows<Omit<IBeneficioInvest, 'id' | 'created_at' | 'updated_at'>>(
      rows, INVEST_COLUMNS, INVEST_DATE_FIELDS, ['razao_social', 'cnpj']
    );
  }

  async importarInvest(buffer: Buffer, filename: string): Promise<{ importados: number; total: number }> {
    const registros = this.parseInvest(buffer, filename);
    await this.investModel.limparTudo();
    const result = await this.investModel.importarLote(registros);
    if (!result.success) throw new Error(result.error || 'Erro ao importar');
    return { importados: result.data!.importados, total: registros.length };
  }

  async listarInvest(page = 1, limit = 50, busca?: string) {
    const { mysqlPool } = await import('../config/mysql');
    const offset = (page - 1) * limit;
    let where = '';
    const params: any[] = [];
    if (busca) {
      where = `WHERE razao_social LIKE ? OR cnpj LIKE ? OR municipio LIKE ?`;
      const like = `%${busca}%`;
      params.push(like, like, like);
    }
    const [countRows] = await mysqlPool.query<any[]>(`SELECT COUNT(*) as total FROM beneficio_invest ${where}`, params);
    const total = countRows[0]?.total || 0;
    const [dataRows] = await mysqlPool.query<any[]>(
      `SELECT * FROM beneficio_invest ${where} ORDER BY razao_social ASC LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    return { items: dataRows, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  async comparacaoInvest(page = 1, limit = 50, busca?: string) {
    return this.comOneClick(await this.investModel.listarComparacao(page, limit, busca));
  }

  async limparInvest() { return this.investModel.limparTudo(); }

  // ─── Coluna OneClick da comparação (só exibição) ───

  /**
   * Acrescenta a cada linha da página o benefício como está no OneClick, casado
   * pelo CNPJ. Se o OneClick não responder, a comparação segue sem a coluna e
   * `oneclickErro` diz o motivo — a tela não pode cair por causa dele.
   */
  private async comOneClick<T extends { cnpj: string }>(resultado: { items: T[]; pagination: any }) {
    try {
      const { mapa, fonte } = await new OneClickService().buscarBeneficiosPorCnpjs(resultado.items.map(i => i.cnpj));
      return {
        ...resultado,
        items: resultado.items.map(i => ({ ...i, beneficio_oneclick: mapa.get(i.cnpj)?.join(', ') ?? null })),
        oneclickErro: null as string | null,
        oneclickAviso: fonte === 'beneficio_icms'
          ? 'Sem permissão de leitura nos Benefícios Fiscais do OneClick: a coluna mostra só o campo antigo "benefício ICMS".'
          : null as string | null,
      };
    } catch (err: any) {
      console.warn('[BENEFICIOS] OneClick indisponível na comparação:', err?.message);
      return {
        ...resultado,
        items: resultado.items.map(i => ({ ...i, beneficio_oneclick: null })),
        oneclickErro: 'Não foi possível consultar o OneClick agora.',
        oneclickAviso: null as string | null,
      };
    }
  }

  // ─── Atualizar cadastro pela planilha ("Atualizar todos") ───

  /**
   * Leva para `clientes.beneficios_fiscais` o que a planilha do programa diz, só
   * para os clientes ativos que aparecem nela (os mesmos da comparação). Troca a
   * parte do programa e preserva os outros benefícios do cliente. Com
   * `aplicar = false` só calcula o que mudaria, sem gravar nada.
   */
  async sincronizarCadastro(programa: ProgramaBeneficio, aplicar: boolean): Promise<{
    programa: ProgramaBeneficio; aplicado: boolean; analisados: number; alteracoes: AlteracaoBeneficio[];
  }> {
    const { mysqlPool } = await import('../config/mysql');
    const sql = programa === 'compete'
      ? `SELECT c.id, c.cnpj_limpo, c.razao_social, c.beneficios_fiscais,
                p.contrato AS beneficio,
                (COALESCE(TRIM(p.portaria_exclusao), '') = '' AND (p.data_final IS NULL OR p.data_final >= CURDATE())) AS vigente
           FROM clientes c
           JOIN beneficio_compete p ON c.cnpj_limpo = REPLACE(REPLACE(REPLACE(p.cnpj, '.', ''), '/', ''), '-', '')
          WHERE c.ativo = 1`
      : `SELECT c.id, c.cnpj_limpo, c.razao_social, c.beneficios_fiscais,
                'INVEST' AS beneficio,
                (p.situacao = 'Ativo') AS vigente
           FROM clientes c
           JOIN beneficio_invest p ON c.cnpj_limpo = REPLACE(REPLACE(REPLACE(p.cnpj, '.', ''), '/', ''), '-', '')
          WHERE c.ativo = 1`;
    const [rows] = await mysqlPool.query<any[]>(sql);

    const porCliente = new Map<string, { cnpj: string; razao: string; atual: string | null; daPlanilha: string[] }>();
    for (const r of rows) {
      let item = porCliente.get(r.id);
      if (!item) {
        item = { cnpj: r.cnpj_limpo, razao: r.razao_social, atual: r.beneficios_fiscais ?? null, daPlanilha: [] };
        porCliente.set(r.id, item);
      }
      if (Number(r.vigente) === 1 && r.beneficio) item.daPlanilha.push(corrigirMojibake(String(r.beneficio)));
    }

    const alteracoes: AlteracaoBeneficio[] = [];
    for (const [id, c] of porCliente) {
      const depois = mesclarBeneficios(c.atual, c.daPlanilha, programa);
      if (!mesmosBeneficios(c.atual, depois)) {
        alteracoes.push({ cliente_id: id, cnpj: c.cnpj, razao_social: c.razao, antes: c.atual, depois });
      }
    }
    alteracoes.sort((a, b) => a.razao_social.localeCompare(b.razao_social));

    if (aplicar && alteracoes.length) {
      const conn = await mysqlPool.getConnection();
      try {
        await conn.beginTransaction();
        for (const a of alteracoes) {
          await conn.query('UPDATE clientes SET beneficios_fiscais = ? WHERE id = ?', [a.depois, a.cliente_id]);
        }
        await conn.commit();
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }
      // Nomes novos entram na lista mestra de tipos (usada no cadastro de clientes).
      const nomes = new Set(alteracoes.flatMap(a => (a.depois ?? '').split(',').map(s => s.trim()).filter(Boolean)));
      for (const nome of nomes) await this.tipoModel.upsert(nome);
    }

    return { programa, aplicado: aplicar && alteracoes.length > 0, analisados: porCliente.size, alteracoes };
  }
}
