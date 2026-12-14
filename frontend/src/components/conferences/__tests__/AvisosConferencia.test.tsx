import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { AvisosErros, DadosAtualizados } from '../AvisosConferencia';
import summaryRecorte from './__fixtures__/summaryRecorte';

describe('AvisosErros', () => {
  it('sem erros não mostra nada', () => {
    const { container } = render(<AvisosErros erros={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('só erro de card: banner vermelho', () => {
    render(<AvisosErros erros={[{ modulo: 'carga:hostDados', mensagem: 'timeout no host_dados' }]} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Movimento do SCI (host_dados) (carga:hostDados): timeout no host_dados');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('só erro sem card: aviso amarelo, sem banner vermelho', () => {
    render(<AvisosErros erros={[{ modulo: 'matrizesNaoCadastradas', mensagem: 'falhou X' }]} />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Conferência complementar não calculada');
    expect(screen.getByRole('status')).toHaveTextContent('falhou X');
  });

  it('erro de card E erro sem card ao mesmo tempo: as duas listas aparecem, nenhuma mensagem some', () => {
    const erros = [
      { modulo: 'dctfsForaDoPrazo', mensagem: 'erro A' },
      { modulo: 'carga:atualizacoes', mensagem: 'erro B' },
      { modulo: 'matrizesNaoCadastradas', mensagem: 'erro C' },
      { modulo: 'competenciasAnterioresVencidas', mensagem: 'erro D' },
    ];
    render(<AvisosErros erros={erros} />);
    const vermelho = screen.getByRole('alert');
    const amarelo = screen.getByRole('status');
    expect(vermelho).toHaveTextContent('erro A');
    expect(vermelho).toHaveTextContent('erro D');
    expect(amarelo).toHaveTextContent('Também não foram calculados');
    expect(amarelo).toHaveTextContent('erro B');
    expect(amarelo).toHaveTextContent('erro C');
    for (const e of erros) expect(screen.getByText(new RegExp(e.mensagem))).toBeInTheDocument();
  });
});

describe('DadosAtualizados', () => {
  const dados = summaryRecorte.dadosAtualizadosEm;

  it('uma linha com competência e datas; coleta com mais de 7 dias vira faixa curta com "saiba mais"', () => {
    render(
      <DadosAtualizados competencia="11/2026" dadosAtualizadosEm={dados} agora={new Date('2026-12-11T17:52:07.349Z')} />,
    );
    expect(screen.getByTestId('dados-atualizados')).toHaveTextContent(
      'Competência 11/2026 · declarações até 30/11 11:02 · SCI até 11/12 08:26',
    );
    expect(screen.getByRole('status')).toHaveTextContent(
      'Coleta do e-CAC com 11 dias — itens sem DCTF podem já estar entregues',
    );
    // detalhe só sob demanda
    expect(screen.queryByText(/A coleta é manual/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'saiba mais' }));
    expect(screen.getByRole('status')).toHaveTextContent('A última transmissão coletada do e-CAC tem 11 dias');
    expect(screen.getByRole('status')).toHaveTextContent('Atualize a coleta antes de cobrar');
  });

  it('coleta recente: sem aviso', () => {
    render(<DadosAtualizados dadosAtualizadosEm={dados} agora={new Date('2026-12-03T12:00:00.000Z')} />);
    expect(screen.getByTestId('dados-atualizados')).toHaveTextContent('declarações até 30/11 11:02');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('data indisponível por erro de carga', () => {
    render(
      <DadosAtualizados
        dadosAtualizadosEm={{ declaracoes: null, declaracoesSync: null, hostDados: null }}
        erros={[{ modulo: 'carga:atualizacoes', mensagem: 'x' }]}
        agora={new Date()}
      />,
    );
    expect(screen.getByTestId('dados-atualizados')).toHaveTextContent('data de atualização dos dados indisponível');
  });
});
