import { avaliarDispensa, compararVigencia } from '../../src/services/conferences/regras/dispensa';
import { movimentoGeraObrigacao, movimentoQuebraDispensa, opcoesMovimentoPadrao } from '../../src/services/conferences/regras/movimento';
import { calcularTotais } from '../../src/services/conferences/regras/totais';
import { avaliarRequerAnalise, classificarMovimento } from '../../src/services/conferences/regras/movimento';
import {
  DadosBrutosConferencia,
  LinhaDeclaracao,
  LinhaMovimento,
  coletaAteOVencimento,
  montarBaseConferencia,
} from '../../src/services/conferences/dados/baseConferencia';
import { calcularClientesSemDCTFVigente } from '../../src/services/conferences/modules/ClientesSemDCTFVigenteModule';
import { calcularClientesSemDCTFComMovimento } from '../../src/services/conferences/modules/ClientesSemDCTFComMovimentoModule';
import { calcularClientesDispensadosDCTF } from '../../src/services/conferences/modules/ClientesDispensadosDCTFModule';
import { calcularCompetenciasAnterioresVencidas } from '../../src/services/conferences/modules/CompetenciasAnterioresVencidasModule';
import { avaliarDCTFsForaDoPrazo, calcularDCTFsForaDoPrazo } from '../../src/services/conferences/modules/DCTFsForaDoPrazoModule';
import { calcularForaDoCadastro } from '../../src/services/conferences/modules/ForaDoCadastroModule';
import { calcularDCTFsEmAndamento } from '../../src/services/conferences/modules/ClientesEmAndamentoModule';
import { calcularClientesSemMovimentacao } from '../../src/services/conferences/modules/ClientesSemMovimentacaoModule';

const brt = (iso: string) => new Date(`${iso}-03:00`);

function decl(periodo: string, tipo: string, situacao = 'Ativa', tx: string | null = null) {
  const [a, m] = periodo.split('-').map(Number);
  return {
    ano: a,
    mes: m ?? null,
    anual: m === undefined,
    periodo_apuracao: periodo,
    tipo,
    situacao,
    data_transmissao: tx ? brt(tx) : brt(`${periodo.length === 4 ? `${periodo}-12` : periodo}-20T10:00:00`),
  };
}

describe('regra da dispensa "sem movimento"', () => {
  const semMov08 = [decl('2026-08', 'Original sem movimento', 'Ativa', '2026-09-10T10:00:00')];

  it('fica dispensado nas competências seguintes enquanto não houver movimento', () => {
    expect(avaliarDispensa(semMov08, new Set(), { ano: 2026, mes: 9 }).dispensado).toBe(true);
    expect(avaliarDispensa(semMov08, new Set(), { ano: 2026, mes: 11 }).dispensado).toBe(true);
  });

  it('não dispensa a própria competência da declaração nem as anteriores', () => {
    expect(avaliarDispensa(semMov08, new Set(), { ano: 2026, mes: 8 }).dispensado).toBe(false);
    expect(avaliarDispensa(semMov08, new Set(), { ano: 2026, mes: 7 }).dispensado).toBe(false);
  });

  it('quebra a dispensa quando volta movimento — no próprio mês e nos seguintes', () => {
    const mov = new Set(['2026-10']);
    expect(avaliarDispensa(semMov08, mov, { ano: 2026, mes: 9 }).dispensado).toBe(true);
    expect(avaliarDispensa(semMov08, mov, { ano: 2026, mes: 10 }).dispensado).toBe(false);
    const r = avaliarDispensa(semMov08, mov, { ano: 2026, mes: 11 });
    expect(r.dispensado).toBe(false);
    expect(r.motivo).toMatch(/quebrada/);
  });

  it('quebra a dispensa quando há DCTF com movimento depois do "sem movimento"', () => {
    const ds = [...semMov08, decl('2026-09', 'Original')];
    expect(avaliarDispensa(ds, new Set(), { ano: 2026, mes: 11 }).dispensado).toBe(false);
  });

  it('um novo "sem movimento" depois do movimento volta a dispensar', () => {
    const ds = [...semMov08, decl('2026-10', 'Original sem movimento')];
    expect(avaliarDispensa(ds, new Set(['2026-09']), { ano: 2026, mes: 11 }).dispensado).toBe(true);
  });

  it.each(['Original zerada', 'Retificadora sem movimento', 'Retificadora zerada'])('"%s" também gera dispensa', (tipo) => {
    expect(avaliarDispensa([decl('2026-08', tipo)], new Set(), { ano: 2026, mes: 10 }).dispensado).toBe(true);
  });

  it('"sem movimento" Em andamento não dispensa (não foi transmitida)', () => {
    const ds = [decl('2026-08', 'Original sem movimento', 'Em andamento')];
    expect(avaliarDispensa(ds, new Set(), { ano: 2026, mes: 10 }).dispensado).toBe(false);
  });

  it('retificadora com movimento substitui o "sem movimento" do mesmo período', () => {
    const ds = [
      decl('2026-08', 'Original sem movimento', 'Ativa', '2026-09-10T10:00:00'),
      decl('2026-08', 'Retificadora', 'Ativa', '2026-09-20T10:00:00'),
    ];
    expect(avaliarDispensa(ds, new Set(), { ano: 2026, mes: 10 }).dispensado).toBe(false);
  });

  it('competência anual "2021" (13º) não gera dispensa nem quebra a regra', () => {
    const ds = [decl('2021', 'Original sem movimento')];
    expect(avaliarDispensa(ds, new Set(), { ano: 2022, mes: 3 }).dispensado).toBe(false);
    expect(avaliarDispensa([...ds, ...semMov08], new Set(), { ano: 2026, mes: 10 }).dispensado).toBe(true);
  });

  it('opção ignorarMesSoContabil: mês só com CTB não quebra (desligada por padrão)', () => {
    const mov = new Map([['2026-09', { relatorios: new Set(['CTB']) }]]);
    expect(avaliarDispensa(semMov08, mov, { ano: 2026, mes: 10 }).dispensado).toBe(false);
    expect(avaliarDispensa(semMov08, mov, { ano: 2026, mes: 10 }, { ignorarMesSoContabil: true }).dispensado).toBe(true);
  });
});

