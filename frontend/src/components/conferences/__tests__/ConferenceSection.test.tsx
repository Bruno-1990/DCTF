import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import type { ReactElement } from 'react';
import { BuildingOfficeIcon } from '@heroicons/react/24/outline';
import { ConferenceSection } from '../ConferenceSection';
import type { ConferenceSectionConfig, RecorteSecao } from '../ConferenceSection';
import { secaoCompetenciasAnteriores, secaoForaDoPrazo, secaoSemDCTFComMovimento, secaoSemDCTFVigente } from '../secoesConferencia';
import type { GrupoConferencia } from '../../../services/conferences-modules';
import summaryRecorte from './__fixtures__/summaryRecorte';

const exportToExcel = vi.fn(async (_opts: unknown) => {});
vi.mock('../../../utils/exportExcel', () => ({ exportToExcel: (o: unknown) => exportToExcel(o) }));

interface Item {
  id: string;
  cnpj: string;
  razao_social: string;
  comp: string;
  grupo: GrupoConferencia;
  grupoCliente: GrupoConferencia | null;
}

const itens: Item[] = Array.from({ length: 25 }, (_, i) => ({
  id: `i${i}`,
  cnpj: `${String(10 + i).padStart(2, '0')}000000000100`,
  razao_social: i === 7 ? 'FORMASET INDUSTRIAL' : `Empresa ${i}`,
  comp: i % 2 ? '10/2026' : '09/2026',
  grupo: 'aVencer',
  grupoCliente: 'aVencer',
}));

const config: ConferenceSectionConfig<Item> = {
  titulo: 'Seção de teste',
  icone: BuildingOfficeIcon,
  corIcone: 'text-gray-500',
  descricao: 'Descrição da seção',
  meta: { baseLegal: { norma: 'Lei 10.426/2002, art. 7º', descricao: 'Multa.' }, recomendacao: 'Transmitir.' },
  rotuloItem: ['cliente', 'clientes'],
  idDoItem: (i) => i.id,
  colunas: [
    { id: 'empresa', header: 'Empresa', render: (i) => i.razao_social, exportValue: (i) => i.razao_social },
    { id: 'comp', header: 'Competência', render: (i) => i.comp, exportValue: (i) => i.comp },
    { id: 'so-tela', header: 'Só na tela', render: () => 'x' },
  ],
  exportacao: { arquivo: 'teste', planilha: 'Teste', titulo: 'Teste' },
  vazio: 'Nada aqui.',
  acao: { label: 'Abrir', onClick: vi.fn() },
  detalhe: (i) => <p>detalhe de {i.razao_social}</p>,
  grupoDaLinha: (i) => ({ grupo: i.grupo, grupoCliente: i.grupoCliente }),
};

function Harness(props: { recorte?: RecorteSecao | null; cfg?: ConferenceSectionConfig<Item>; lista?: Item[] }) {
  const [aberta, setAberta] = useState(true);
  return (
    <ConferenceSection
      config={props.cfg ?? config}
      itens={props.lista ?? itens}
      expanded={aberta}
      onToggle={() => setAberta((v) => !v)}
      recorte={props.recorte}
    />
  );
}

const linhasDoCorpo = () => screen.getAllByRole('row').filter((r) => r.closest('tbody'));

