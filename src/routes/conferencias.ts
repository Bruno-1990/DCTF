import { Router } from 'express';
import { errosQueImpedem, gerarResumoConferencias } from '../services/conferences/ConferenceModulesService';
import EmailService from '../services/EmailService';
import { requireAdmin } from '../middleware/requireAdmin';

const router = Router();

const DOMINIO_EMAIL = '@central-rnc.com.br';

// GET /api/conferencias/summary - Novo resumo modular de conferências
router.get('/summary', async (req, res) => {
  try {
    const summary = await gerarResumoConferencias();
    res.json({ success: true, data: summary });
  } catch (error: any) {
    console.error('[Conferências] Erro ao gerar resumo:', error);
    res.status(500).json({
      success: false,
      error: 'Falha ao gerar resumo de conferências',
      details: error?.message,
    });
  }
});

// POST /api/conferencias/send-email-sem-dctf-com-movimento - Envia email com relatório "Clientes sem DCTF mas com Movimento"
router.post('/send-email-sem-dctf-com-movimento', requireAdmin, async (req, res) => {
  try {
    const emailDestinoRaw = (req.body?.to ?? req.body?.email ?? '').toString().trim();
    if (!emailDestinoRaw) {
      res.status(400).json({
        success: false,
        error: 'Destinatário obrigatório',
        message: 'Informe o email de destino (ex: ti ou ti@central-rnc.com.br).',
      });
      return;
    }
    const emailDestino = emailDestinoRaw.includes('@')
      ? emailDestinoRaw
      : `${emailDestinoRaw}${DOMINIO_EMAIL}`;
    if (!emailDestino.toLowerCase().endsWith(DOMINIO_EMAIL)) {
      res.status(400).json({
        success: false,
        error: 'Destinatário inválido',
        message: `Só é permitido enviar para emails ${DOMINIO_EMAIL}`,
      });
      return;
    }

    const summary = await gerarResumoConferencias();
    // Falha de carga (ou do próprio card) aborta: e-mail com lista vazia diria
    // "ninguém pendente" quando na verdade os dados não foram lidos.
    const impedimentos = errosQueImpedem(summary, ['clientesSemDCTFComMovimento']);
    if (impedimentos.length) {
      res.status(503).json({
        success: false,
        error: 'Dados indisponíveis — e-mail NÃO enviado',
        message: impedimentos.map((e) => `${e.modulo}: ${e.mensagem}`).join('; '),
        erros: impedimentos,
      });
      return;
    }
    const clientes = summary.modulos.clientesSemDCTFComMovimento;

    const htmlContent = EmailService.generateSemDCTFComMovimentoEmailHTML(clientes);
    await EmailService.sendEmail({
      to: emailDestino,
      subject: EmailService.montarAssunto('Clientes com movimento e sem DCTF', clientes.length),
      html: htmlContent,
    });

    res.json({
      success: true,
      message: `Email enviado com sucesso para ${emailDestino}`,
      data: { total: clientes.length, destinatario: emailDestino },
    });
  } catch (error: any) {
    console.error('[Conferências] Erro ao enviar email sem DCTF com movimento:', error);
    res.status(500).json({
      success: false,
      error: 'Erro ao enviar email',
      message: error?.message || 'Erro desconhecido',
    });
  }
});

export default router;


