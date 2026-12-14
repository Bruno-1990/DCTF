/**
 * A4 — falha na carga de UMA fonte não derruba o summary.
 * O banco é simulado (jest.mock): nenhuma conexão real.
 */
jest.mock('../../src/config/mysql', () => ({
  executeQuery: jest.fn(),
}));

import { executeQuery } from '../../src/config/mysql';
import { gerarResumoConferencias } from '../../src/services/conferences/ConferenceModulesService';

const brt = (iso: string) => new Date(`${iso}-03:00`);
const HOJE = brt('2026-12-11T10:00:00');

const CLIENTES = [
  {
    id: 'c1',
    cnpj_limpo: '11111111000111',
    razao_social: 'ALFA',
    regime_tributario: 'LUCRO PRESUMIDO',
    tipo_empresa: 'Matriz',
    situacao_cadastral: 'ATIVA',
    ativo: 1,
    abertura: '2010-01-01',
  },
];
const DECLARACOES = [
  { id: 'd1', cnpj: '22222222000122', periodo_apuracao: '2026-04', tipo: 'Original', situacao: 'Ativa', data_transmissao: brt('2026-04-29T10:00:00'), categoria: 'Geral' },
];
const MOVIMENTOS = [{ cnpj: '11111111000111', ano: 2026, mes: 11, relatorio: 'FPG', total: 3, cod_emp: 1 }];

function simularBanco(falhar: 'hostDados' | 'declaracoes' | null) {
  (executeQuery as jest.Mock).mockImplementation(async (sql: string) => {
    if (/FROM host_dados h/.test(sql)) {
      if (falhar === 'hostDados') throw new Error('host_dados fora do ar');
      return MOVIMENTOS;
    }
    if (/FROM dctf_declaracoes\s+WHERE/.test(sql)) {
      if (falhar === 'declaracoes') throw new Error('dctf_declaracoes fora do ar');
      return DECLARACOES;
    }
    if (/FROM clientes/.test(sql)) return CLIENTES;
    return [{ d_c: null, d_u: null, h_c: null, h_u: null }];
  });
}

describe('summary com fonte de dados indisponível', () => {
  afterEach(() => (executeQuery as jest.Mock).mockReset());

  it('host_dados falha: cards de pendência vazios com erro e totais indisponíveis (nada de zero silencioso)', async () => {
    simularBanco('hostDados');
    const r = await gerarResumoConferencias(HOJE);
    const modulos = r.erros.map((e) => e.modulo);
    expect(modulos).toEqual(
      expect.arrayContaining([
        'carga:hostDados',
        'clientesSemDCTFVigente',
        'clientesSemDCTFComMovimento',
        'clientesSemMovimentacao',
        'competenciasAnterioresVencidas',
        'clientesDispensadosDCTF',
      ]),
    );
    expect(r.modulos.clientesSemDCTFVigente).toEqual([]);
    expect(r.modulos.competenciasAnterioresVencidas).toEqual([]);
    expect(r.modulos.clientesDispensadosDCTF).toEqual([]);
    expect(r.totais.disponivel).toBe(false);
    expect(r.totais.clientesComPendencia).toBeNull();
    expect(r.totais.aVencer).toBeNull();
    // o que não depende de host_dados segue
    expect(modulos).not.toContain('dctfsForaDoPrazo');
  });

  it('declarações falham: cards dependentes vazios com erro; a página não cai', async () => {
    simularBanco('declaracoes');
    const r = await gerarResumoConferencias(HOJE);
    const modulos = r.erros.map((e) => e.modulo);
    expect(modulos).toEqual(
      expect.arrayContaining(['carga:declaracoes', 'clientesSemDCTFVigente', 'competenciasAnterioresVencidas', 'dctfsForaDoPrazo', 'foraDoCadastro']),
    );
    expect(r.modulos.clientesSemDCTFVigente).toEqual([]);
    expect(r.modulos.competenciasAnterioresVencidas).toEqual([]);
    expect(r.totais.disponivel).toBe(false);
    expect(r.totais.clientesComPendencia).toBeNull();
  });

  it('tudo ok: sem erros, fora do cadastro em grupo próprio', async () => {
    simularBanco(null);
    const r = await gerarResumoConferencias(HOJE);
    expect(r.erros).toEqual([]);
    expect(r.modulos.clientesSemDCTFComMovimento.map((i) => i.cnpj)).toEqual(['11111111000111']);
    expect(r.regras.simplesSoFolhaQuebraDispensa).toBe(true); // padrão: ligada
    expect(r.totais.disponivel).toBe(true);
    expect(r.totais.informativos).toEqual({ semMovimentacao: 0, emAndamento: 0, dispensados: 0 });
    expect(r.alertasCadastro.matrizesNaoCadastradas).toEqual([]);
    expect(r.dadosAtualizadosEm.declaracoes).toBe(brt('2026-04-29T10:00:00').toISOString());
  });
});
