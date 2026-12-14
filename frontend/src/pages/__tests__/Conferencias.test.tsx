import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Conferencias from '../Conferencias';
import summaryRecorte from '../../components/conferences/__tests__/__fixtures__/summaryRecorte';
import { DEFAULT_SECTION_ORDER, mesclarOrdemSecoes } from '../../components/conferences/secoesConferencia';
import type { ConferenceSummary } from '../../services/conferences-modules';

const fetchConferenceSummary = vi.fn<() => Promise<ConferenceSummary>>();
vi.mock('../../services/conferences-modules', () => ({
  fetchConferenceSummary: () => fetchConferenceSummary(),
}));

/** Totais coerentes com o RECORTE (os do summary real contam a carteira toda). */
const summary: ConferenceSummary = {
  ...summaryRecorte,
  totais: {
    ...summaryRecorte.totais!,
    omissas: 1,
    entreguesComAtraso: 2,
    clientesComPendencia: 3,
    pendenciaAConferir: 4,
    aVencer: 3,
    foraDoCadastro: 2,
    informativos: { semMovimentacao: 2, emAndamento: 2, dispensados: 2 },
  },
};

async function abrirPagina() {
  render(
    <MemoryRouter>
      <Conferencias />
    </MemoryRouter>,
  );
  return screen.findByText('Conferências');
}

const secoes = () => screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'));

