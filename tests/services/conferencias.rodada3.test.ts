/**
 * Rodada 3 das conferências: débito recente como evidência, regra do Simples
 * desligada por padrão, clientes inativos ocultos, folha recorrente sem DCTF,
 * partição dos totais. Tudo sobre base sintética (sem banco).
 */
import {
  DadosBrutosConferencia,
  LinhaDeclaracao,
  LinhaMovimento,
  MOTIVO_MOVIMENTO_RECORRENTE_SEM_DCTF,
  criarFiltroInativos,
  debitoRecenteNaDCTF,
  mesesComFolhaOuDebitoNos12Meses,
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
import { calcularTotais, totaisIndisponiveis } from '../../src/services/conferences/regras/totais';
import { errosQueImpedem } from '../../src/services/conferences/ConferenceModulesService';

const brt = (iso: string) => new Date(`${iso}-03:00`);
const HOJE = brt('2026-12-11T10:00:00'); // vigente 11/2026 (vence 31/12)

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
  id: `r3-${String(++seq).padStart(4, '0')}`,
  cnpj,
  periodo_apuracao: periodo,
  tipo,
  situacao: 'Ativa',
  data_transmissao: tx ? brt(tx) : null,
  categoria: 'Geral',
  debito_apurado: /sem movimento|zerada/i.test(tipo) ? 0 : 100,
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
/** Original no dia 10 do mês seguinte (no prazo). */
const emDia = (cnpj: string, mm: string, extra: Partial<LinhaDeclaracao> = {}) =>
  d(cnpj, `2026-${mm}`, 'Original', `2026-${String(+mm + 1).padStart(2, '0')}-10T10:00:00`, extra);

const ANCORA = '10101010000110';
const ancora = d(ANCORA, '2026-03', 'Original', '2026-04-29T09:00:00');
const montar = (p: Partial<DadosBrutosConferencia>, opcoes = {}) =>
  montarBaseConferencia(
    {
      clientes: p.clientes ?? [],
      declaracoes: [ancora, ...(p.declaracoes ?? [])],
      movimentos: p.movimentos ?? [],
      atualizadoDeclaracoes: brt('2026-12-01T08:00:00'),
      atualizadoHostDados: brt('2026-12-11T08:00:00'),
    },
    HOJE,
    opcoes,
  );

describe('débito recente na DCTF como evidência de obrigação', () => {
  const simples = { regime_tributario: 'SIMPLES NACIONAL' };
  const S1 = '70000000000170'; // Simples, sem FPG, débito todo mês, FISS em 11
  const S2 = '71000000000171'; // Simples, sem FPG, débito todo mês, NADA no SCI em 11
  const S3 = '72000000000172'; // Simples, FISS em 11, sem débito declarado
  const meses = ['04', '05', '06', '07', '08', '09', '10'];
  const dados: Partial<DadosBrutosConferencia> = {
    clientes: [cli(S1, simples), cli(S2, simples), cli(S3, simples)],
    declaracoes: [
      ...meses.map((mm) => emDia(S1, mm)),
      ...meses.map((mm) => emDia(S2, mm)),
      ...meses.map((mm) => emDia(S3, mm, { debito_apurado: 0 })),
    ],
    movimentos: [m(S1, 2026, 11, 'FISS'), m(S3, 2026, 11, 'FISS')],
  };

  it('Simples sem FPG com débito recente → obrigado (sem "a conferir"), com motivo textual', () => {
    const base = montar(dados);
    const v = calcularClientesSemDCTFVigente(base);
    const s1 = v.find((i) => i.cnpj === S1)!;
    expect(s1).toMatchObject({ requerAnalise: false, debitoRecenteNaDCTF: true, competenciaDebitoRecente: '10/2026' });
    expect(s1.evidencias).toEqual(['movimento fiscal no SCI (Simples)', 'débito declarado nas últimas competências (10/2026)']);
    expect(s1.motivo).toMatch(/débito declarado nas últimas competências/);
    const s2 = v.find((i) => i.cnpj === S2)!;
    expect(s2).toMatchObject({ semMovimentoNoSCI: true, requerAnalise: false, debitoRecenteNaDCTF: true });
    const s3 = v.find((i) => i.cnpj === S3)!;
    expect(s3.requerAnalise).toBe(true);
    expect(s3.motivoAnalise).toMatch(/Simples Nacional sem folha/);
  });

  it('card "com movimento": débito recente conta como indício mesmo sem movimento no SCI', () => {
    const itens = calcularClientesSemDCTFComMovimento(montar(dados));
    expect(itens.map((i) => i.cnpj).sort()).toEqual([S1, S2, S3].sort());
    const s2 = itens.find((i) => i.cnpj === S2)!;
    expect(s2).toMatchObject({ tipos_movimento: [], total_movimentacoes: 0, debitoRecenteNaDCTF: true, requerAnalise: false });
    expect(s2.movimentos).toEqual({ folha: false, fiscal: false, contabil: false });
    expect(s2.motivoObrigacao).toMatch(/Débito declarado/);
  });

  it('a regra do Simples (ligada ou não) não tira ninguém do card: S3 sem débito fica "a conferir"', () => {
    for (const opcoes of [{}, { simplesSoFolhaQuebraDispensa: false }]) {
      const itens = calcularClientesSemDCTFComMovimento(montar(dados, opcoes));
      expect(itens.map((i) => i.cnpj).sort()).toEqual([S1, S2, S3].sort());
      expect(itens.find((i) => i.cnpj === S3)!.requerAnalise).toBe(true);
    }
  });

  it('competências anteriores: débito nas 3 anteriores tira o "sem movimento no SCI" do "a conferir"', () => {
    const X = '73000000000173'; // transmitiu até 08, nada depois, sem SCI
    const base = montar({ clientes: [cli(X)], declaracoes: ['04', '05', '06', '07', '08'].map((mm) => emDia(X, mm)) });
    const itens = calcularCompetenciasAnterioresVencidas(base).filter((i) => i.cnpj === X);
    const por = (c: string) => itens.find((i) => i.competencia === c)!;
    expect(por('09/2026')).toMatchObject({ requerAnalise: false, debitoRecenteNaDCTF: true, competenciaDebitoRecente: '08/2026' });
    expect(por('10/2026')).toMatchObject({ requerAnalise: false, debitoRecenteNaDCTF: true });
    // 11/2026: as 3 anteriores (08, 09, 10) — 08 ainda está na janela de 3
    expect(calcularClientesSemDCTFVigente(base).find((i) => i.cnpj === X)!.debitoRecenteNaDCTF).toBe(true);
  });

  it('débito ANTERIOR a um "sem movimento" não é evidência nem quebra a dispensa', () => {
    const X = '74000000000174';
    const base = montar({
      clientes: [cli(X)],
      declaracoes: [emDia(X, '08'), d(X, '2026-09', 'Original sem movimento', '2026-10-10T10:00:00')],
    });
    expect(debitoRecenteNaDCTF(base, X, { ano: 2026, mes: 11 })).toBeNull();
    expect(debitoRecenteNaDCTF(base, X, { ano: 2026, mes: 10 })).toBeNull();
    expect(debitoRecenteNaDCTF(base, X, { ano: 2026, mes: 9 })?.competencia).toEqual({ ano: 2026, mes: 8 });
    expect(calcularClientesDispensadosDCTF(base).map((i) => i.cnpj)).toEqual(['74.000.000/0001-74']);
    expect(calcularClientesSemDCTFVigente(base).map((i) => i.cnpj)).not.toContain(X);
  });

  it('débito mais antigo que 3 competências não conta; Em andamento não conta', () => {
    const X = '75000000000175';
    const base = montar({
      clientes: [cli(X)],
      declaracoes: [emDia(X, '07'), d(X, '2026-10', 'Original', null, { situacao: 'Em andamento' })],
    });
    expect(debitoRecenteNaDCTF(base, X, { ano: 2026, mes: 11 })).toBeNull();
    expect(debitoRecenteNaDCTF(base, X, { ano: 2026, mes: 10 })).not.toBeNull();
  });
});

describe('folha recorrente e nenhuma DCTF na coleta → omissa firme', () => {
  const Z = '52945020000139'; // como a ZEGBOX: FPG recorrente, nenhuma declaração
  const Z1 = '53000000000153'; // só 1 mês de FPG na janela
  const base = montar({
    clientes: [cli(Z, { regime_tributario: 'SIMPLES NACIONAL' }), cli(Z1)],
    // coleta vai até 05/12 (depois do vencimento de 10/2026): nada "a conferir" por coleta curta
    declaracoes: [d('59000000000159', '2026-11', 'Original', '2026-12-05T10:00:00')],
    movimentos: [m(Z, 2026, 9, 'FPG'), m(Z, 2026, 10, 'FPG'), m(Z, 2026, 10, 'FISS'), m(Z1, 2026, 10, 'FPG')],
  });
  const itens = calcularCompetenciasAnterioresVencidas(base);
  const item = (c: string, comp: string) => itens.find((i) => i.cnpj === c && i.competencia === comp)!;

  it('meses com movimento viram pendência firme com o motivo de procuração/e-CAC', () => {
    expect(item(Z, '10/2026')).toMatchObject({
      requerAnalise: false,
      movimentoRecorrenteSemDCTF: true,
      motivo: MOTIVO_MOVIMENTO_RECORRENTE_SEM_DCTF,
    });
    expect(item(Z, '10/2026').mensagem).toMatch(/verificar procuração\/e-CAC/);
  });

  it('recorrência conta a folha dos 12 meses até a VIGENTE: em 09/2026 já há 09 e 10 → firme', () => {
    expect(item(Z, '09/2026')).toMatchObject({
      requerAnalise: false,
      movimentoRecorrenteSemDCTF: true,
      motivo: MOTIVO_MOVIMENTO_RECORRENTE_SEM_DCTF,
    });
  });

  it('mês sem movimento e cliente com 1 mês só de folha continuam "a conferir"', () => {
    expect(item(Z, '08/2026')).toMatchObject({ requerAnalise: true, movimentoRecorrenteSemDCTF: false });
    expect(item(Z1, '10/2026')).toMatchObject({ requerAnalise: true, movimentoRecorrenteSemDCTF: false });
    expect(item(Z1, '10/2026').motivoAnalise).toMatch(/Nenhuma declaração/);
  });

  it('nos totais: Z é omissa, Z1 é a conferir', () => {
    const t = calcularTotais({
      semDCTFVigente: calcularClientesSemDCTFVigente(base),
      competenciasAnteriores: itens,
      foraDoPrazo: calcularDCTFsForaDoPrazo(base),
      semMovimentacao: 0,
      emAndamento: 0,
      dispensados: 0,
    });
    expect(t).toMatchObject({ omissas: 1, clientesComPendencia: 1, pendenciaAConferir: 1, aVencer: 0 });
  });
});

describe('recorrência: folha anterior à janela conta (o SCI não é limitado pela coleta)', () => {
  const P = '54000000000154'; // folha em 01 e 02/2026 (antes da janela, que começa em 04/2026) e em 04/2026
  const V = '55000000000155'; // folha em 10/2025 (fora dos 12 meses até a vigente 11/2026) e em 04/2026
  const D = '56000000000156'; // folha só em 05/2026
  const base = montar({
    clientes: [cli(P), cli(V), cli(D)],
    declaracoes: [d('59000000000159', '2026-11', 'Original', '2026-12-05T10:00:00')],
    movimentos: [
      m(P, 2026, 1, 'FPG'),
      m(P, 2026, 2, 'FPG'),
      m(P, 2026, 4, 'FPG'),
      m(V, 2025, 10, 'FPG'),
      m(V, 2026, 4, 'FPG'),
      m(D, 2026, 5, 'FPG'),
    ],
  });
  const itens = calcularCompetenciasAnterioresVencidas(base);
  const item = (c: string, comp: string) => itens.find((i) => i.cnpj === c && i.competencia === comp)!;

  it('1º mês da janela com folha anterior à janela → omissa firme, não "a conferir"', () => {
    expect(base.inicioJanela).toEqual({ ano: 2026, mes: 4 });
    expect(item(P, '04/2026')).toMatchObject({
      requerAnalise: false,
      movimentoRecorrenteSemDCTF: true,
      motivo: MOTIVO_MOVIMENTO_RECORRENTE_SEM_DCTF,
    });
  });

  it('folha fora dos 12 meses até a vigente não conta → "a conferir"', () => {
    expect(item(V, '04/2026')).toMatchObject({ requerAnalise: true, movimentoRecorrenteSemDCTF: false });
  });

  it('1 mês só de folha continua "a conferir"', () => {
    expect(item(D, '05/2026')).toMatchObject({ requerAnalise: true, movimentoRecorrenteSemDCTF: false });
  });

  it('contagem soma folha e débito declarado, cada mês uma vez', () => {
    const X = '57000000000157';
    const b = montar({
      clientes: [cli(X)],
      declaracoes: [emDia(X, '04'), emDia(X, '05'), emDia(X, '06', { debito_apurado: 0 })],
      movimentos: [m(X, 2026, 5, 'FPG'), m(X, 2026, 7, 'FPG'), m(X, 2025, 11, 'FPG')],
    });
    // 04 (débito), 05 (débito + folha = 1 mês), 07 (folha); 06 sem débito; 11/2025 fora dos 12 meses
    expect(mesesComFolhaOuDebitoNos12Meses(b, X)).toBe(3);
    expect(mesesComFolhaOuDebitoNos12Meses(base, P)).toBe(3);
    expect(mesesComFolhaOuDebitoNos12Meses(base, V)).toBe(1);
  });
});

describe('clientes inativos não aparecem em lugar nenhum', () => {
  const ATIVO = '30000000000130';
  const INAT = '31000000000131'; // ex-cliente: procuração ainda ativa, coleta traz as DCTFs dele
  const FILIAL_INAT = '31000000000212'; // fora do cadastro, raiz só de inativo
  const FILIAL_ATIVA_CAD = '32000000000232'; // filial ATIVA cadastrada
  const MATRIZ_FORA = '32000000000151'; // matriz fora do cadastro, raiz com cliente ativo
  const base = montar({
    clientes: [cli(ATIVO), cli(INAT, { ativo: 0 }), cli(FILIAL_ATIVA_CAD, { tipo_empresa: 'Filial' })],
    declaracoes: [
      ...['04', '05', '06', '07', '08', '09', '10', '11'].map((mm) => emDia(ATIVO, mm)),
      // inativo: atrasada, em andamento, sem movimento (dispensa), lacunas
      d(INAT, '2026-05', 'Original', '2026-07-20T10:00:00'),
      d(INAT, '2026-06', 'Original sem movimento', '2026-07-10T10:00:00'),
      d(INAT, '2026-10', 'Original', null, { situacao: 'Em andamento' }),
      d(FILIAL_INAT, '2026-07', 'Original', '2026-09-20T10:00:00'),
      d(FILIAL_INAT, '2026-10', 'Original', null, { situacao: 'Em andamento' }),
      d(MATRIZ_FORA, '2026-07', 'Original', '2026-09-20T10:00:00'),
    ],
    movimentos: [m(INAT, 2026, 9, 'FPG'), m(INAT, 2026, 10, 'FPG'), m(INAT, 2026, 11, 'FPG')],
  });
  const raizInat = INAT.slice(0, 8);
  const temInat = (cnpjs: string[]) => cnpjs.some((c) => c.replace(/\D/g, '').startsWith(raizInat));

  it('nenhum card traz o inativo nem a filial dele', () => {
    expect(temInat(calcularClientesSemDCTFVigente(base).map((i) => i.cnpj))).toBe(false);
    expect(temInat(calcularClientesSemDCTFComMovimento(base).map((i) => i.cnpj))).toBe(false);
    expect(temInat(calcularCompetenciasAnterioresVencidas(base).map((i) => i.cnpj))).toBe(false);
    expect(temInat(avaliarDCTFsForaDoPrazo(base).map((i) => i.cnpj))).toBe(false);
    expect(temInat(calcularDCTFsEmAndamento(base).map((i) => i.cnpj))).toBe(false);
    expect(temInat(calcularClientesDispensadosDCTF(base).map((i) => i.cnpj))).toBe(false);
    expect(temInat(calcularClientesSemMovimentacao(base).map((i) => i.cnpj))).toBe(false);
  });

  it('raiz de inativo não vai para foraDoCadastro; raiz com cliente ativo vai', () => {
    const fora = calcularForaDoCadastro(base).map((g) => g.cnpj.replace(/\D/g, ''));
    expect(fora).toEqual([MATRIZ_FORA]);
  });

  it('totais não contam o inativo', () => {
    const t = calcularTotais({
      semDCTFVigente: calcularClientesSemDCTFVigente(base),
      competenciasAnteriores: calcularCompetenciasAnterioresVencidas(base),
      foraDoPrazo: calcularDCTFsForaDoPrazo(base),
      foraDoCadastro: calcularForaDoCadastro(base),
      semMovimentacao: 0,
      emAndamento: 0,
      dispensados: 0,
    });
    expect(t).toMatchObject({ clientesComPendencia: 0, pendenciaAConferir: 0, aVencer: 0, foraDoCadastro: 1 });
  });

  it('criarFiltroInativos (relatórios do painel antigo) aplica a mesma regra', () => {
    const ehInativo = criarFiltroInativos([
      { cnpj_limpo: ATIVO, ativo: 1 },
      { cnpj_limpo: INAT, ativo: 0 },
      { cnpj_limpo: FILIAL_ATIVA_CAD, ativo: 1 },
      { cnpj_limpo: '33000000000133', ativo: 0 },
      { cnpj_limpo: '33000000000133', ativo: 1 }, // duplicado: o ativo prevalece
    ]);
    expect(ehInativo(INAT)).toBe(true);
    expect(ehInativo('31.000.000/0001-31')).toBe(true);
    expect(ehInativo(FILIAL_INAT)).toBe(true);
    expect(ehInativo(ATIVO)).toBe(false);
    expect(ehInativo(MATRIZ_FORA)).toBe(false);
    expect(ehInativo('99999999000199')).toBe(false);
    expect(ehInativo('33000000000133')).toBe(false);
    expect(ehInativo(null)).toBe(false);
  });
});

describe('sem movimentação e vigente: filtros e marcadores', () => {
  it('sem movimentação usa o filtro único (exclui filial e inativo)', () => {
    const MAT = '40000000000140';
    const FIL = '41000000000241';
    const INA = '42000000000142';
    const base = montar({
      clientes: [cli(MAT), cli(FIL, { tipo_empresa: 'Filial' }), cli(INA, { ativo: 0 }), cli('49000000000149')],
      movimentos: [m('49000000000149', 2024, 11, 'CTB')],
    });
    const cnpjs = calcularClientesSemMovimentacao(base).map((i) => i.cnpj.replace(/\D/g, ''));
    expect(cnpjs).toContain(MAT);
    expect(cnpjs).not.toContain(FIL);
    expect(cnpjs).not.toContain(INA);
  });

  it('coletaAteOVencimento só é calculado com a vigente vencida', () => {
    const C = '43000000000143';
    // fim da coleta (01/12) antes do vencimento de 11/2026 (31/12): na vigente a vencer, não marca
    const base = montar({ clientes: [cli(C)], declaracoes: [d('44000000000144', '2026-10', 'Original', '2026-12-01T09:00:00')] });
    const item = calcularClientesSemDCTFVigente(base).find((i) => i.cnpj === C)!;
    expect(item.status).toBe('a_vencer');
    expect(item.coletaAteOVencimento).toBe(false);
  });
});

describe('totais: partição explícita', () => {
  const t = calcularTotais({
    semDCTFVigente: [
      { cnpj: '10000000000100', status: 'vencida' as const }, // omissa
      { cnpj: '30000000000100', status: 'a_vencer' as const, requerAnalise: true }, // a conferir
      { cnpj: '40000000000100', status: 'a_vencer' as const }, // a vencer
      { cnpj: '50000000000100', status: 'a_vencer' as const }, // a vencer, mas tem anterior a conferir
      { cnpj: '60000000000100', status: 'a_vencer' as const }, // a vencer, mas tem anterior firme
      { cnpj: '80000000000100', status: 'vencida' as const, coletaAteOVencimento: true }, // a conferir
    ],
    competenciasAnteriores: [{ cnpj: '50000000000100', requerAnalise: true }, { cnpj: '60000000000100' }],
    foraDoPrazo: [{ cnpj: '10000000000100' }, { cnpj: '20000000000100' }, { cnpj: '90000000000100', foraDoCadastro: true }],
    foraDoCadastro: [{ cnpj: '90000000000100' }],
    semMovimentacao: 1,
    emAndamento: 2,
    dispensados: 3,
  });

  it('omissas e entreguesComAtraso podem se sobrepor; clientesComPendencia é a união', () => {
    expect(t.omissas).toBe(2); // 1..., 6...
    expect(t.entreguesComAtraso).toBe(2); // 1..., 2...
    expect(t.clientesComPendencia).toBe(3); // 1, 2, 6
  });

  it('a conferir, a vencer e fora do cadastro não se sobrepõem a nada', () => {
    expect(t.pendenciaAConferir).toBe(3); // 3, 5, 8
    expect(t.aVencer).toBe(1); // 4
    expect(t.foraDoCadastro).toBe(1); // 9
    // 8 CNPJs distintos = soma dos grupos disjuntos
    expect(t.clientesComPendencia! + t.pendenciaAConferir! + t.aVencer! + t.foraDoCadastro!).toBe(8);
    expect(t.disponivel).toBe(true);
    expect(t.informativos).toEqual({ semMovimentacao: 1, emAndamento: 2, dispensados: 3 });
  });

  it('totais indisponíveis: números em null', () => {
    const i = totaisIndisponiveis('falhou', { semMovimentacao: 0, emAndamento: 0, dispensados: 0 });
    expect(i).toMatchObject({ disponivel: false, clientesComPendencia: null, omissas: null, aVencer: null });
  });
});

describe('errosQueImpedem (e-mail e relatório)', () => {
  it('carga de fonte de dados impede; carga:atualizacoes e outros módulos não', () => {
    const erros = [
      { modulo: 'carga:atualizacoes', mensagem: 'x' },
      { modulo: 'clientesSemMovimentacao', mensagem: 'y' },
    ];
    expect(errosQueImpedem({ erros }, ['clientesSemDCTFComMovimento'])).toEqual([]);
    expect(errosQueImpedem({ erros: [...erros, { modulo: 'carga:hostDados', mensagem: 'z' }] }, [])).toHaveLength(1);
    expect(errosQueImpedem({ erros: [{ modulo: 'clientesSemDCTFComMovimento', mensagem: 'w' }] }, ['clientesSemDCTFComMovimento'])).toHaveLength(1);
  });
});
