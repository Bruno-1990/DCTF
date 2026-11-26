/**
 * Controlador de Benefícios Fiscais (Compete + Invest)
 */

import { Request, Response } from 'express';
import multer from 'multer';
import path from 'path';
import { BeneficiosService } from '../services/BeneficiosService';
import { FontePlanilhaService } from '../services/FontePlanilhaService';
import { SubstitutoService } from '../services/SubstitutoService';
import substitutoScheduler from '../services/SubstitutoScheduler';

const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (['.csv', '.xls', '.xlsx'].includes(ext)) cb(null, true);
    else cb(new Error('Tipo de arquivo não permitido. Use: .csv, .xls, .xlsx'));
  },
});

export const beneficiosUploadMiddleware = upload.single('arquivo');

export class BeneficiosController {
  private service = new BeneficiosService();
  private fonteService = new FontePlanilhaService();
  private substitutoService = new SubstitutoService();

  // ─── Compete ───

  async listarCompete(req: Request, res: Response): Promise<void> {
    try {
      const page = parseInt(req.query['page'] as string) || 1;
      const limit = parseInt(req.query['limit'] as string) || 50;
      const busca = (req.query['busca'] as string) || undefined;
      res.json(await this.service.listarCompete(page, limit, busca));
    } catch (error: any) {
      console.error('[BENEFICIOS] Erro listarCompete:', error);
      res.status(500).json({ error: error?.message || 'Erro interno' });
    }
  }

  async importarCompete(req: Request, res: Response): Promise<void> {
    try {
      if (!req.file) { res.status(400).json({ error: 'Arquivo é obrigatório' }); return; }
      const result = await this.service.importarCompete(req.file.buffer, req.file.originalname);
      res.json({ success: true, message: `${result.importados} registro(s) importado(s).`, ...result });
    } catch (error: any) {
      console.error('[BENEFICIOS] Erro importarCompete:', error);
      res.status(500).json({ error: error?.message || 'Erro ao importar' });
    }
  }

  async comparacaoCompete(req: Request, res: Response): Promise<void> {
    try {
      const page = parseInt(req.query['page'] as string) || 1;
      const limit = parseInt(req.query['limit'] as string) || 50;
      const busca = (req.query['busca'] as string) || undefined;
      res.json(await this.service.comparacaoCompete(page, limit, busca));
    } catch (error: any) {
      console.error('[BENEFICIOS] Erro comparacaoCompete:', error);
      res.status(500).json({ error: error?.message || 'Erro interno' });
    }
  }

  async limparCompete(_req: Request, res: Response): Promise<void> {
    try {
      await this.service.limparCompete();
      res.json({ success: true, message: 'Registros Compete excluídos.' });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Erro interno' });
    }
  }

  // ─── Invest ───

  async listarInvest(req: Request, res: Response): Promise<void> {
    try {
      const page = parseInt(req.query['page'] as string) || 1;
      const limit = parseInt(req.query['limit'] as string) || 50;
      const busca = (req.query['busca'] as string) || undefined;
      res.json(await this.service.listarInvest(page, limit, busca));
    } catch (error: any) {
      console.error('[BENEFICIOS] Erro listarInvest:', error);
      res.status(500).json({ error: error?.message || 'Erro interno' });
    }
  }

  async importarInvest(req: Request, res: Response): Promise<void> {
    try {
      if (!req.file) { res.status(400).json({ error: 'Arquivo é obrigatório' }); return; }
      const result = await this.service.importarInvest(req.file.buffer, req.file.originalname);
      res.json({ success: true, message: `${result.importados} registro(s) importado(s).`, ...result });
    } catch (error: any) {
      console.error('[BENEFICIOS] Erro importarInvest:', error);
      res.status(500).json({ error: error?.message || 'Erro ao importar' });
    }
  }

  async comparacaoInvest(req: Request, res: Response): Promise<void> {
    try {
      const page = parseInt(req.query['page'] as string) || 1;
      const limit = parseInt(req.query['limit'] as string) || 50;
      const busca = (req.query['busca'] as string) || undefined;
      res.json(await this.service.comparacaoInvest(page, limit, busca));
    } catch (error: any) {
      console.error('[BENEFICIOS] Erro comparacaoInvest:', error);
      res.status(500).json({ error: error?.message || 'Erro interno' });
    }
  }

  async limparInvest(_req: Request, res: Response): Promise<void> {
    try {
      await this.service.limparInvest();
      res.json({ success: true, message: 'Registros Invest excluídos.' });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Erro interno' });
    }
  }

  // ─── Atualizar cadastro pela planilha ───
  // GET = prévia (não grava); POST = aplica.

  async sincronizarCadastro(req: Request, res: Response, aplicar: boolean): Promise<void> {
    try {
      const programa = req.params['programa'];
      if (programa !== 'compete' && programa !== 'invest') {
        res.status(400).json({ error: 'Programa inválido. Use compete ou invest.' }); return;
      }
      const result = await this.service.sincronizarCadastro(programa, aplicar);
      res.json({ success: true, ...result });
    } catch (error: any) {
      console.error('[BENEFICIOS] Erro sincronizarCadastro:', error);
      res.status(500).json({ error: error?.message || 'Erro ao atualizar o cadastro' });
    }
  }