describe('ConferenceSection', () => {
  beforeEach(() => exportToExcel.mockClear());

  it('cabeçalho: título, descrição, total = tamanho da lista; base legal/recomendação só sob demanda', () => {
    render(<Harness />);
    expect(screen.getByText('Seção de teste')).toBeInTheDocument();
    expect(screen.getByText('Descrição da seção')).toBeInTheDocument();
    expect(screen.getByTestId('total-secao')).toHaveTextContent('25 clientes');
    // fora do corpo da seção até pedir
    expect(screen.queryByTestId('meta-modulo')).not.toBeInTheDocument();
    const botao = screen.getByRole('button', { name: /Base legal/ });
    expect(botao).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(botao);
    expect(botao).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('meta-modulo')).toHaveTextContent('Base legal: Lei 10.426/2002, art. 7º. Multa.');
    expect(screen.getByTestId('meta-modulo')).toHaveTextContent('O que fazer: Transmitir.');
    fireEvent.click(botao);
    expect(screen.queryByTestId('meta-modulo')).not.toBeInTheDocument();
  });

  it('paginação de 10 em 10', () => {
    render(<Harness />);
    expect(linhasDoCorpo()).toHaveLength(10);
    expect(screen.getByText(/Página 1 de 3/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Próxima' }));
    expect(screen.getByText(/Página 2 de 3/)).toBeInTheDocument();
    expect(screen.getByText('Empresa 10')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Próxima' }));
    expect(linhasDoCorpo()).toHaveLength(5);
  });

  it('filtro por razão social e por CNPJ, com contagem de filtrados e volta à página 1', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Próxima' }));
    const busca = screen.getByLabelText('Filtrar por CNPJ ou Razão Social');
    fireEvent.change(busca, { target: { value: 'formaset' } });
    expect(linhasDoCorpo()).toHaveLength(1);
    expect(screen.getByTestId('total-secao')).toHaveTextContent('25 clientes · 1 filtrado');
    fireEvent.change(busca, { target: { value: '12.000' } });
    expect(screen.getByText('Empresa 2')).toBeInTheDocument();
    fireEvent.change(busca, { target: { value: 'não existe' } });
    expect(screen.getByText('Nenhum resultado para o filtro informado.')).toBeInTheDocument();
  });

  it('exporta só as colunas com exportValue e só as linhas filtradas', async () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText('Filtrar por CNPJ ou Razão Social'), { target: { value: 'formaset' } });
    fireEvent.click(screen.getByTitle('Exportar para Excel'));
    await vi.waitFor(() => expect(exportToExcel).toHaveBeenCalledTimes(1));
    const opts = exportToExcel.mock.calls[0][0] as any;
    expect(opts.headers).toEqual(['Empresa', 'Competência']);
    expect(opts.data).toEqual([['FORMASET INDUSTRIAL', '10/2026']]);
    expect(opts.sheetName).toBe('Teste');
    expect(opts.filename).toMatch(/^teste-\d{4}-\d{2}-\d{2}\.xlsx$/);
    // base legal e recomendação saem da tela, mas vão na planilha
    expect(opts.metadata).toMatchObject({
      Total: '1',
      Filtro: 'formaset',
      'Base legal': 'Lei 10.426/2002, art. 7º. Multa.',
      'O que fazer': 'Transmitir.',
    });
  });

  it('nome do arquivo com a data de São Paulo (01:30 UTC de 12/12 ainda é 11/12 em SP)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-12T01:30:00Z'));
    try {
      render(<Harness />);
      fireEvent.click(screen.getByTitle('Exportar para Excel'));
      await vi.waitFor(() => expect(exportToExcel).toHaveBeenCalledTimes(1));
      expect((exportToExcel.mock.calls[0][0] as any).filename).toBe('teste-2026-12-11.xlsx');
    } finally {
      vi.useRealTimers();
    }
  });

  it('cabeçalho acessível: h2 > button com aria-expanded; filtro e Exportar fora do botão', () => {
    render(<Harness />);
    const heading = screen.getByRole('heading', { level: 2, name: /Seção de teste/ });
    const toggle = within(heading).getByRole('button', { name: /Seção de teste/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAttribute('aria-controls');
    expect(document.getElementById(toggle.getAttribute('aria-controls')!)).toContainElement(screen.getByRole('table'));
    const exportar = screen.getByRole('button', { name: /Exportar/ });
    const busca = screen.getByLabelText('Filtrar por CNPJ ou Razão Social');
    expect(toggle).not.toContainElement(exportar);
    expect(toggle).not.toContainElement(busca);
    // nenhum botão aninhado em outro botão (nem role="button" envolvendo o cabeçalho)
    for (const b of screen.getAllByRole('button')) expect(b.parentElement?.closest('button, [role="button"]')).toBeNull();
    // digitar/clicar no filtro não recolhe a seção
    fireEvent.click(busca);
    fireEvent.keyDown(busca, { key: 'Enter' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('página limitada ao total: estava na pág. 3, lista reduz para 8 itens → mostra os 8', () => {
    const { rerender } = render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Próxima' }));
    fireEvent.click(screen.getByRole('button', { name: 'Próxima' }));
    expect(screen.getByText(/Página 3 de 3/)).toBeInTheDocument();
    rerender(<Harness lista={itens.slice(0, 8)} />);
    expect(linhasDoCorpo()).toHaveLength(8);
    expect(screen.getByText('Empresa 0')).toBeInTheDocument();
    expect(screen.queryByText(/Página \d de/)).not.toBeInTheDocument();
  });

  it('expandir/recolher pelo cabeçalho; detalhe e ação por linha', () => {
    render(<Harness />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Ver detalhes' })[0]);
    expect(screen.getByText('detalhe de Empresa 0')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Abrir' })[0]);
    expect(config.acao!.onClick).toHaveBeenCalledWith(itens[0]);
    const cabecalho = screen.getByRole('button', { expanded: true, name: /Seção de teste/ });
    fireEvent.click(cabecalho);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    // o total continua visível recolhido
    expect(screen.getByTestId('total-secao')).toHaveTextContent('25 clientes');
  });

  it('recorte por grupo: só linhas com item.grupo = grupo do card (e cliente contado nele); contagem "N de M", sem banner repetido', () => {
    const lista: Item[] = itens.map((i, k) =>
      k === 0
        ? { ...i, grupo: 'firme', grupoCliente: 'firme' }
        : k === 1
          ? { ...i, grupo: 'firme', grupoCliente: 'firme' }
          : k === 2
            ? { ...i, grupo: 'aVencer', grupoCliente: 'firme' } // linha de outro grupo de um cliente firme
            : i,
    );
    render(<Harness lista={lista} recorte={{ grupo: 'firme', rotulo: 'Pendência firme' }} />);
    expect(screen.getByTestId('total-secao')).toHaveTextContent('2 de 25 clientes');
    expect(screen.getByTestId('total-secao')).toHaveAttribute('title', 'Só as linhas do grupo Pendência firme');
    expect(screen.queryByText(/Mostrando só as linhas/)).not.toBeInTheDocument();
    expect(linhasDoCorpo()).toHaveLength(2);
    expect(screen.queryByText('Empresa 2')).not.toBeInTheDocument();
  });

  it('lista vazia mostra o texto da config', () => {
    render(<Harness lista={[]} />);
    expect(screen.getByText('Nada aqui.')).toBeInTheDocument();
    expect(screen.queryByTitle('Exportar para Excel')).not.toBeInTheDocument();
  });

  it('competências anteriores: agrupa por cliente (padrão) e por competência; total = itens; clientes distintos', () => {
    const ctx = { summary: summaryRecorte, navegar: vi.fn() };
    const lista = summaryRecorte.modulos.competenciasAnterioresVencidas;
    render(
      <ConferenceSection config={secaoCompetenciasAnteriores(ctx)} itens={lista} expanded onToggle={() => {}} />,
    );
    expect(screen.getByTestId('total-secao')).toHaveTextContent(`${lista.length} competências · 5 clientes`);
    const grupoCliente = screen.getByText(/2 competências:/);
    expect(grupoCliente).toHaveTextContent('10/2026, 09/2026');
    fireEvent.change(screen.getByLabelText('Agrupar:'), { target: { value: 'competencia' } });
    const cabecalhos = screen.getAllByText(/^Competência \d{2}\/\d{4} ·/);
    expect(cabecalhos.map((c) => c.textContent)).toEqual([
      'Competência 10/2026 · 4 clientes',
      'Competência 09/2026 · 1 cliente',
      'Competência 05/2026 · 1 cliente',
    ]);
    fireEvent.change(screen.getByLabelText('Agrupar:'), { target: { value: '' } });
    expect(within(screen.getByRole('table')).queryByText(/^Competência \d{2}\/\d{4} ·/)).not.toBeInTheDocument();
  });

  it('selo da linha = item.grupo do backend; indicador "cliente contado em X" só quando grupoCliente difere', () => {
    const ctx = { summary: summaryRecorte, navegar: vi.fn() };
    const lista = summaryRecorte.modulos.clientesSemDCTFVigente;
    render(<ConferenceSection config={secaoSemDCTFVigente(ctx)} itens={lista} expanded onToggle={() => {}} />);
    expect(screen.getAllByText('A vencer em 20 dias')).toHaveLength(2);
    expect(screen.getAllByText('A conferir')).toHaveLength(2);
    // só o 52945020000139 (item a conferir, cliente firme) tem o indicador (texto no tooltip, não na célula)
    expect(screen.getAllByRole('img', { name: /^Cliente contado em/ })).toHaveLength(1);
    expect(screen.getByRole('img', { name: 'Cliente contado em Pendência firme' })).toHaveAttribute(
      'title',
      expect.stringContaining('Pendência firme'),
    );
    expect(screen.queryByText(/^cliente:/)).not.toBeInTheDocument();
  });

  it('tela enxuta: regime abreviado, motivo em chips (texto completo no tooltip/detalhe), sem mensagem/severidade', () => {
    const ctx = { summary: summaryRecorte, navegar: vi.fn() };
    const lista = summaryRecorte.modulos.clientesSemDCTFVigente;
    render(<ConferenceSection config={secaoSemDCTFVigente(ctx)} itens={lista} expanded onToggle={() => {}} />);
    const cabecalhos = within(screen.getByRole('table')).getAllByRole('columnheader').map((h) => h.textContent);
    expect(cabecalhos).not.toContain('Mensagem');
    expect(cabecalhos).not.toContain('Severidade');
    expect(cabecalhos).not.toContain('Grupo do cliente');
    expect(screen.getAllByText('LP')[0]).toHaveAttribute('title', 'LUCRO PRESUMIDO');
    expect(screen.getAllByText('SN')).toHaveLength(2);
    // FORMASET: folha, faturamento, débito → chips curtos; frase inteira no title
    const formaset = screen.getByText('FORMASET INDUSTRIAL LTDA').closest('tr')!;
    for (const c of ['Folha', 'Faturamento', 'Débito recente']) expect(within(formaset).getByText(c)).toBeInTheDocument();
    expect(within(formaset).getByText('Folha').parentElement).toHaveAttribute(
      'title',
      'folha no SCI; faturamento (não Simples); débito declarado nas últimas competências (10/2026)',
    );
    expect(within(formaset).queryByText(/Prazo em 20 dia/)).not.toBeInTheDocument();
    // CENTRAL: só contábil (sem "Folha"); ZEGBOX: sem movimento + sem DCTF na coleta
    const central = screen.getByText('CENTRAL CONTABIL LTDA').closest('tr')!;
    expect(within(central).getByText('Só contábil')).toBeInTheDocument();
    expect(within(central).queryByText('Folha')).not.toBeInTheDocument();
    const zeg = screen.getByText(/^ZEGBOX/).closest('tr')!;
    expect(within(zeg).getByText('Sem movimento no SCI')).toBeInTheDocument();
    expect(within(zeg).getByText('Sem DCTF na coleta')).toBeInTheDocument();
    // a mensagem e o grupo do cliente ficam no detalhe da linha
    fireEvent.click(within(zeg).getByRole('button', { name: 'Ver detalhes' }));
    expect(screen.getByText(/Prazo em 20 dia/)).toBeInTheDocument();
    expect(screen.getByText('Cliente contado em')).toBeInTheDocument();
  });

  it('item sem `grupo` (backend antigo): selo neutro "—", não "A vencer"', () => {
    const ctx = { summary: summaryRecorte, navegar: vi.fn() };
    const semGrupo: Record<string, unknown> = { ...summaryRecorte.modulos.clientesSemDCTFVigente[0] };
    delete semGrupo.grupo;
    delete semGrupo.grupoCliente;
    const lista = [semGrupo as unknown as (typeof summaryRecorte.modulos.clientesSemDCTFVigente)[number]];
    render(<ConferenceSection config={secaoSemDCTFVigente(ctx)} itens={lista} expanded onToggle={() => {}} />);
    expect(screen.queryByText(/A vencer/)).not.toBeInTheDocument();
    expect(screen.getByTitle('Grupo não informado pelo servidor.')).toHaveTextContent('—');
  });

  it('status "vencida" (dados sintéticos): o grupo vem do backend, sem regra no front', () => {
    const ctx = { summary: summaryRecorte, navegar: vi.fn() };
    const base = summaryRecorte.modulos.clientesSemDCTFVigente[0];
    const lista = [
      { ...base, id: 'v1', cnpj: '11111111000111', razao_social: 'VENCIDA FIRME', status: 'vencida' as const, diasParaVencer: null, diasAteVencimento: -3, requerAnalise: false, grupo: 'firme' as const, grupoCliente: 'firme' as const },
      { ...base, id: 'v2', cnpj: '22222222000122', razao_social: 'VENCIDA A CONFERIR', status: 'vencida' as const, diasParaVencer: null, diasAteVencimento: -3, coletaAteOVencimento: true, requerAnalise: false, grupo: 'aConferir' as const, grupoCliente: 'aConferir' as const },
      // o front não recalcula: mesmo "a_vencer", se o backend disser firme, o selo é firme
      { ...base, id: 'v3', cnpj: '33333333000133', razao_social: 'DECIDIDO NO BACKEND', grupo: 'firme' as const, grupoCliente: 'firme' as const },
    ];
    const { rerender } = render(<ConferenceSection config={secaoSemDCTFVigente(ctx)} itens={lista} expanded onToggle={() => {}} />);
    expect(screen.getAllByText('Pendência firme')).toHaveLength(2);
    expect(screen.getByText('A conferir')).toHaveAttribute('title', expect.stringMatching(/coleta do e-CAC terminou/));
    rerender(
      <ConferenceSection
        config={secaoSemDCTFVigente(ctx)}
        itens={lista}
        expanded
        onToggle={() => {}}
        recorte={{ grupo: 'firme', rotulo: 'Pendência firme' }}
      />,
    );
    expect(screen.getByText('VENCIDA FIRME')).toBeInTheDocument();
    expect(screen.getByText('DECIDIDO NO BACKEND')).toBeInTheDocument();
    expect(screen.queryByText('VENCIDA A CONFERIR')).not.toBeInTheDocument();
  });

  it('export repõe as colunas antigas + grupo e motivo (vigente, com movimento, fora do prazo)', async () => {
    const ctx = { summary: summaryRecorte, navegar: vi.fn() };
    const m = summaryRecorte.modulos;
    const exportarSecao = async (el: ReactElement) => {
      exportToExcel.mockClear();
      const { unmount } = render(el);
      fireEvent.click(screen.getByTitle('Exportar para Excel'));
      await vi.waitFor(() => expect(exportToExcel).toHaveBeenCalledTimes(1));
      unmount();
      return exportToExcel.mock.calls[0][0] as { headers: string[]; data: (string | number)[][] };
    };

    const vig = await exportarSecao(
      <ConferenceSection config={secaoSemDCTFVigente(ctx)} itens={m.clientesSemDCTFVigente} expanded onToggle={() => {}} />,
    );
    expect(vig.headers).toEqual([
      'Empresa', 'CNPJ', 'Regime', 'Competência', 'Vencimento', 'Dias para vencer', 'Situação',
      'Grupo', 'Grupo do cliente', 'Severidade', 'Motivo / evidências', 'Mensagem',
    ]);
    const linha52 = vig.data.find((r) => r[1] === '52.945.020/0001-39')!;
    expect(linha52.slice(5, 10)).toEqual(['20 dias', 'A conferir', 'A conferir', 'Pendência firme', 'Média']);

    const mov = await exportarSecao(
      <ConferenceSection config={secaoSemDCTFComMovimento(ctx)} itens={m.clientesSemDCTFComMovimento} expanded onToggle={() => {}} />,
    );
    expect(mov.headers).toEqual([
      'Empresa', 'CNPJ', 'Regime', 'Competência', 'Movimento em', 'Movimento no SCI', 'Lançamentos no mês', 'Vencimento',
      'Dias até vencimento', 'Situação', 'Grupo', 'Grupo do cliente', 'Possível obrigação', 'Motivo da análise',
      'Evidências', 'Motivo da obrigação',
    ]);
    const col = (h: string) => mov.headers.indexOf(h);
    const acai = mov.data.find((r) => r[1] === '11.318.082/0001-33')!;
    // evidências em coluna própria, separada do motivo da análise
    expect(acai[col('Evidências')]).toBe('faturamento (não Simples); débito declarado nas últimas competências (10/2026)');
    expect(acai[col('Motivo da análise')]).toBe('—');
    expect(acai[col('Regime')]).toBe('LUCRO REAL');

    const fp = await exportarSecao(
      <ConferenceSection config={secaoForaDoPrazo(ctx)} itens={m.dctfsForaDoPrazo} expanded onToggle={() => {}} />,
    );
    expect(fp.headers).toEqual([
      'Empresa', 'CNPJ', 'Período', 'Vencimento', 'Transmissão', 'Atraso', 'Tipo', 'Situação da DCTF', 'Severidade',
      'Situação', 'Grupo', 'Grupo do cliente', 'Mensagem',
    ]);
    expect(fp.data[0].slice(9, 12)).toEqual(['Entregue com atraso', 'Pendência firme', 'Pendência firme']);
  });
});
