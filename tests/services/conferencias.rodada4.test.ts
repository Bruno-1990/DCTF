/**
 * Rodada 4 das conferências: status do relatório DCTF pela MESMA classificação
 * dos totais, aborto do relatório por falha de carga/cadastro, filtro de
 * inativos no painel antigo, alerta de matrizes não cadastradas e
 * informativos "indisponível" (null) em falha. Banco e modelos simulados
 * (jest.mock): nenhuma conexão real.
 */
const mockClienteFindAll = jest.fn();
const mockDctfFindAll = jest.fn();

jest.mock('../../src/config/mysql', () => ({ executeQuery: jest.fn() }));
jest.mock('../../src/models/Cliente', () => ({
  Cliente: jest.fn().mockImplementation(() => ({ findAll: mockClienteFindAll })),
}));
jest.mock('../../src/models/DCTF', () => ({
  DCTF: jest.fn().mockImplementation(() => ({ findAll: mockDctfFindAll })),
}));
jest.mock('../../src/services/HostDadosObrigacaoService', () => ({
  HostDadosObrigacaoService: jest.fn().mockImplementation(() => ({
    listarMovimentacaoPorCompetenciaPorCliente: jest.fn(async () => []),
  })),
}));

import { executeQuery } from '../../src/config/mysql';
import { ReportDataFactory } from '../../src/services/reports/ReportDataFactory';
import { gerarResumoConferencias } from '../../src/services/conferences/ConferenceModulesService';
import { fetchAllAdminDashboardRecords } from '../../src/services/AdminDashboardService';
import { montarBaseConferencia } from '../../src/services/conferences/dados/baseConferencia';
import { calcularMatrizesNaoCadastradas } from '../../src/services/conferences/modules/ForaDoCadastroModule';
import { anotarGrupos, grupoDoItem } from '../../src/services/conferences/regras/totais';
import type { DCTFReportData } from '../../src/types';

const brt = (iso: string) => new Date(`${iso}-03:00`);
const HOJE = brt('2026-12-11T10:00:00'); // vigente 11/2026 (vence 31/12): a vencer

const cli = (cnpj: string, extra: Record<string, unknown> = {}) => ({
  id: `c-${cnpj}`,
  cnpj_limpo: cnpj,
  razao_social: `Empresa ${cnpj.slice(0, 3)}`,
  regime_tributario: 'LUCRO PRESUMIDO',
  tipo_empresa: 'Matriz',
  situacao_cadastral: 'ATIVA',
  ativo: 1,
  abertura: '2010-01-01',
  ...extra,
});
let seq = 0;
const dec = (cnpj: string, periodo: string, tipo: string, tx: string, debito = 100) => ({
  id: `r4-${String(++seq).padStart(4, '0')}`,
  cnpj,
  periodo_apuracao: periodo,
  tipo,
  situacao: 'Ativa',
  data_transmissao: brt(tx),
  categoria: 'Geral',
  debito_apurado: /sem movimento|zerada/i.test(tipo) ? 0 : debito,
});
const emDia = (cnpj: string, mm: string, debito = 100) =>
  dec(cnpj, `2026-${mm}`, 'Original', `2026-${String(+mm + 1).padStart(2, '0')}-10T10:00:00`, debito);
const mov = (cnpj: string, ano: number, mes: number, relatorio: string) => ({ cnpj, ano, mes, relatorio, total: 5, cod_emp: 1 });

const A = '11000000000111'; // LP, FPG em 11, entregou até 10 → A_VENCER
const B = '12000000000112'; // LP, FPG 09-11, entregou até 08 → 09/10 omissas → REVISAR
const C = '13000000000113'; // Simples, só FISS em 11, sem débito → A_CONFERIR
const D = '14000000000114'; // "sem movimento" em 08, nada depois → dispensado → OK
const E = '15000000000115'; // em dia, sem movimento na vigente e com DCTF de 11 → OK
const ANCORA = '19000000000119'; // abre a janela em 04/2026 e fecha a coleta em 05/12