  // ─── Tipos (tabela mestra de benefícios) ───

  async listarTipos(_req: Request, res: Response): Promise<void> {
    try {
      res.json({ success: true, data: await this.service.listarTipos() });
    } catch (error: any) {
      console.error('[BENEFICIOS] Erro listarTipos:', error);
      res.status(500).json({ success: false, error: error?.message || 'Erro interno' });
    }
  }

  async criarTipo(req: Request, res: Response): Promise<void> {
    try {
      const nome = String(req.body?.nome ?? '').trim();
      if (!nome) {
        res.status(400).json({ success: false, error: 'Nome do benefício é obrigatório.' });
        return;
      }
      res.json({ success: true, data: await this.service.criarTipo(nome) });
    } catch (error: any) {
      console.error('[BENEFICIOS] Erro criarTipo:', error);
      res.status(500).json({ success: false, error: error?.message || 'Erro interno' });
    }
  }

  // ─── REOA / Substituto (conferência de faturamento) ───

  async conferenciaSubstituto(_req: Request, res: Response): Promise<void> {
    try {
      res.json(await this.substitutoService.conferencia());
    } catch (error: any) {
      console.error('[BENEFICIOS] Erro conferenciaSubstituto:', error);
      res.status(500).json({ success: false, error: error?.message || 'Erro interno' });
    }
  }

  // Envia e-mail com a lista de clientes NÃO OK do grupo SUBSTITUTO.
  async enviarAvisoSubstituto(req: Request, res: Response): Promise<void> {
    try {
      const body = req.body || {};
      const destinatarios = Array.isArray(body.destinatarios)
        ? body.destinatarios
        : typeof body.destinatarios === 'string'
          ? String(body.destinatarios).split(',')
          : undefined;
      res.json(await this.substitutoService.enviarAviso(destinatarios));
    } catch (error: any) {
      console.error('[BENEFICIOS] Erro enviarAvisoSubstituto:', error);
      const status = error?.status === 400 ? 400 : 500;
      res.status(status).json({ success: false, error: error?.message || 'Erro ao enviar o aviso' });
    }
  }

  // Faturamento AO VIVO do SCI (Quadro 1) para 1 cliente — sob demanda.
  async faturamentoAoVivoSubstituto(req: Request, res: Response): Promise<void> {
    try {
      const clienteId = String(req.params['clienteId'] || '');
      if (!clienteId) { res.status(400).json({ success: false, error: 'clienteId é obrigatório.' }); return; }
      res.json(await this.substitutoService.faturamentoAoVivo(clienteId));
    } catch (error: any) {
      console.error('[BENEFICIOS] Erro faturamentoAoVivoSubstituto:', error);
      const status = error?.status === 404 ? 404 : 500;
      res.status(status).json({ success: false, error: error?.message || 'Erro ao consultar o SCI' });
    }
  }

  /**
   * Coleta em lote de TODOS os clientes do grupo — o mesmo que o job mensal faz.
   *
   * Responde 202 sem esperar o fim, e não 200 com o resultado: são seis ou mais
   * consultas à SP_BI_FAT em sequência, cada uma com timeout de 150s. Segurar a
   * requisição por vários minutos entregaria o pior dos dois mundos — o
   * navegador desiste, a coleta continua rodando no servidor, e quem clicou não
   * sabe se deu certo. Quem acompanha é o endpoint de status.
   */
  async coletarSubstituto(_req: Request, res: Response): Promise<void> {
    try {
      if (this.substitutoService.statusColeta.rodando) {
        res.status(409).json({
          success: false,
          error: 'Já existe uma coleta em andamento.',
          status: this.substitutoService.statusColeta,
        });
        return;
      }

      void substitutoScheduler.forcar().catch((err: any) => {
        console.error('[BENEFICIOS] Coleta REOA em lote falhou:', err?.message || err);
      });

      res.status(202).json({
        success: true,
        iniciada: true,
        status: this.substitutoService.statusColeta,
      });
    } catch (error: any) {
      console.error('[BENEFICIOS] Erro coletarSubstituto:', error);
      res.status(500).json({ success: false, error: error?.message || 'Erro ao iniciar a coleta' });
    }
  }

  /** Andamento da coleta em lote, para a tela acompanhar sem segurar requisição. */
  async statusColetaSubstituto(_req: Request, res: Response): Promise<void> {
    res.json({ success: true, status: this.substitutoService.statusColeta });
  }

  // ─── Fonte da planilha (Portal da Transparência) ───

  /**
   * Responde 200 mesmo quando o portal falha: o corpo traz `arquivoUrl: null` +
   * `erro`, e o frontend degrada para o link da página. Um portal fora do ar
   * não é erro desta API nem pode quebrar a tela de importação.
   */
  async fontePlanilha(req: Request, res: Response): Promise<void> {
    const programa = String(req.params['programa'] || '').toLowerCase();
    if (programa !== 'compete' && programa !== 'invest') {
      res.status(400).json({ error: "Programa inválido. Use 'compete' ou 'invest'." });
      return;
    }

    const fonte = await this.fonteService.obter(programa);
    if (fonte.erro) {
      console.warn(`[BENEFICIOS] Fonte ${programa} não resolvida: ${fonte.erro}`);
    }
    res.json(fonte);
  }
}