describe('página /conferencias', () => {
  beforeEach(() => {
    localStorage.clear();
    fetchConferenceSummary.mockReset();
    fetchConferenceSummary.mockResolvedValue(summary);
  });

  it('cards dos grupos, seções novas, base legal e sem "período inconsistente"', async () => {
    await abrirPagina();
    expect(screen.getByTestId('card-firme')).toHaveTextContent('3');
    expect(screen.queryByText(/Período inconsistente/i)).not.toBeInTheDocument();
    expect(secoes()).toEqual([
      'Clientes sem DCTF na competência vigente',
      'Clientes sem DCTF com movimento no mês',
      'Competências anteriores vencidas',
      'DCTFs entregues fora do prazo',
      'Fora do cadastro',
      'Clientes sem obrigação de transmitir DCTF',
      'Clientes sem movimentação há 12 meses ou mais',
      'Em andamento',
    ]);
    const vigente = screen.getByRole('region', { name: 'Clientes sem DCTF na competência vigente' });
    expect(within(vigente).getByTestId('total-secao')).toHaveTextContent('4 clientes');
    // base legal fora do corpo: abre pelo botão "Base legal"
    expect(within(vigente).queryByTestId('meta-modulo')).not.toBeInTheDocument();
    fireEvent.click(within(vigente).getByRole('button', { name: /Base legal/ }));
    expect(within(vigente).getByTestId('meta-modulo')).toHaveTextContent('Lei 10.426/2002, art. 7º');
    const mov = screen.getByRole('region', { name: 'Clientes sem DCTF com movimento no mês' });
    expect(mov).toHaveTextContent('Movimento no SCI em 11/2026 e sem DCTFWeb no mesmo mês.');
    expect(mov).not.toHaveTextContent('mês anterior');
    // cabeçalho em uma linha discreta; sem a dica de arrastar em texto
    expect(screen.getByTestId('dados-atualizados')).toHaveTextContent('Competência 11/2026 · declarações até');
    expect(screen.queryByText(/Arraste uma seção/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Todos com procuração/)).not.toBeInTheDocument();
    expect(screen.queryByText(/10\.168/)).not.toBeInTheDocument();
  });

  /** CNPJs (formatados) visíveis nas seções. */
  const cnpjsVisiveis = () =>
    new Set(
      screen
        .getAllByRole('region')
        .flatMap((r) => within(r).queryAllByText(/^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/))
        .map((e) => e.textContent),
    );

  it('card de grupo recorta: só linhas do grupo; clientes distintos = banner = card', async () => {
    await abrirPagina();
    fireEvent.click(screen.getByTestId('card-firme'));
    expect(screen.getByText(/Filtrando pelo grupo/)).toHaveTextContent('Pendência firme: 3 clientes');
    // um único banner de recorte (sem o repetido dentro de cada seção)
    expect(screen.getAllByRole('button', { name: /^Mostrar tud/ })).toHaveLength(1);
    // a vigente do 52945020000139 é "a conferir" (cliente firme): não entra no recorte firme → seção oculta
    expect(secoes()).toEqual(['Competências anteriores vencidas', 'DCTFs entregues fora do prazo']);
    expect(cnpjsVisiveis().size).toBe(3);
    for (const r of screen.getAllByRole('region')) expect(within(r).queryByText('A conferir')).not.toBeInTheDocument();
    const anteriores = screen.getByRole('region', { name: 'Competências anteriores vencidas' });
    expect(within(anteriores).getByTestId('total-secao')).toHaveTextContent(/^1 de \d+ competências/);

    fireEvent.click(screen.getByRole('button', { name: 'Mostrar tudo' }));
    expect(secoes()).toHaveLength(8);
    // fora do recorte, a linha "a conferir" do cliente firme aparece com a nota
    const vigente = screen.getByRole('region', { name: 'Clientes sem DCTF na competência vigente' });
    fireEvent.click(within(vigente).getByRole('button', { name: /Clientes sem DCTF na competência vigente/ }));
    expect(within(vigente).getByRole('img', { name: 'Cliente contado em Pendência firme' })).toBeInTheDocument();
  });

  it.each([
    ['firme', 3],
    ['aConferir', 4],
    ['aVencer', 3],
    ['foraDoCadastro', 2],
  ] as const)('recorte %s: clientes visíveis = número do card (%i)', async (grupo, n) => {
    await abrirPagina();
    expect(screen.getByTestId(`card-${grupo}`)).toHaveTextContent(String(n));
    fireEvent.click(screen.getByTestId(`card-${grupo}`));
    expect(screen.getByText(/Filtrando pelo grupo/)).toHaveTextContent(`: ${n} cliente`);
    expect(cnpjsVisiveis().size).toBe(n);
  });

  it('totais indisponíveis: cards de grupo desabilitados, sem recorte', async () => {
    fetchConferenceSummary.mockResolvedValue({
      ...summary,
      totais: { ...summary.totais!, disponivel: false, indisponivelMotivo: 'falha', clientesComPendencia: null },
    });
    await abrirPagina();
    expect(screen.getByTestId('card-firme')).toBeDisabled();
    fireEvent.click(screen.getByTestId('card-firme'));
    expect(screen.queryByText(/Filtrando pelo grupo/)).not.toBeInTheDocument();
    expect(secoes()).toHaveLength(8);
  });

  it('item sem `grupo` (backend antigo): cards de grupo desabilitados, selo neutro, sem recorte', async () => {
    const semGrupo = <T extends object>(l: T[] | undefined) =>
      (l ?? []).map((i) => {
        const copia = { ...i } as Record<string, unknown>;
        delete copia.grupo;
        delete copia.grupoCliente;
        return copia;
      });
    const m = summary.modulos;
    fetchConferenceSummary.mockResolvedValue({
      ...summary,
      modulos: {
        ...m,
        clientesSemDCTFVigente: semGrupo(m.clientesSemDCTFVigente),
        clientesSemDCTFComMovimento: semGrupo(m.clientesSemDCTFComMovimento),
        competenciasAnterioresVencidas: semGrupo(m.competenciasAnterioresVencidas),
        dctfsForaDoPrazo: semGrupo(m.dctfsForaDoPrazo),
      },
    } as unknown as ConferenceSummary);
    await abrirPagina();
    for (const g of ['firme', 'aConferir', 'aVencer', 'foraDoCadastro']) expect(screen.getByTestId(`card-${g}`)).toBeDisabled();
    fireEvent.click(screen.getByTestId('card-aVencer'));
    expect(screen.queryByText(/Filtrando pelo grupo/)).not.toBeInTheDocument();
    expect(secoes()).toHaveLength(8);
    const vigente = screen.getByRole('region', { name: 'Clientes sem DCTF na competência vigente' });
    fireEvent.click(within(vigente).getByRole('button', { name: /Clientes sem DCTF na competência vigente/ }));
    expect(within(vigente).queryByText(/A vencer/)).not.toBeInTheDocument();
    expect(within(vigente).getAllByTitle('Grupo não informado pelo servidor.')).toHaveLength(4);
  });

  it('card informativo sempre ABRE a seção (não alterna) e rola até ela', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    await abrirPagina();
    const secao = () => screen.getByRole('region', { name: 'Em andamento' });
    const toggle = () => within(secao()).getByRole('button', { name: /Em andamento/ });
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByTestId('info-clientesEmAndamento'));
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByTestId('info-clientesEmAndamento'));
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    await vi.waitFor(() => expect(scroll).toHaveBeenCalled());
    expect(scroll.mock.instances[0]).toBe(document.getElementById('secao-clientesEmAndamento'));
  });

  it('banner de erros: erro de card e erro sem card juntos, os dois aparecem', async () => {
    fetchConferenceSummary.mockResolvedValue({
      ...summary,
      erros: [
        { modulo: 'clientesSemMovimentacao', mensagem: 'falha card' },
        { modulo: 'matrizesNaoCadastradas', mensagem: 'falha alerta' },
      ],
    });
    await abrirPagina();
    expect(screen.getByRole('alert')).toHaveTextContent('falha card');
    expect(screen.getByText(/falha alerta/)).toBeInTheDocument();
  });
});

describe('mesclarOrdemSecoes (ordem salva no localStorage)', () => {
  it('sem ordem salva: padrão', () => {
    expect(mesclarOrdemSecoes(null)).toEqual([...DEFAULT_SECTION_ORDER]);
  });

  it('ordem antiga: mantém a ordem do usuário, tira a aposentada e encaixa as novas', () => {
    const antiga = [
      'clientesEmAndamento',
      'clientesSemDCTFVigente',
      'dctfsPeriodoInconsistente',
      'clientesSemDCTFComMovimento',
      'clientesDispensadosDCTF',
      'dctfsForaDoPrazo',
      'clientesSemMovimentacao',
    ];
    expect(mesclarOrdemSecoes(antiga)).toEqual([
      'clientesEmAndamento',
      'clientesSemDCTFVigente',
      'clientesSemDCTFComMovimento',
      'competenciasAnterioresVencidas',
      'clientesDispensadosDCTF',
      'dctfsForaDoPrazo',
      'foraDoCadastro',
      'clientesSemMovimentacao',
    ]);
  });
});
