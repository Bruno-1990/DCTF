/**
 * Falha de carga nunca vira zero silencioso:
 *  - `listar*` sem base lança FonteIndisponivelError;
 *  - POST /api/conferencias/send-email-sem-dctf-com-movimento aborta (503) e
 *    NÃO envia o e-mail.
 * Banco, e-mail e trava de admin simulados (jest.mock): nenhuma conexão real.
 */
jest.mock('../../src/config/mysql', () => ({ executeQuery: jest.fn() }));
jest.mock('../../src/middleware/requireAdmin', () => ({
  requireAdmin: (_req: unknown, _res: unknown, next: () => void) => next(),
}));
jest.mock('../../src/services/EmailService', () => ({
  __esModule: true,
  default: {
    sendEmail: jest.fn(async () => true),
    generateSemDCTFComMovimentoEmailHTML: jest.fn(() => '<html></html>'),
    montarAssunto: jest.fn((t: string) => t),
  },
}));

import express from 'express';
import request from 'supertest';
import { executeQuery } from '../../src/config/mysql';
import EmailService from '../../src/services/EmailService';
import conferenciasRoutes from '../../src/routes/conferencias';
import { FonteIndisponivelError } from '../../src/services/conferences/dados/baseConferencia';
import { listarClientesSemDCTFComMovimento } from '../../src/services/conferences/modules/ClientesSemDCTFComMovimentoModule';
import { listarClientesSemDCTFVigente } from '../../src/services/conferences/modules/ClientesSemDCTFVigenteModule';
import { listarCompetenciasAnterioresVencidas } from '../../src/services/conferences/modules/CompetenciasAnterioresVencidasModule';
import { listarDCTFsForaDoPrazo } from '../../src/services/conferences/modules/DCTFsForaDoPrazoModule';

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

function simularBanco(falhar: 'hostDados' | null) {
  (executeQuery as jest.Mock).mockImplementation(async (sql: string) => {
    if (/FROM host_dados h/.test(sql)) {
      if (falhar === 'hostDados') throw new Error('host_dados fora do ar');
      return [{ cnpj: '11111111000111', ano: 2026, mes: 11, relatorio: 'FPG', total: 3, cod_emp: 1 }];
    }
    if (/FROM dctf_declaracoes\s+WHERE/.test(sql)) return [];
    if (/FROM clientes/.test(sql)) return CLIENTES;
    return [{ d_c: null, d_u: null, h_c: null, h_u: null }];
  });
}

const app = express();
app.use(express.json());
app.use('/api/conferencias', conferenciasRoutes);

describe('falha de carga', () => {
  afterEach(() => {
    (executeQuery as jest.Mock).mockReset();
    (EmailService.sendEmail as jest.Mock).mockClear();
  });

  it('listar* sem base lança erro quando falta fonte necessária', async () => {
    simularBanco('hostDados');
    await expect(listarClientesSemDCTFComMovimento()).rejects.toBeInstanceOf(FonteIndisponivelError);
    await expect(listarClientesSemDCTFVigente()).rejects.toThrow(/hostDados/);
    await expect(listarCompetenciasAnterioresVencidas()).rejects.toBeInstanceOf(FonteIndisponivelError);
    // fora do prazo não depende de host_dados: segue
    await expect(listarDCTFsForaDoPrazo()).resolves.toEqual([]);
  });

  it('e-mail "sem DCTF com movimento" NÃO é enviado se a carga falhar', async () => {
    simularBanco('hostDados');
    const r = await request(app).post('/api/conferencias/send-email-sem-dctf-com-movimento').send({ to: 'ti' });
    expect(r.status).toBe(503);
    expect(r.body.success).toBe(false);
    expect(r.body.message).toMatch(/carga:hostDados/);
    expect(EmailService.sendEmail).not.toHaveBeenCalled();
  });

  it('com a carga ok o e-mail é enviado', async () => {
    simularBanco(null);
    const r = await request(app).post('/api/conferencias/send-email-sem-dctf-com-movimento').send({ to: 'ti' });
    expect(r.status).toBe(200);
    expect(EmailService.sendEmail).toHaveBeenCalledTimes(1);
  });
});