const CLIENTES = [A, B, C, D, E].map((c) => cli(c, c === C ? { regime_tributario: 'SIMPLES NACIONAL' } : {}));
const MESES = ['04', '05', '06', '07', '08', '09', '10'];
const DECLARACOES = [
  dec(ANCORA, '2026-03', 'Original', '2026-04-29T09:00:00'),
  dec(ANCORA, '2026-11', 'Original', '2026-12-05T10:00:00'),
  ...MESES.map((mm) => emDia(A, mm)),
  ...['04', '05', '06', '07', '08'].map((mm) => emDia(B, mm)),
  ...MESES.map((mm) => emDia(C, mm, 0)),
  ...['04', '05', '06', '07'].map((mm) => emDia(D, mm)),
  dec(D, '2026-08', 'Original sem movimento', '2026-09-10T10:00:00'),
  ...MESES.map((mm) => emDia(E, mm)),
  dec(E, '2026-11', 'Original', '2026-12-04T10:00:00'),
];
const MOVIMENTOS = [
  mov(A, 2026, 11, 'FPG'),
  mov(B, 2026, 9, 'FPG'),
  mov(B, 2026, 10, 'FPG'),
  mov(B, 2026, 11, 'FPG'),
  mov(C, 2026, 11, 'FISS'),
  mov(E, 2026, 10, 'FPG'),
];

function simularBanco(
  opts: { falhar?: 'hostDados' | 'declaracoes'; clientes?: unknown[]; declaracoes?: unknown[]; movimentos?: unknown[] } = {},
) {
  (executeQuery as jest.Mock).mockImplementation(async (sql: string) => {
    if (/FROM host_dados h/.test(sql)) {
      if (opts.falhar === 'hostDados') throw new Error('host_dados fora do ar');
      return opts.movimentos ?? MOVIMENTOS;
    }
    if (/FROM dctf_declaracoes\s+WHERE/.test(sql)) {
      if (opts.falhar === 'declaracoes') throw new Error('dctf_declaracoes fora do ar');
      return opts.declaracoes ?? DECLARACOES;
    }
    if (/FROM clientes/.test(sql)) return opts.clientes ?? CLIENTES;
    return [{ d_c: null, d_u: null, h_c: null, h_u: null }];
  });
}

const clientesDoModelo = () => ({
  success: true,
  data: CLIENTES.map((c) => ({ id: c.id, cnpj_limpo: c.cnpj_limpo, razao_social: c.razao_social, codigo_sci: null })),
});

beforeEach(() => {
  jest.useFakeTimers({
    now: HOJE,
    doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask'],
  });
});
afterEach(() => {
  jest.useRealTimers();
  (executeQuery as jest.Mock).mockReset();
  mockClienteFindAll.mockReset();
  mockDctfFindAll.mockReset();
});

describe('relatório DCTF: status pela mesma classificação dos totais', () => {
  it('REVISAR / A_CONFERIR / A_VENCER / OK por cliente, coerentes com os totais do summary', async () => {
    simularBanco();
    mockClienteFindAll.mockResolvedValue(clientesDoModelo());
    const env = await ReportDataFactory.build('dctf');
    const itens = (env.data as DCTFReportData).items;
    const status = (c: string) => itens.find((i) => i.cnpj.replace(/\D/g, '') === c)!;

    expect(status(A).statusDctf).toBe('A_VENCER');
    expect(status(A).descricao).toMatch(/A vencer .*vence em 20 dia/);
    expect(status(B).statusDctf).toBe('REVISAR');
    expect(status(C).statusDctf).toBe('A_CONFERIR');
    expect(status(C).descricao).toMatch(/Simples Nacional sem folha/);
    expect(status(D).statusDctf).toBe('OK');
    expect(status(D).descricao).toMatch(/sem movimento/i);
    expect(status(E).statusDctf).toBe('OK');

    const resumo = await gerarResumoConferencias(HOJE);
    const conta = (s: string) => itens.filter((i) => i.statusDctf === s).length;
    expect(conta('REVISAR')).toBe(resumo.totais.clientesComPendencia);
    expect(conta('A_CONFERIR')).toBe(resumo.totais.pendenciaAConferir);
    expect(conta('A_VENCER')).toBe(resumo.totais.aVencer);
    expect(resumo.totais).toMatchObject({ clientesComPendencia: 1, pendenciaAConferir: 1, aVencer: 1 });
  });

  it('falha de carga (host_dados) aborta o relatório', async () => {
    simularBanco({ falhar: 'hostDados' });
    mockClienteFindAll.mockResolvedValue(clientesDoModelo());
    await expect(ReportDataFactory.build('dctf')).rejects.toThrow(/Relatório DCTF não gerado: dados indisponíveis/);
  });

  it('cadastro de clientes indisponível (findAll success:false) lança erro em vez de relatório vazio', async () => {
    simularBanco();
    mockClienteFindAll.mockResolvedValue({ success: false, error: 'conexão recusada' });
    await expect(ReportDataFactory.build('dctf')).rejects.toThrow(/cadastro de clientes.*conexão recusada/);
  });
});

