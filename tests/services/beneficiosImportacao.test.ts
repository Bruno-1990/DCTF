import * as fs from 'fs';
import { BeneficiosService, normalizarCabecalho, resolverColunas } from '../../src/services/BeneficiosService';

const INVEST_SEM_BASE_LEGAL = Buffer.from(
  'Número;Data do Cadastro;Processo;Ementa;Tipo;CNPJ;Inscrição Estadual;Razão Social;Município;Situação;Data de Assinatura;Data de Publicação DIO;Data de Início da Vigência;Data Final da Vigência;Data de Prorrogação;Data de Cancelamento;Data de Suspensão;Data de Revogação\r\n' +
  '103/2025;26/11/2025;2025-WQV02;Ampliação de fábrica;Indústria;11.222.333/0001-81;000.000.00-0;EMPRESA TESTE LTDA;Afonso Cláudio;Ativo;19/11/2025;;01/12/2025;;;;;\r\n',
  'latin1',
);

describe('importação de planilhas de benefícios', () => {
  it('normaliza cabeçalho para o nome do campo', () => {
    expect(normalizarCabecalho('Data de Início da Vigência')).toBe('data_inicio_vigencia');
    expect(normalizarCabecalho('\uFEFFRazão Social')).toBe('razao_social');
  });

  it('acha as colunas pelo nome mesmo faltando uma (Invest 11/2026 sem "Base Legal")', () => {
    const [r] = new BeneficiosService().parseInvest(INVEST_SEM_BASE_LEGAL, 'invest.csv');
    expect(r.cnpj).toBe('11.222.333/0001-81');
    expect(r.razao_social).toBe('EMPRESA TESTE LTDA');
    expect(r.municipio).toBe('Afonso Cláudio');
    expect(r.situacao).toBe('Ativo');
    expect((r as any).base_legal).toBeNull();
  });

  it('sem cabeçalho reconhecido e mesmo número de colunas, usa a posição', () => {
    const idx = resolverColunas(['A', 'B', 'C'], ['razao_social', 'cnpj', 'municipio']);
    expect(idx.get('cnpj')).toBe(1);
  });

  it('recusa planilha cujo CNPJ não é CNPJ', () => {
    const ruim = Buffer.from('CNPJ;Razão Social\r\n081.270.46-1;X\r\n083.172.45-9;Y\r\n', 'latin1');
    expect(() => new BeneficiosService().parseInvest(ruim, 'x.csv')).toThrow(/CNPJ/);
  });

  const real = 'C:/Users/bruno/Desktop/Invest - ES - Ativos em 11.2026.csv';
  (fs.existsSync(real) ? it : it.skip)('lê o arquivo real do Invest 11/2026', () => {
    const regs = new BeneficiosService().parseInvest(fs.readFileSync(real), 'invest.csv');
    const validos = regs.filter(r => String(r.cnpj).replace(/\D/g, '').length === 14);
    expect(validos.length).toBe(regs.length);
    console.log(`registros: ${regs.length}; exemplo:`, regs[0].cnpj, regs[0].razao_social, regs[0].situacao);
  });
});