describe('movimento do SCI', () => {
  it('classifica folha/fiscal/contábil e marca requerAnalise', () => {
    expect(classificarMovimento(['FISE', 'CTB'])).toEqual({ folha: false, fiscal: true, contabil: true });
    expect(avaliarRequerAnalise(classificarMovimento(['CTB']), 'LUCRO PRESUMIDO').requerAnalise).toBe(true);
    expect(avaliarRequerAnalise(classificarMovimento(['FISS']), 'SIMPLES NACIONAL').requerAnalise).toBe(true);
    expect(avaliarRequerAnalise(classificarMovimento(['FISS', 'FPG']), 'SIMPLES NACIONAL').requerAnalise).toBe(false);
    expect(avaliarRequerAnalise(classificarMovimento(['FISS']), 'LUCRO REAL').requerAnalise).toBe(false);
  });
});

describe('totais: clientesComPendencia sem dupla contagem', () => {
  it('conta cada CNPJ uma vez, normaliza máscara e não soma informativos nem "a vencer"', () => {
    const t = calcularTotais({
      semDCTFVigente: [
        { cnpj: '11111111000111', status: 'vencida' },
        { cnpj: '22222222000122', status: 'a_vencer' },
      ],
      competenciasAnteriores: [{ cnpj: '11111111000111' }, { cnpj: '11111111000111' }, { cnpj: '33333333000133' }],
      foraDoPrazo: [{ cnpj: '11.111.111/0001-11' }, { cnpj: '33.333.333/0001-33' }, { cnpj: '44.444.444/0001-44' }],
      semMovimentacao: 7,
      emAndamento: 2,
      dispensados: 5,
    });
    expect(t.clientesComPendencia).toBe(3); // 111, 333, 444
    expect(t.aVencer).toBe(1);
    expect(t.informativos).toEqual({ semMovimentacao: 7, emAndamento: 2, dispensados: 5 });
  });
});

// ---------------------------------------------------------------------------
// Módulos sobre uma base montada em memória (sem banco)
// ---------------------------------------------------------------------------