describe('relatório DCTF: a descrição nunca contradiz o status (grupoDoItem único)', () => {
  it('grupoDoItem: regra por origem do item', () => {
    expect(grupoDoItem({ status: 'a_vencer' }, 'vigente')).toBe('aVencer');
    expect(grupoDoItem({ status: 'a_vencer', requerAnalise: true }, 'vigente')).toBe('aConferir');
    // na vigente ainda no prazo, coleta curta não importa (o prazo não acabou)
    expect(grupoDoItem({ status: 'a_vencer', coletaAteOVencimento: true }, 'vigente')).toBe('aVencer');
    expect(grupoDoItem({ status: 'vencida' }, 'vigente')).toBe('firme');
    expect(grupoDoItem({ status: 'vencida', coletaAteOVencimento: true }, 'vigente')).toBe('aConferir');
    expect(grupoDoItem({}, 'anterior')).toBe('firme');
    expect(grupoDoItem({ requerAnalise: true }, 'anterior')).toBe('aConferir');
    expect(grupoDoItem({ requerAnalise: true }, 'foraDoPrazo')).toBe('firme');
    expect(grupoDoItem({ foraDoCadastro: true }, 'anterior')).toBe('foraDoCadastro');
  });

  it('cliente com itens de grupos diferentes: a descrição é a do grupo que venceu', async () => {
    const F = '16000000000116'; // LP, FPG 10 e 11, entregou até 09 → 10 omissa (firme) + 11 a vencer → REVISAR
    const G = '17000000000117'; // Simples, só FISS em 10 e 11, sem débito → 10 e 11 a conferir → A_CONFERIR
    const H = '18000000000118'; // LP, 10 entregue com atraso, 11 a vencer com folha → REVISAR
    const extras = [cli(F), cli(G, { regime_tributario: 'SIMPLES NACIONAL' }), cli(H)];
    const todos = [...CLIENTES, ...extras];
    simularBanco({
      clientes: todos,
      declaracoes: [
        ...DECLARACOES,
        ...['04', '05', '06', '07', '08', '09'].map((mm) => emDia(F, mm)),
        ...['04', '05', '06', '07', '08', '09'].map((mm) => emDia(G, mm, 0)),
        ...['04', '05', '06', '07', '08', '09'].map((mm) => emDia(H, mm)),
        dec(H, '2026-10', 'Original', '2026-12-02T10:00:00'),
      ],
      movimentos: [
        ...MOVIMENTOS,
        mov(F, 2026, 10, 'FPG'),
        mov(F, 2026, 11, 'FPG'),
        mov(G, 2026, 10, 'FISS'),
        mov(G, 2026, 11, 'FISS'),
        mov(H, 2026, 10, 'FPG'),
        mov(H, 2026, 11, 'FPG'),
      ],
    });
    mockClienteFindAll.mockResolvedValue({
      success: true,
      data: todos.map((c) => ({ id: c.id, cnpj_limpo: c.cnpj_limpo, razao_social: c.razao_social, codigo_sci: null })),
    });
    const itens = (((await ReportDataFactory.build('dctf')).data) as DCTFReportData).items;
    const item = (c: string) => itens.find((i) => i.cnpj.replace(/\D/g, '') === c)!;
    expect(item(F).statusDctf).toBe('REVISAR');
    expect(item(G).statusDctf).toBe('A_CONFERIR');
    expect(item(H).statusDctf).toBe('REVISAR');
    expect(item(H).descricao).not.toMatch(/^A vencer/);

    for (const i of itens) {
      if (i.statusDctf === 'A_CONFERIR') expect(i.descricao).toMatch(/^A conferir/);
      else if (i.statusDctf === 'A_VENCER') expect(i.descricao).toMatch(/^A vencer/);
      else expect(i.descricao).not.toMatch(/^A (conferir|vencer)/);
    }
  });
});

