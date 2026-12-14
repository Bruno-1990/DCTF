import { describe, expect, it } from 'vitest';
import {
  afetaCard,
  algumSemGrupo,
  chipsMotivo,
  linhaNoGrupo,
  regimeCurto,
  seloDoItem,
  diasDesde,
  filtrarPorCnpjOuRazao,
  formatCNPJ,
  formatData,
  formatDataHoraCurta,
  formatMes,
  mensagemErroEnvioEmail,
  separarErros,
} from '../conferencias';

describe('formatMes', () => {
  it("'YYYY-MM' e 'YYYY-MM-DD' viram MM/AAAA sem passar por Date (não vira o mês anterior)", () => {
    expect(formatMes('2026-11')).toBe('11/2026');
    expect(formatMes('2026-01-01')).toBe('01/2026');
    expect(formatMes('2026-03-01T00:00:00.000Z')).toBe('03/2026');
  });

  it('vazio vira travessão; formato desconhecido volta como veio', () => {
    expect(formatMes(null)).toBe('—');
    expect(formatMes(undefined)).toBe('—');
    expect(formatMes('')).toBe('—');
    expect(formatMes('11/2026')).toBe('11/2026');
  });
});

describe('mensagemErroEnvioEmail', () => {
  const erro503 = (data: Record<string, unknown>) => ({ response: { status: 503, data } });

  it('503 com erros: rótulos legíveis, sem repetir, frases pontuadas', () => {
    const msg = mensagemErroEnvioEmail(
      erro503({
        error: 'Dados indisponíveis — e-mail NÃO enviado',
        erros: [
          { modulo: 'carga:hostDados', mensagem: 'x' },
          { modulo: 'carga:hostDados', mensagem: 'y' },
          { modulo: 'clientesSemDCTFComMovimento', mensagem: 'z' },
        ],
      }),
    );
    expect(msg).toBe(
      'Dados indisponíveis — e-mail NÃO enviado. Falha ao ler: movimento do SCI (host_dados), card "sem DCTF com movimento". Tente novamente em alguns minutos.',
    );
  });

  it('503 sem erros nem message: ainda termina a frase antes do "Tente novamente"', () => {
    expect(mensagemErroEnvioEmail(erro503({ error: 'Dados indisponíveis — e-mail NÃO enviado' }))).toBe(
      'Dados indisponíveis — e-mail NÃO enviado. Tente novamente em alguns minutos.',
    );
    expect(mensagemErroEnvioEmail(erro503({}))).toBe(
      'Dados indisponíveis — e-mail NÃO enviado. Tente novamente em alguns minutos.',
    );
  });

  it('503 só com message: usa o texto e não duplica a pontuação', () => {
    expect(mensagemErroEnvioEmail(erro503({ error: 'Sem dados.', message: 'Fonte indisponível.' }))).toBe(
      'Sem dados. Fonte indisponível. Tente novamente em alguns minutos.',
    );
    const longa = 'a'.repeat(300);
    expect(mensagemErroEnvioEmail(erro503({ message: longa }))).toContain(`${'a'.repeat(200)}… Tente`);
  });

  it('fora do 503: message, error ou a mensagem padrão', () => {
    expect(mensagemErroEnvioEmail({ response: { status: 500, data: { message: 'falhou' } } })).toBe('falhou');
    expect(mensagemErroEnvioEmail({ message: 'Network Error' })).toBe('Network Error');
    expect(mensagemErroEnvioEmail(null)).toBe('Erro ao enviar email');
  });
});

describe('afetaCard (banner de seções vazias)', () => {
  it('módulos com seção e fontes que alimentam seção', () => {
    for (const m of [
      'clientesSemDCTFVigente',
      'dctfsEmAndamento',
      'competenciasAnterioresVencidas',
      'foraDoCadastro',
      'carga:clientes',
      'carga:declaracoes',
      'carga:hostDados',
    ]) {
      expect(afetaCard(m)).toBe(true);
    }
  });

  it('matrizes não cadastradas e data de atualização não', () => {
    for (const m of ['matrizesNaoCadastradas', 'carga:atualizacoes', 'qualquerOutro']) {
      expect(afetaCard(m)).toBe(false);
    }
  });
});

