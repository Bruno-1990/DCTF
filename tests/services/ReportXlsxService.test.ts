import ExcelJS from 'exceljs';
import ReportXlsxService from '../../src/services/reports/ReportXlsxService';
import ReportDataFactory from '../../src/services/reports/ReportDataFactory';
import {
  ReportDataEnvelope,
  ClientesReportData,
  ReportFilterOptions,
} from '../../src/types';

jest.mock('../../src/services/reports/ReportDataFactory', () => ({
  __esModule: true,
  default: {
    build: jest.fn(),
  },
}));

describe('ReportXlsxService', () => {
  const buildMock = (ReportDataFactory.build as unknown as jest.Mock).mockImplementation(async (_type: string, _options: ReportFilterOptions) => {
    const envelope: ReportDataEnvelope<ClientesReportData> = {
      type: 'clientes',
      generatedAt: new Date().toISOString(),
      filters: {},
      data: {
        items: [
          {
            id: '1',
            businessName: 'Empresa Alfa',
            cnpj: '00.111.222/0001-33',
            cnpjLimpo: '00111222000133',
            totalDeclaracoes: 4,
            ultimoPeriodo: '10/2025',
            ultimoEnvio: '2025-11-02T00:00:00.000Z',
            valores: {
              debitoTotal: 15000,
              saldoTotal: 5000,
            },
            statusSummary: {
              concluido: 2,
              pendente: 1,
              processando: 1,
              erro: 0,
            },
          },
          {
            id: '2',
            businessName: 'Empresa Beta',
            cnpj: '11.222.333/0001-44',
            cnpjLimpo: '11222333000144',
            totalDeclaracoes: 3,
            ultimoPeriodo: '09/2025',
            ultimoEnvio: undefined,
            valores: {
              debitoTotal: 8000,
              saldoTotal: 1500,
            },
            statusSummary: {
              concluido: 1,
              pendente: 1,
              processando: 0,
              erro: 1,
            },
          },
        ],
        totals: {
          clientes: 2,
          declaracoes: 7,
          debitoTotal: 23000,
          saldoTotal: 6500,
        },
      },
    };
    return envelope;
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('gera XLSX com cabeçalho formatado, freeze e alinhamento central', async () => {
    const buffer = await ReportXlsxService.generate('clientes', {});

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as any);

    const worksheet = workbook.worksheets[0];
    expect(worksheet).toBeDefined();
    expect(worksheet.name).toBe('Relatório');
    expect(worksheet.rowCount).toBe(1 + 2); // Cabeçalho + 2 registros

    const view = worksheet.views?.[0];
    expect(view?.state).toBe('frozen');
    expect((view as any)?.ySplit).toBe(1);

    // Alturas: o serviço tem DOIS perfis — DCTF (25/20, mais compacto por ter
    // muitas linhas) e os demais relatórios (30/25). Este teste exercita
    // 'clientes', logo o perfil largo. O teste guardava 22/18, de quando havia
    // um perfil só, e passou a falhar quando a distinção foi criada.
    const headerRow = worksheet.getRow(1);
    expect(headerRow.height).toBe(30);
    headerRow.eachCell(cell => {
      expect(cell.font?.bold).toBe(true);
      if (!cell.fill || cell.fill.type !== 'pattern') {
        throw new Error('Cabeçalho deve possuir preenchimento sólido');
      }
      expect(cell.fill.fgColor?.argb).toBe('FF538DD5');
      expect(cell.alignment?.horizontal).toBe('center');
      expect(cell.alignment?.vertical).toBe('middle');
    });

    const dataRow = worksheet.getRow(2);
    expect(dataRow.height).toBe(25);
    dataRow.eachCell(cell => {
      expect(cell.alignment?.horizontal).toBe('center');
      expect(cell.alignment?.vertical).toBe('middle');
    });

    worksheet.columns?.forEach(column => {
      expect(column.width).toBeGreaterThanOrEqual(12);
    });
  });

  it('relatório DCTF: cor da linha por status e aba Legenda com as 4 cores', async () => {
    const STATUS = ['OK', 'REVISAR', 'A_CONFERIR', 'A_VENCER'] as const;
    const COR: Record<string, string> = {
      OK: 'FFC6EFCE',
      REVISAR: 'FFFFF2CC',
      A_CONFERIR: 'FFDDEBF7',
      A_VENCER: 'FFEDEDED',
    };
    buildMock.mockImplementationOnce(async () => ({
      type: 'dctf',
      generatedAt: new Date().toISOString(),
      filters: {},
      data: {
        items: STATUS.map((statusDctf, i) => ({
          cnpj: `00.000.00${i}/0001-00`,
          razaoSocial: `Empresa ${statusDctf}`,
          statusDctf,
          descricao: `descrição ${statusDctf}`,
          competencia: '11/2026',
          periodoApuracao: '11/2026',
          movimentacaoFiscal: false,
          movimentacaoTrabalhista: false,
          movimentacaoContabil: false,
          totalMovimentacoes: 0,
        })),
        totals: { clientes: STATUS.length },
      },
    }));

    const buffer = await ReportXlsxService.generate('dctf', {});
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as any);

    const relatorio = workbook.getWorksheet('Relatório')!;
    const colStatus = (relatorio.getRow(1).values as unknown[]).indexOf('Status DCTF');
    expect(colStatus).toBeGreaterThan(0);
    for (let r = 2; r <= 1 + STATUS.length; r++) {
      const row = relatorio.getRow(r);
      const status = String(row.getCell(colStatus).value);
      row.eachCell((cell) => {
        expect(cell.fill?.type).toBe('pattern');
        expect((cell.fill as ExcelJS.FillPattern).fgColor?.argb).toBe(COR[status]);
      });
    }

    const legenda = workbook.getWorksheet('Legenda')!;
    expect(legenda).toBeDefined();
    expect(legenda.getRow(1).getCell(1).value).toBe('Status DCTF');
    expect(legenda.rowCount).toBe(1 + STATUS.length);
    for (let r = 2; r <= legenda.rowCount; r++) {
      const row = legenda.getRow(r);
      const status = String(row.getCell(1).value);
      expect(Object.keys(COR)).toContain(status);
      expect((row.getCell(1).fill as ExcelJS.FillPattern).fgColor?.argb).toBe(COR[status]);
      expect(String(row.getCell(2).value).length).toBeGreaterThan(10);
    }
  });

  it('outros relatórios não ganham aba Legenda', async () => {
    const buffer = await ReportXlsxService.generate('clientes', {});
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as any);
    expect(workbook.getWorksheet('Legenda')).toBeUndefined();
  });
});