describe('summary: grupo do item e do cliente prontos para o frontend', () => {
  it('cada item das listas classificadas traz `grupo` (do item) e `grupoCliente` (do CNPJ)', async () => {
    simularBanco();
    const r = await gerarResumoConferencias(HOJE);
    const m = r.modulos;
    const listas = [m.clientesSemDCTFVigente, m.clientesSemDCTFComMovimento, m.competenciasAnterioresVencidas, m.dctfsForaDoPrazo];
    for (const lista of listas) for (const i of lista) {
      expect(i.grupo).toEqual(expect.stringMatching(/^(firme|aConferir|aVencer|foraDoCadastro)$/));
      expect(i.grupoCliente).not.toBeNull();
    }
    const vig = (c: string) => m.clientesSemDCTFVigente.find((i) => i.cnpj.replace(/\D/g, '') === c)!;
    // B: vigente ainda no prazo (item a vencer), mas o cliente é firme pelas anteriores omissas
    expect(vig(B)).toMatchObject({ grupo: 'aVencer', grupoCliente: 'firme' });
    expect(m.competenciasAnterioresVencidas.filter((i) => i.cnpj.replace(/\D/g, '') === B).every((i) => i.grupo === 'firme')).toBe(true);
    expect(vig(A)).toMatchObject({ grupo: 'aVencer', grupoCliente: 'aVencer' });
    const comMovC = m.clientesSemDCTFComMovimento.find((i) => i.cnpj.replace(/\D/g, '') === C)!;
    expect(comMovC).toMatchObject({ grupo: 'aConferir', grupoCliente: 'aConferir' });

    // CNPJs distintos por grupoCliente = totais (o card bate com o recorte)
    const porGrupo = new Map<string, Set<string>>();
    for (const lista of listas) for (const i of lista) {
      const s = porGrupo.get(i.grupoCliente!) ?? new Set<string>();
      s.add(i.cnpj.replace(/\D/g, ''));
      porGrupo.set(i.grupoCliente!, s);
    }
    expect(porGrupo.get('firme')?.size ?? 0).toBe(r.totais.clientesComPendencia);
    expect(porGrupo.get('aConferir')?.size ?? 0).toBe(r.totais.pendenciaAConferir);
    expect(porGrupo.get('aVencer')?.size ?? 0).toBe(r.totais.aVencer);
    // totais intactos pela anotação
    expect(r.totais).toMatchObject({ clientesComPendencia: 1, pendenciaAConferir: 1, aVencer: 1 });
  });

  it('anotarGrupos: grupoCliente null sem classificação (totais indisponíveis); não muta a lista', () => {
    const lista = [{ cnpj: '11.000.000/0001-11', status: 'vencida' as const }];
    const [i] = anotarGrupos(lista, 'vigente', null);
    expect(i).toMatchObject({ grupo: 'firme', grupoCliente: null });
    expect(lista[0]).not.toHaveProperty('grupo');
    const [j] = anotarGrupos(lista, 'vigente', new Map([['11000000000111', 'aConferir' as const]]));
    expect(j.grupoCliente).toBe('aConferir');
  });
});