describe('separarErros', () => {
  it('com erro de card e sem card ao mesmo tempo, nenhum some', () => {
    const erros = [
      { modulo: 'carga:hostDados', mensagem: 'a' },
      { modulo: 'matrizesNaoCadastradas', mensagem: 'b' },
      { modulo: 'carga:atualizacoes', mensagem: 'c' },
      { modulo: 'dctfsForaDoPrazo', mensagem: 'd' },
    ];
    const { comCard, semCard } = separarErros(erros);
    expect(comCard.map((e) => e.mensagem)).toEqual(['a', 'd']);
    expect(semCard.map((e) => e.mensagem)).toEqual(['b', 'c']);
    expect(comCard.length + semCard.length).toBe(erros.length);
  });

  it('lista vazia/ausente', () => {
    expect(separarErros(undefined)).toEqual({ comCard: [], semCard: [] });
  });
});

describe('formatação', () => {
  it('formatCNPJ', () => {
    expect(formatCNPJ('35957760000176')).toBe('35.957.760/0001-76');
    expect(formatCNPJ('35.957.760/0001-76')).toBe('35.957.760/0001-76');
    expect(formatCNPJ('123')).toBe('123');
    expect(formatCNPJ(null)).toBe('—');
  });

  it('formatData e formatDataHoraCurta no fuso de São Paulo', () => {
    expect(formatData('2026-12-31T12:00:00.000Z')).toBe('31/12/2026');
    expect(formatData('2026-12-01T01:00:00.000Z')).toBe('30/11/2026');
    expect(formatData(null)).toBe('—');
    expect(formatDataHoraCurta('2026-11-30T14:02:42.000Z')).toBe('30/11 11:02');
    expect(formatDataHoraCurta('lixo')).toBeNull();
  });

  it('diasDesde', () => {
    expect(diasDesde('2026-11-30T14:02:42.000Z', new Date('2026-12-11T17:52:07.349Z'))).toBe(11);
    expect(diasDesde(null, new Date())).toBeNull();
  });

  it('filtrarPorCnpjOuRazao: dígitos do CNPJ ou razão sem caixa', () => {
    const itens = [
      { cnpj: '35.957.760/0001-76', razao_social: 'FORMASET INDUSTRIAL LTDA' },
      { cnpj: '11318082000133', razao_social: 'ACAI BRASIL' },
      { cnpj: '05285270000100' },
    ];
    expect(filtrarPorCnpjOuRazao(itens, '359577')).toHaveLength(1);
    expect(filtrarPorCnpjOuRazao(itens, '11.318')).toEqual([itens[1]]);
    expect(filtrarPorCnpjOuRazao(itens, 'formaset')).toEqual([itens[0]]);
    expect(filtrarPorCnpjOuRazao(itens, '  ')).toHaveLength(3);
  });
});

describe('texto curto da tela', () => {
  it('regimeCurto', () => {
    expect(regimeCurto('SIMPLES NACIONAL')).toBe('SN');
    expect(regimeCurto('lucro presumido')).toBe('LP');
    expect(regimeCurto('LUCRO REAL')).toBe('LR');
    expect(regimeCurto(null)).toBe('—');
    expect(regimeCurto('OUTRO')).toBe('OUTRO');
  });

  it('chipsMotivo: marcadores + evidências em rótulos curtos, sem repetir', () => {
    expect(
      chipsMotivo({
        evidencias: ['folha no SCI', 'faturamento (não Simples)', 'débito declarado nas últimas competências (10/2026)'],
        debitoRecenteNaDCTF: true,
      }).map((c) => c.rotulo),
    ).toEqual(['Folha', 'Faturamento', 'Débito recente']);
    expect(
      chipsMotivo({
        requerAnalise: true,
        motivoAnalise: 'Movimento só contábil (CTB) no mês — confirmar obrigação (consulta Econet pendente).',
        evidencias: ['só movimento contábil no SCI'],
      }).map((c) => c.rotulo),
    ).toEqual(['Só contábil']);
    expect(
      chipsMotivo({ evidencias: [], semMovimentoNoSCI: true, semDeclaracaoNaJanela: true }).map((c) => c.rotulo),
    ).toEqual(['Sem movimento no SCI', 'Sem DCTF na coleta']);
    expect(chipsMotivo({})).toEqual([]);
  });

  it('item sem grupo (backend antigo): selo neutro e fora de qualquer recorte', () => {
    const selo = seloDoItem({ diasParaVencer: 20 }, 'vigente');
    expect(selo).toMatchObject({ grupo: null, rotulo: '—', tom: 'cinza' });
    expect(linhaNoGrupo({}, 'aVencer')).toBe(false);
    expect(algumSemGrupo([{ grupo: 'firme', grupoCliente: 'firme' }, {}])).toBe(true);
    expect(algumSemGrupo([{ grupo: 'firme', grupoCliente: null }])).toBe(false);
  });
});