describe('módulos de conferência sobre a base', () => {
  const HOJE = brt('2026-12-11T10:00:00'); // vigente 11/2026 (vence 31/12)
  const cli = (cnpj: string, extra: Record<string, unknown> = {}) => ({
    id: cnpj,
    cnpj_limpo: cnpj,
    razao_social: `Empresa ${cnpj.slice(0, 2)}`,
    regime_tributario: 'LUCRO PRESUMIDO',
    tipo_empresa: 'Matriz',
    situacao_cadastral: 'ATIVA',
    ativo: 1,
    abertura: '2010-01-01',
    ...extra,
  });
  let seq = 0;
  const d = (cnpj: string, periodo: string, tipo: string, tx: string, situacao = 'Ativa'): LinhaDeclaracao => ({
    id: `d${++seq}`,
    cnpj,
    periodo_apuracao: periodo,
    tipo,
    situacao,
    data_transmissao: brt(tx),
  });
  const m = (cnpj: string, ano: number, mes: number, relatorio: string): LinhaMovimento => ({
    cnpj,
    ano,
    mes,
    relatorio,
    total: 3,
    cod_emp: 1,
  });

  const A = '11111111000111'; // em dia, transmitiu tudo
  const B = '22222222000122'; // dispensado (sem movimento em 08)
  const C = '33333333000133'; // não transmitiu 10/2026, tem folha em 10 e 11
  const D = '44444444000144'; // BAIXADA
  const E = '55555555000155'; // só "Em andamento" em 11/2026
  const F = '66666666000166'; // filial do C
  const FORA = '99999999000199'; // fora do cadastro

  const dados: DadosBrutosConferencia = {
    clientes: [
      cli(A),
      cli(B),
      cli(C),
      cli(D, { situacao_cadastral: 'BAIXADA' }),
      cli(E),
      cli('33333333000214', { tipo_empresa: 'Filial' }),
    ],
    declaracoes: [
      // início da janela: primeira transmissão 29/04/2026 → competências a partir de 04/2026
      d(A, '2026-03', 'Original', '2026-04-29T09:00:00'),
      ...['04', '05', '06', '07', '08', '09'].map((mm) => d(A, `2026-${mm}`, 'Original', `2026-${String(+mm + 1).padStart(2, '0')}-10T10:00:00`)),
      // 10/2026 transmitida no dia do vencimento às 23h → no prazo
      d(A, '2026-10', 'Original', '2026-11-30T23:00:00'),
      d(A, '2026-11', 'Original', '2026-12-05T10:00:00'),
      ...['04', '05', '06', '07'].map((mm) => d(B, `2026-${mm}`, 'Original', `2026-${String(+mm + 1).padStart(2, '0')}-10T10:00:00`)),
      d(B, '2026-08', 'Original sem movimento', '2026-09-10T10:00:00'),
      d(B, '2021', 'Original', '2026-06-01T10:00:00'), // anual (13º) retransmitida na janela: não pode quebrar nada
      ...['04', '05', '06', '07', '09'].map((mm) => d(C, `2026-${mm}`, 'Original', `2026-${String(+mm + 1).padStart(2, '0')}-10T10:00:00`)),
      // C: a original de 08/2026 foi transmitida atrasada (02/10 → venc. 30/09)
      d(C, '2026-08', 'Original', '2026-10-02T10:00:00'),
      d(E, '2026-11', 'Original', '2026-12-05T10:00:00', 'Em andamento'),
      d(FORA, '2026-07', 'Original', '2026-09-15T10:00:00'), // venceu 31/08 → 15 dias
    ],
    movimentos: [
      ...[4, 5, 6, 7, 8, 9, 10, 11].map((mes) => m(A, 2026, mes, 'FISS')),
      ...[4, 5, 6, 7].map((mes) => m(B, 2026, mes, 'FISE')),
      m('33.333.333/0002-14', 2026, 10, 'FPG'), // movimento lançado na filial de C
      m(C, 2026, 11, 'CTB'),
      m(E, 2026, 11, 'FISS'),
      m('123.456.789-01', 2026, 11, 'FPG'), // CPF: não casa com ninguém
    ],
    atualizadoDeclaracoes: brt('2026-11-30T12:10:00'),
    atualizadoHostDados: brt('2026-12-11T08:26:00'),
  };
  const base = montarBaseConferencia(dados, HOJE);

  it('janela começa na primeira competência inteiramente coberta pela coleta', () => {
    expect(base.inicioJanela).toEqual({ ano: 2026, mes: 4 });
  });

  it('sem DCTF vigente: exclui dispensado e BAIXADA, "Em andamento" não conta como DCTF, status a_vencer', () => {
    const itens = calcularClientesSemDCTFVigente(base);
    expect(itens.map((i) => i.cnpj).sort()).toEqual([C, E]);
    expect(itens.every((i) => i.status === 'a_vencer' && i.diasParaVencer === 20)).toBe(true);
  });

  it('sem DCTF c/ movimento: movimento do MESMO mês, pela raiz do CNPJ, com requerAnalise para só CTB', () => {
    const itens = calcularClientesSemDCTFComMovimento(base);
    const c = itens.find((i) => i.cnpj === C)!;
    expect(c.competencia_movimento).toBe('11/2026');
    expect(c.movimentos).toEqual({ folha: false, fiscal: false, contabil: true });
    expect(c.requerAnalise).toBe(true);
    expect(itens.find((i) => i.cnpj === E)!.requerAnalise).toBe(false);
  });

  it('competências anteriores vencidas: só dentro da janela, sem dispensados', () => {
    const itens = calcularCompetenciasAnterioresVencidas(base);
    expect(itens.map((i) => `${i.cnpj} ${i.competencia}`)).toEqual([`${C} 10/2026`, `${E} 10/2026`, `${E} 09/2026`, `${E} 08/2026`, `${E} 07/2026`, `${E} 06/2026`, `${E} 05/2026`, `${E} 04/2026`]);
    const c10 = itens[0];
    expect(c10.movimentos).toEqual({ folha: true, fiscal: false, contabil: false }); // folha da filial
    // fim da janela = transmissão mais recente (05/12) > vencimento de 10/2026 (30/11)
    expect(c10.coletaAteOVencimento).toBe(false);
    expect(c10.requerAnalise).toBe(false);
    expect(itens[1].semMovimentoNoSCI).toBe(true);
    expect(itens[1].requerAnalise).toBe(true);
  });

  it('fora do prazo: 23h do dia do vencimento não é atraso; dia seguinte em diante é; fora do cadastro sai da lista', () => {
    const itens = calcularDCTFsForaDoPrazo(base);
    expect(itens).toHaveLength(1);
    expect(itens[0]).toMatchObject({ periodo_apuracao: '2026-08', dias_atraso: 2, foraDoCadastro: false });
    const todos = avaliarDCTFsForaDoPrazo(base);
    expect(todos.find((i) => i.foraDoCadastro)).toMatchObject({ periodo_apuracao: '2026-07', dias_atraso: 15 });
  });

  it('fora do cadastro: grupo próprio por CNPJ com os tipos de ocorrência', () => {
    const g = calcularForaDoCadastro(base);
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ cnpj: '99.999.999/0001-99', tipos: ['foraDoPrazo'] });
    expect(g[0].ocorrencias[0].periodo_apuracao).toBe('2026-07');
  });

  it('dispensados: B dispensado pelo "sem movimento" de 08/2026', () => {
    const itens = calcularClientesDispensadosDCTF(base);
    expect(itens).toHaveLength(1);
    expect(itens[0]).toMatchObject({ periodo_original_sem_movimento: '2026-08', foraDoCadastro: false, informativo: true });
  });

  it('em andamento: só some quando há declaração transmitida no mesmo período', () => {
    expect(calcularDCTFsEmAndamento(base).map((i) => i.periodo_apuracao)).toEqual(['2026-11']);
  });

  it('sem movimentação: casa a filial pela raiz do CNPJ e exclui BAIXADA', () => {
    const cnpjs = calcularClientesSemMovimentacao(base).map((i) => i.cnpj.replace(/\D/g, ''));
    expect(cnpjs).not.toContain('33333333000214'); // filial: movimento da raiz
    expect(cnpjs).not.toContain(D); // BAIXADA
  });

  it('totais sobre os módulos não contam o mesmo CNPJ duas vezes', () => {
    const t = calcularTotais({
      semDCTFVigente: calcularClientesSemDCTFVigente(base),
      competenciasAnteriores: calcularCompetenciasAnterioresVencidas(base),
      foraDoPrazo: calcularDCTFsForaDoPrazo(base),
      foraDoCadastro: calcularForaDoCadastro(base),
      semMovimentacao: 0,
      emAndamento: 0,
      dispensados: 0,
    });
    expect(t.clientesComPendencia).toBe(1); // C (10/2026 com folha + atraso de 08)
    expect(t.pendenciaAConferir).toBe(1); // E: só itens sem movimento no SCI (requerAnalise)
    expect(t.foraDoCadastro).toBe(1); // 99.999.999/0001-99
    // C é firme e E é "a conferir": nenhum dos dois conta em aVencer (partição).
    expect(t.aVencer).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Rodada 2: fora do cadastro, marcadores, empate, coleta, categoria, Simples,
// sem movimentação
// ---------------------------------------------------------------------------

describe('rodada 2 — regras revisadas', () => {
  const HOJE = brt('2026-12-11T10:00:00'); // vigente 11/2026
  let seq = 0;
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
  const d = (
    cnpj: string,
    periodo: string,
    tipo: string,
    tx: string | null,
    extra: Partial<LinhaDeclaracao> = {},
  ): LinhaDeclaracao => ({
    id: `d${String(++seq).padStart(4, '0')}`,
    cnpj,
    periodo_apuracao: periodo,
    tipo,
    situacao: 'Ativa',
    data_transmissao: tx ? brt(tx) : null,
    categoria: 'Geral',
    ...extra,
  });
  const m = (cnpj: string, ano: number, mes: number, relatorio: string): LinhaMovimento => ({
    cnpj,
    ano,
    mes,
    relatorio,
    total: 5,
    cod_emp: 1,
  });
  // Âncora da janela (primeira transmissão 29/04/2026) num CNPJ neutro.
  const ANCORA = '10101010000110';
  const ancora = d(ANCORA, '2026-03', 'Original', '2026-04-29T09:00:00');
  const montar = (p: Partial<DadosBrutosConferencia>, opcoes = {}) =>
    montarBaseConferencia(
      {
        clientes: p.clientes ?? [],
        declaracoes: [ancora, ...(p.declaracoes ?? [])],
        movimentos: p.movimentos ?? [],
        atualizadoDeclaracoes: p.atualizadoDeclaracoes ?? brt('2026-12-01T08:00:00'),
        atualizadoHostDados: brt('2026-12-11T08:00:00'),
      },
      HOJE,
      opcoes,
    );

  describe('A1 — totais: pendência firme x a conferir x fora do cadastro', () => {
    it('requerAnalise/coletaAteOVencimento vão para "a conferir"; firme não entra lá; fora do cadastro é grupo próprio', () => {
      const t = calcularTotais({
        semDCTFVigente: [{ cnpj: '11111111000111', status: 'vencida', requerAnalise: true }],
        competenciasAnteriores: [
          { cnpj: '11111111000111', requerAnalise: false, coletaAteOVencimento: false }, // firme
          { cnpj: '22222222000122', requerAnalise: true },
          { cnpj: '33333333000133', coletaAteOVencimento: true },
        ],
        foraDoPrazo: [{ cnpj: '44.444.444/0001-44', foraDoCadastro: true }],
        foraDoCadastro: [{ cnpj: '44.444.444/0001-44' }, { cnpj: '55.555.555/0001-55' }],
        semMovimentacao: 0,
        emAndamento: 0,
        dispensados: 0,
      });
      expect(t.clientesComPendencia).toBe(1); // 111
      expect(t.pendenciaAConferir).toBe(2); // 222, 333 (111 é firme)
      expect(t.foraDoCadastro).toBe(2); // 444, 555
      expect(t.informativos).toEqual({ semMovimentacao: 0, emAndamento: 0, dispensados: 0 });
    });
  });

  describe('A2/A3 — card da vigente: filtros de cliente e marcadores', () => {
    const OK = '20000000000120';
    const FILIAL = '20000000000200';
    const INATIVO = '21000000000121';
    const BAIXADA = '22000000000122';
    const NOVA = '23000000000123'; // aberta em 12/2026, depois da competência
    const SEMDECL = '24000000000124'; // sem nenhuma declaração na janela, sem movimento
    const FOLHA = '25000000000125'; // folha no mês, sem DCTF
    const base = montar({
      clientes: [
        cli(OK),
        cli(FILIAL, { tipo_empresa: 'Filial' }),
        cli(INATIVO, { ativo: 0 }),
        cli(BAIXADA, { situacao_cadastral: 'BAIXADA' }),
        cli(NOVA, { abertura: '2026-12-02' }),
        cli(SEMDECL),
        cli(FOLHA),
      ],
      declaracoes: [d(OK, '2026-11', 'Original', '2026-12-05T10:00:00'), d(FOLHA, '2026-10', 'Original', '2026-11-10T10:00:00')],
      movimentos: [m(FOLHA, 2026, 11, 'FPG')],
    });
    const itens = calcularClientesSemDCTFVigente(base);

    it('exclui filial, inativo, BAIXADA e empresa aberta depois da competência', () => {
      expect(itens.map((i) => i.cnpj).sort()).toEqual([SEMDECL, FOLHA].sort());
    });

    it('traz os mesmos marcadores do card de competências anteriores', () => {
      const s = itens.find((i) => i.cnpj === SEMDECL)!;
      expect(s).toMatchObject({ semMovimentoNoSCI: true, semDeclaracaoNaJanela: true, requerAnalise: true });
      expect(s.motivoAnalise).toMatch(/Sem movimento no SCI/);
      const f = itens.find((i) => i.cnpj === FOLHA)!;
      expect(f).toMatchObject({ semMovimentoNoSCI: false, semDeclaracaoNaJanela: false, requerAnalise: false });
      expect(f.movimentos).toEqual({ folha: true, fiscal: false, contabil: false });
    });
  });

  describe('A3 — dispensados e em andamento: mesmo filtro de cliente; fora do cadastro no grupo próprio', () => {
    const ATIVO = '30000000000130';
    const INATIVO = '31000000000131';
    const FORA = '39000000000139';
    const base = montar({
      clientes: [cli(ATIVO), cli(INATIVO, { ativo: 0 })],
      declaracoes: [
        ...[ATIVO, INATIVO, FORA].map((c) => d(c, '2026-08', 'Original sem movimento', '2026-09-10T10:00:00')),
        d(FORA, '2026-11', 'Original', null, { situacao: 'Em andamento' }),
      ],
    });

    it('dispensados: só o cliente elegível na lista', () => {
      expect(calcularClientesDispensadosDCTF(base).map((i) => i.cnpj)).toEqual(['30.000.000/0001-30']);
    });

    it('fora do cadastro agrupa dispensado + em andamento do mesmo CNPJ; inativo não aparece em lugar nenhum', () => {
      const g = calcularForaDoCadastro(base);
      expect(g).toHaveLength(1);
      expect(g[0].cnpj).toBe('39.000.000/0001-39');
      expect(g[0].tipos).toEqual(['dispensado', 'emAndamento']);
      expect(calcularDCTFsEmAndamento(base)).toHaveLength(0);
    });
  });

  describe('A6 — empate na data de transmissão', () => {
    const tx = '2026-09-10T10:00:00';
    it('Retificadora vence Original com a mesma data — em qualquer ordem de chegada', () => {
      const semMov = { ...decl('2026-08', 'Original sem movimento', 'Ativa', tx), id: 'b' };
      const retif = { ...decl('2026-08', 'Retificadora', 'Ativa', tx), id: 'a' };
      expect(avaliarDispensa([semMov, retif], new Set(), { ano: 2026, mes: 10 }).dispensado).toBe(false);
      expect(avaliarDispensa([retif, semMov], new Set(), { ano: 2026, mes: 10 }).dispensado).toBe(false);
    });

    it('mesmo tipo e mesma data: desempata pelo id (maior id vence), independente da ordem', () => {
      const a = { ...decl('2026-08', 'Original sem movimento', 'Ativa', tx), id: 'x1' };
      const b = { ...decl('2026-08', 'Original', 'Ativa', tx), id: 'x2' };
      expect(avaliarDispensa([a, b], new Set(), { ano: 2026, mes: 10 }).dispensado).toBe(false);
      expect(avaliarDispensa([b, a], new Set(), { ano: 2026, mes: 10 }).dispensado).toBe(false);
      expect(compararVigencia(b, a)).toBeGreaterThan(0);
    });
  });

  describe('A5 — fim da janela coletada', () => {
    const C = '40000000000140';
    const comFim = (fim: string) =>
      montar({
        clientes: [cli(C)],
        declaracoes: [d('49000000000149', '2026-10', 'Original', fim)],
        atualizadoDeclaracoes: brt('2026-12-03T15:00:00'),
      });

    it('coletaAteOVencimento = transmissão mais recente até o dia do vencimento (30/11 para 10/2026)', () => {
      const base = comFim('2026-11-30T14:02:00');
      expect(coletaAteOVencimento(base, { ano: 2026, mes: 10 })).toBe(true);
      const item = calcularCompetenciasAnterioresVencidas(base).find((i) => i.cnpj === C && i.competencia === '10/2026')!;
      expect(item.coletaAteOVencimento).toBe(true);
      expect(coletaAteOVencimento(comFim('2026-12-01T09:00:00'), { ano: 2026, mes: 10 })).toBe(false);
    });

    it('dadosAtualizadosEm.declaracoes = fim da janela; declaracoesSync = horário do sync', () => {
      const base = comFim('2026-11-30T14:02:00');
      expect(base.dadosAtualizadosEm.declaracoes).toBe(brt('2026-11-30T14:02:00').toISOString());
      expect(base.dadosAtualizadosEm.declaracoesSync).toBe(brt('2026-12-03T15:00:00').toISOString());
    });
  });

  describe('A8 — categoria: só "Geral" é a obrigação mensal', () => {
    const C = '50000000000150';
    const base = montar({
      clientes: [cli(C)],
      declaracoes: [
        d(C, '2026-07', 'Original', '2026-08-10T10:00:00'),
        // Aferição de obra zerada em 08: não gera dispensa
        d(C, '2026-08', 'Original zerada', '2026-09-10T10:00:00', { categoria: 'Aferição - CNO 90.012.32851/75' }),
        // Aferição transmitida com atraso: não é atraso da mensal
        d(C, '2026-09', 'Original', '2026-11-20T10:00:00', { categoria: 'Aferição - CNO 90.012.32851/75' }),
        // Aferição em andamento: não aparece no card
        d(C, '2026-10', 'Original', null, { categoria: 'Aferição - CNO 90.012.32851/75', situacao: 'Em andamento' }),
        // Aferição transmitida na vigente: não cumpre a mensal
        d(C, '2026-11', 'Original', '2026-12-02T10:00:00', { categoria: 'Aferição - CNO 90.012.32851/75' }),
      ],
    });

    it('não cumpre a mensal (cliente segue sem DCTF na vigente e nas anteriores)', () => {
      expect(calcularClientesSemDCTFVigente(base).map((i) => i.cnpj)).toContain(C);
      const comps = calcularCompetenciasAnterioresVencidas(base).filter((i) => i.cnpj === C).map((i) => i.competencia);
      expect(comps).toEqual(expect.arrayContaining(['10/2026', '09/2026', '08/2026']));
    });

    it('não gera dispensa, não gera atraso e não entra em "em andamento"', () => {
      expect(calcularClientesDispensadosDCTF(base)).toHaveLength(0);
      expect(avaliarDCTFsForaDoPrazo(base)).toHaveLength(0);
      expect(calcularDCTFsEmAndamento(base)).toHaveLength(0);
    });
  });

  describe('A8 — fora do prazo: Original duplicada no mesmo período', () => {
    const C = '60000000000160';
    it('gera 1 item por CNPJ + período (vale a primeira transmissão)', () => {
      const base = montar({
        clientes: [cli(C)],
        declaracoes: [
          d(C, '2026-08', 'Original', '2026-10-02T10:00:00'),
          d(C, '2026-08', 'Original', '2026-10-05T10:00:00'),
          d(C, '2026-09', 'Original', null, { situacao: 'Em andamento' }), // sem transmissão: nunca é "fora do prazo"
        ],
      });
      const itens = calcularDCTFsForaDoPrazo(base);
      expect(itens).toHaveLength(1);
      expect(itens[0]).toMatchObject({ periodo_apuracao: '2026-08', dias_atraso: 2 });
    });
  });

  describe('B1 — Simples Nacional: "só folha quebra a dispensa" (ligada por padrão)', () => {
    const S = '70000000000170'; // Simples, só FISS em 11/2026, sem DCTF
    const SF = '71000000000171'; // Simples com folha em 11/2026
    const SD = '72000000000172'; // Simples "sem movimento" em 08, FISS em 10
    const LP = '73000000000173'; // Lucro Presumido "sem movimento" em 08, CTB em 10
    const simples = { regime_tributario: 'SIMPLES NACIONAL' };
    const dados: Partial<DadosBrutosConferencia> = {
      clientes: [cli(S, simples), cli(SF, simples), cli(SD, simples), cli(LP)],
      declaracoes: [
        d(S, '2026-10', 'Original', '2026-11-10T10:00:00'),
        d(SF, '2026-10', 'Original', '2026-11-10T10:00:00'),
        d(SD, '2026-08', 'Original sem movimento', '2026-09-10T10:00:00'),
        d(LP, '2026-08', 'Original sem movimento', '2026-09-10T10:00:00'),
      ],
      movimentos: [
        m(S, 2026, 11, 'FISS'),
        m(SF, 2026, 11, 'FISS'),
        m(SF, 2026, 11, 'FPG'),
        m(SD, 2026, 10, 'FISS'),
        m(LP, 2026, 10, 'CTB'),
      ],
    };

    it('ligada (padrão, inclusive com opções {}): FISS não quebra a dispensa do Simples; CTB quebra a do Lucro Presumido', () => {
      const base = montar(dados);
      expect(calcularClientesDispensadosDCTF(base).map((i) => i.cnpj)).toEqual(['72.000.000/0001-72']);
      const vig = calcularClientesSemDCTFVigente(base).map((i) => i.cnpj);
      expect(vig).not.toContain(SD);
      expect(vig).toContain(LP);
    });

    it('ligada: NÃO tira o Simples sem folha do card "com movimento" — fica "a conferir"', () => {
      const base = montar(dados);
      const itens = calcularClientesSemDCTFComMovimento(base);
      expect(itens.map((i) => i.cnpj).sort()).toEqual([S, SF].sort()); // LP: sem movimento em 11 nem débito recente
      const s = itens.find((i) => i.cnpj === S)!;
      expect(s.requerAnalise).toBe(true);
      expect(s.motivoAnalise).toMatch(/Simples Nacional sem folha/);
      expect(itens.find((i) => i.cnpj === SF)!.requerAnalise).toBe(false);
      const v = calcularClientesSemDCTFVigente(base).find((i) => i.cnpj === S)!;
      expect(v.requerAnalise).toBe(true);
    });

    it('desligada ({ simplesSoFolhaQuebraDispensa: false }): FISS volta a quebrar a dispensa; cards iguais', () => {
      const base = montar(dados, { simplesSoFolhaQuebraDispensa: false });
      expect(calcularClientesSemDCTFVigente(base).map((i) => i.cnpj)).toContain(SD);
      expect(calcularClientesDispensadosDCTF(base)).toHaveLength(0);
      // a opção só afeta a dispensa: o card "com movimento" não muda (SD não tem movimento em 11)
      expect(calcularClientesSemDCTFComMovimento(base).map((i) => i.cnpj).sort()).toEqual([S, SF].sort());
      expect(calcularClientesSemDCTFComMovimento(base).find((i) => i.cnpj === S)!.requerAnalise).toBe(true);
    });

    it('env CONFERENCIA_SIMPLES_SO_FOLHA: ausente/qualquer valor = ligada; false/0/nao/não/off/no desliga', () => {
      expect(opcoesMovimentoPadrao({}).simplesSoFolhaQuebraDispensa).toBe(true);
      for (const v of ['true', '1', 'sim', 'on', '', 'x']) {
        expect(opcoesMovimentoPadrao({ CONFERENCIA_SIMPLES_SO_FOLHA: v }).simplesSoFolhaQuebraDispensa).toBe(true);
      }
      for (const v of ['false', '0', 'nao', 'não', 'off', 'no', ' OFF ', 'False']) {
        expect(opcoesMovimentoPadrao({ CONFERENCIA_SIMPLES_SO_FOLHA: v }).simplesSoFolhaQuebraDispensa).toBe(false);
      }
    });

    it('movimentoQuebraDispensa aplica a regra; movimentoGeraObrigacao (cards) não', () => {
      expect(movimentoQuebraDispensa(['FISS', 'CTB'], true)).toBe(false); // {} = ligada
      expect(movimentoQuebraDispensa(['FISS', 'FPG'], true)).toBe(true);
      expect(movimentoQuebraDispensa(['CTB'], false)).toBe(true); // não Simples: qualquer movimento
      expect(movimentoQuebraDispensa(['FISS'], true, { simplesSoFolhaQuebraDispensa: false })).toBe(true);
      expect(movimentoGeraObrigacao(['FISS', 'CTB'])).toBe(true);
      expect(movimentoGeraObrigacao(['FISS'], { simplesSoFolhaQuebraDispensa: true })).toBe(true);
    });
  });

  describe('A7 — sem movimentação: conta da vigente e respeita a abertura', () => {
    const OUTRO = '80000000000180'; // dá o início dos dados do SCI: 11/2024
    const ANTIGA = '81000000000181'; // aberta em 2010, nunca moveu → desde 11/2024
    const RECENTE = '82000000000182'; // aberta em 05/2026, nunca moveu → 7 meses, fora
    const MEDIA = '83000000000183'; // aberta em 06/2025, nunca moveu → 18 meses desde a abertura
    const PAROU = '84000000000184'; // último movimento 10/2025 → 13 meses (da vigente 11/2026)
    const DOZE = '86000000000186'; // último movimento 11/2025 → 12 meses cheios → entra (ex.: VITORIA ON-LINE)
    const ONZE = '87000000000187'; // último movimento 12/2025 → 11 meses → fora
    const BAIXADA = '85000000000185';
    const base = montar({
      clientes: [
        cli(OUTRO),
        cli(ANTIGA),
        cli(RECENTE, { abertura: '2026-05-10' }),
        cli(MEDIA, { abertura: '2025-06-15' }),
        cli(PAROU),
        cli(DOZE),
        cli(ONZE),
        cli(BAIXADA, { situacao_cadastral: 'BAIXADA' }),
      ],
      movimentos: [m(OUTRO, 2024, 11, 'CTB'), m(OUTRO, 2026, 11, 'CTB'), m(PAROU, 2025, 10, 'FISS'), m(DOZE, 2025, 11, 'FPG'), m(ONZE, 2025, 12, 'FPG')],
    });
    const itens = calcularClientesSemMovimentacao(base);
    const por = (c: string) => itens.find((i) => i.cnpj.replace(/\D/g, '') === c);

    it('empresa aberta há pouco não aparece (nada de "999 meses")', () => {
      expect(por(RECENTE)).toBeUndefined();
      expect(itens.every((i) => i.meses_sem_movimentacao < 999)).toBe(true);
    });

    it('nunca moveu: conta desde a abertura ou desde o início dos dados do SCI', () => {
      expect(por(MEDIA)).toMatchObject({ meses_sem_movimentacao: 18, contagem_desde: '2025-06', nunca_teve_movimentacao: true });
      expect(por(MEDIA)!.mensagem).toMatch(/desde a abertura/);
      expect(por(ANTIGA)).toMatchObject({ meses_sem_movimentacao: 25, contagem_desde: '2024-11' });
    });

    it('conta a partir da competência vigente e exclui BAIXADA', () => {
      expect(por(PAROU)).toMatchObject({ meses_sem_movimentacao: 13, nunca_teve_movimentacao: false });
      expect(por(BAIXADA)).toBeUndefined();
    });

    it('limite: 12 meses cheios sem movimento entram; 11 não', () => {
      expect(por(DOZE)).toMatchObject({ meses_sem_movimentacao: 12, nunca_teve_movimentacao: false });
      expect(por(ONZE)).toBeUndefined();
    });
  });
});