describe('painel antigo: fetchAllAdminDashboardRecords + carregarFiltroInativos', () => {
  it('oculta declarações de cliente inativo (e de CNPJ fora do cadastro cuja raiz só tem inativo)', async () => {
    const ATIVO = '21000000000121';
    const INAT = '22000000000122';
    const FILIAL_DO_INAT = '22000000000203';
    simularBanco({ clientes: [cli(ATIVO), cli(INAT, { ativo: 0 })] });
    const reg = (cnpj: string) => ({
      id: `x-${cnpj}`,
      clienteId: `c-${cnpj}`,
      cliente: { cnpj_limpo: cnpj, razao_social: 'X' },
      periodo: '2026-10',
      periodoApuracao: '2026-10',
      status: 'concluido',
    });
    mockDctfFindAll.mockResolvedValue({ success: true, data: [reg(ATIVO), reg(INAT), reg(FILIAL_DO_INAT)] });
    const recs = await fetchAllAdminDashboardRecords();
    expect(recs.map((r) => r.identification)).toEqual([ATIVO]);
    // o filtro veio do SELECT de clientes (só leitura)
    expect((executeQuery as jest.Mock).mock.calls.some(([sql]) => /SELECT cnpj_limpo, ativo FROM clientes/.test(sql))).toBe(true);
  });
});

describe('alerta: matrizes não cadastradas com filial ativa', () => {
  const FILIAL_ATIVA = '32000000000232';
  const MATRIZ_FORA = '32000000000151'; // ordem 0001, fora do cadastro, raiz com filial ativa → alerta
  const FILIAL_INAT = '33000000000233';
  const MATRIZ_DE_INAT = '33000000000152'; // raiz só de inativo → não entra
  const MATRIZ_CAD = '34000000000153'; // matriz cadastrada → não entra
  const FILIAL_FORA = '32000000000313'; // filial (0003) fora do cadastro → não é matriz
  const SOLTA = '35000000000154'; // matriz fora do cadastro sem nada da raiz → não entra

  const base = montarBaseConferencia(
    {
      clientes: [
        cli(FILIAL_ATIVA, { tipo_empresa: 'Filial', razao_social: 'GRUPO ALFA LTDA' }),
        cli(FILIAL_INAT, { tipo_empresa: 'Filial', ativo: 0 }),
        cli(MATRIZ_CAD),
      ],
      declaracoes: [
        dec(MATRIZ_FORA, '2026-09', 'Original', '2026-10-10T10:00:00'),
        dec(MATRIZ_FORA, '2026-10', 'Original', '2026-11-10T10:00:00'),
        dec(MATRIZ_DE_INAT, '2026-10', 'Original', '2026-11-10T10:00:00'),
        dec(MATRIZ_CAD, '2026-10', 'Original', '2026-11-10T10:00:00'),
        dec(FILIAL_FORA, '2026-10', 'Original', '2026-11-10T10:00:00'),
        dec(SOLTA, '2026-10', 'Original', '2026-11-10T10:00:00'),
      ],
      movimentos: [],
    },
    HOJE,
  );

  it('lista só a matriz 0001 fora do cadastro cuja raiz tem filial ATIVA', () => {
    const itens = calcularMatrizesNaoCadastradas(base);
    expect(itens).toHaveLength(1);
    expect(itens[0]).toMatchObject({
      cnpj: '32.000.000/0001-51',
      razao_social: 'GRUPO ALFA LTDA',
      filiaisAtivas: [{ cnpj: '32.000.000/0002-32', razao_social: 'GRUPO ALFA LTDA' }],
      totalDeclaracoes: 2,
      ultimoPeriodo: '2026-10',
    });
  });

  it('sai no summary em alertasCadastro.matrizesNaoCadastradas (null se a fonte falhar)', async () => {
    simularBanco({
      clientes: [...CLIENTES, cli(FILIAL_ATIVA, { tipo_empresa: 'Filial' })],
      declaracoes: [...DECLARACOES, dec(MATRIZ_FORA, '2026-10', 'Original', '2026-11-10T10:00:00')],
    });
    const r = await gerarResumoConferencias(HOJE);
    expect(r.alertasCadastro.matrizesNaoCadastradas?.map((m) => m.cnpj)).toEqual(['32.000.000/0001-51']);

    simularBanco({ falhar: 'declaracoes' });
    const r2 = await gerarResumoConferencias(HOJE);
    expect(r2.alertasCadastro.matrizesNaoCadastradas).toBeNull();
  });
});

