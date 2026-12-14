import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { CardsTotais } from '../CardsTotais';
import type { TotaisConferencia } from '../../../services/conferences-modules';
import summaryRecorte from './__fixtures__/summaryRecorte';

const totaisReais = summaryRecorte.totais!;

function renderCards(totais: TotaisConferencia | null | undefined, extra: Partial<Parameters<typeof CardsTotais>[0]> = {}) {
  const onGrupo = vi.fn();
  const onInformativo = vi.fn();
  render(
    <CardsTotais
      totais={totais}
      vencimentoVigente="2026-12-31T12:00:00.000Z"
      grupoAtivo={null}
      onGrupo={onGrupo}
      onInformativo={onInformativo}
      {...extra}
    />,
  );
  return { onGrupo, onInformativo };
}

describe('CardsTotais', () => {
  it('mostra os grupos de `totais` do summary real, com detalhes', () => {
    renderCards(totaisReais);
    expect(screen.getByTestId('card-firme')).toHaveTextContent('Pendência firme4');
    expect(screen.getByTestId('card-firme')).toHaveTextContent('2 omissas · 2 com atraso');
    expect(screen.getByTestId('card-aConferir')).toHaveTextContent('A conferir33');
    expect(screen.getByTestId('card-aVencer')).toHaveTextContent('A vencer52');
    expect(screen.getByTestId('card-aVencer')).toHaveTextContent('vence 31/12');
    expect(screen.getByTestId('card-foraDoCadastro')).toHaveTextContent('Fora do cadastro14');
    expect(screen.getByTestId('info-clientesSemMovimentacao')).toHaveTextContent('10');
    expect(screen.getByTestId('info-clientesEmAndamento')).toHaveTextContent('2');
    expect(screen.getByTestId('info-clientesDispensadosDCTF')).toHaveTextContent('19');
    // o antigo "Total de pendências" (totalIssues) não existe mais
    expect(screen.queryByText(/Total de pend/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Totais indisponíveis/)).not.toBeInTheDocument();
  });

  it('informativo null aparece como "indisponível", nunca zero', () => {
    renderCards({ ...totaisReais, informativos: { semMovimentacao: null, emAndamento: 0, dispensados: null } });
    expect(screen.getByTestId('info-clientesSemMovimentacao')).toHaveTextContent('indisponível');
    expect(screen.getByTestId('info-clientesEmAndamento')).toHaveTextContent('0');
    expect(screen.getByTestId('info-clientesDispensadosDCTF')).toHaveTextContent('indisponível');
  });

  it('totais.disponivel=false: grupos indisponíveis e o motivo aparece', () => {
    renderCards({
      disponivel: false,
      indisponivelMotivo: 'Não calculados: falha em dctfsForaDoPrazo.',
      omissas: null,
      entreguesComAtraso: null,
      clientesComPendencia: null,
      pendenciaAConferir: null,
      foraDoCadastro: null,
      aVencer: null,
      informativos: { semMovimentacao: 3, emAndamento: null, dispensados: 1 },
    });
    for (const g of ['firme', 'aConferir', 'aVencer', 'foraDoCadastro']) {
      expect(screen.getByTestId(`card-${g}`)).toHaveTextContent('indisponível');
    }
    expect(screen.queryByText(/omissa/)).not.toBeInTheDocument();
    expect(screen.queryByText(/vence \d/)).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Totais indisponíveis: Não calculados: falha em dctfsForaDoPrazo.');
    expect(screen.getByTestId('info-clientesSemMovimentacao')).toHaveTextContent('3');
    expect(screen.getByTestId('info-clientesEmAndamento')).toHaveTextContent('indisponível');
  });

  it('totais.disponivel=false: cards de grupo desabilitados (disabled + aria-disabled), clique não recorta', () => {
    const { onGrupo, onInformativo } = renderCards(
      { ...totaisReais, disponivel: false, indisponivelMotivo: 'falha', clientesComPendencia: null },
      { grupoAtivo: 'firme' },
    );
    for (const g of ['firme', 'aConferir', 'aVencer', 'foraDoCadastro']) {
      const card = screen.getByTestId(`card-${g}`);
      expect(card).toBeDisabled();
      expect(card).toHaveAttribute('aria-disabled', 'true');
      expect(card).not.toHaveAttribute('aria-pressed');
      fireEvent.click(card);
    }
    expect(onGrupo).not.toHaveBeenCalled();
    // informativos continuam clicáveis
    fireEvent.click(screen.getByTestId('info-clientesSemMovimentacao'));
    expect(onInformativo).toHaveBeenCalledWith('clientesSemMovimentacao');
  });

  it('totais disponíveis: cards habilitados', () => {
    renderCards(totaisReais);
    expect(screen.getByTestId('card-firme')).toBeEnabled();
    expect(screen.getByTestId('card-firme')).toHaveAttribute('aria-disabled', 'false');
  });

  it('itens sem `grupo` (backend antigo): números aparecem, mas cards de grupo desabilitados', () => {
    const { onGrupo } = renderCards(totaisReais, { semRecorte: 'sem grupo por item' });
    for (const g of ['firme', 'aConferir', 'aVencer', 'foraDoCadastro']) {
      const card = screen.getByTestId(`card-${g}`);
      expect(card).toBeDisabled();
      expect(card).toHaveAttribute('title', 'sem grupo por item');
      fireEvent.click(card);
    }
    expect(screen.getByTestId('card-firme')).toHaveTextContent('Pendência firme4');
    expect(onGrupo).not.toHaveBeenCalled();
  });

  it('sem `totais` no summary: indisponível com motivo', () => {
    renderCards(undefined);
    expect(screen.getByTestId('card-firme')).toHaveTextContent('indisponível');
    expect(screen.getByRole('status')).toHaveTextContent('O servidor não enviou os totais.');
  });

  it('clique: card de grupo recorta; informativo abre a seção', () => {
    const { onGrupo, onInformativo } = renderCards(totaisReais, { grupoAtivo: 'aVencer' });
    expect(screen.getByTestId('card-aVencer')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('card-firme'));
    expect(onGrupo).toHaveBeenCalledWith('firme');
    fireEvent.click(screen.getByTestId('info-clientesEmAndamento'));
    expect(onInformativo).toHaveBeenCalledWith('clientesEmAndamento');
  });
});