describe('informativos: null ("indisponível") quando o card ou a fonte falha', () => {
  it('host_dados fora: sem movimentação e dispensados = null; em andamento segue calculado', async () => {
    simularBanco({ falhar: 'hostDados' });
    const r = await gerarResumoConferencias(HOJE);
    expect(r.totais.disponivel).toBe(false);
    expect(r.totais.informativos).toEqual({ semMovimentacao: null, emAndamento: 0, dispensados: null });
  });

  it('declarações fora: em andamento e dispensados = null', async () => {
    simularBanco({ falhar: 'declaracoes' });
    const r = await gerarResumoConferencias(HOJE);
    expect(r.totais.informativos.emAndamento).toBeNull();
    expect(r.totais.informativos.dispensados).toBeNull();
    expect(r.totais.informativos.semMovimentacao).not.toBeNull();
  });

  it('tudo ok: números (dispensados conta o D)', async () => {
    simularBanco();
    const r = await gerarResumoConferencias(HOJE);
    expect(r.erros).toEqual([]);
    expect(r.totais.informativos.dispensados).toBe(1);
  });
});

describe('regra do Simples no summary: env só mexe na dispensa', () => {
  const SD = '41000000000141'; // Simples "sem movimento" em 08, FISS em 10 e 11
  const dados = {
    clientes: [...CLIENTES, cli(SD, { regime_tributario: 'SIMPLES NACIONAL' })],
    declaracoes: [...DECLARACOES, dec(SD, '2026-08', 'Original sem movimento', '2026-09-10T10:00:00')],
    movimentos: [...MOVIMENTOS, mov(SD, 2026, 10, 'FISS'), mov(SD, 2026, 11, 'FISS')],
  };
  const original = process.env['CONFERENCIA_SIMPLES_SO_FOLHA'];
  afterEach(() => {
    if (original === undefined) delete process.env['CONFERENCIA_SIMPLES_SO_FOLHA'];
    else process.env['CONFERENCIA_SIMPLES_SO_FOLHA'] = original;
  });

  it('padrão (ligada): Simples com só FISS segue dispensado', async () => {
    delete process.env['CONFERENCIA_SIMPLES_SO_FOLHA'];
    simularBanco(dados);
    const r = await gerarResumoConferencias(HOJE);
    expect(r.regras.simplesSoFolhaQuebraDispensa).toBe(true);
    expect(r.modulos.clientesDispensadosDCTF.map((i) => i.cnpj.replace(/\D/g, ''))).toContain(SD);
    expect(r.modulos.clientesSemDCTFComMovimento.map((i) => i.cnpj)).not.toContain(SD);
  });

  it('CONFERENCIA_SIMPLES_SO_FOLHA=false: FISS quebra a dispensa e o Simples volta ao card "a conferir"', async () => {
    process.env['CONFERENCIA_SIMPLES_SO_FOLHA'] = 'false';
    simularBanco(dados);
    const r = await gerarResumoConferencias(HOJE);
    expect(r.regras.simplesSoFolhaQuebraDispensa).toBe(false);
    expect(r.modulos.clientesDispensadosDCTF.map((i) => i.cnpj.replace(/\D/g, ''))).not.toContain(SD);
    const item = r.modulos.clientesSemDCTFComMovimento.find((i) => i.cnpj === SD)!;
    expect(item.requerAnalise).toBe(true);
  });
});
