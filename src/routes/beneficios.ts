import { Router } from 'express';
import { BeneficiosController, beneficiosUploadMiddleware } from '../controllers/BeneficiosController';

const router = Router();
const controller = new BeneficiosController();

// Compete
router.get('/compete', (req, res) => controller.listarCompete(req, res));
router.get('/compete/comparacao', (req, res) => controller.comparacaoCompete(req, res));
router.post('/compete/importar', beneficiosUploadMiddleware, (req, res) => controller.importarCompete(req, res));
router.delete('/compete/limpar', (req, res) => controller.limparCompete(req, res));

// Invest
router.get('/invest', (req, res) => controller.listarInvest(req, res));
router.get('/invest/comparacao', (req, res) => controller.comparacaoInvest(req, res));
router.post('/invest/importar', beneficiosUploadMiddleware, (req, res) => controller.importarInvest(req, res));
router.delete('/invest/limpar', (req, res) => controller.limparInvest(req, res));

// Atualizar o cadastro dos clientes pela planilha importada (compete | invest)
router.get('/sincronizar/:programa', (req, res) => controller.sincronizarCadastro(req, res, false));
router.post('/sincronizar/:programa', (req, res) => controller.sincronizarCadastro(req, res, true));

// Tipos (tabela mestra de benefícios) — antes de qualquer rota com :param
router.get('/tipos', (req, res) => controller.listarTipos(req, res));
router.post('/tipos', (req, res) => controller.criarTipo(req, res));

// REOA — conferência de faturamento do grupo SUBSTITUTO
router.get('/substituto/conferencia', (req, res) => controller.conferenciaSubstituto(req, res));
// Coleta em lote (todos os clientes do grupo) — assíncrona; acompanhe pelo status.
router.post('/substituto/coletar', (req, res) => controller.coletarSubstituto(req, res));
router.get('/substituto/coleta/status', (req, res) => controller.statusColetaSubstituto(req, res));
router.get('/substituto/faturamento/:clienteId', (req, res) => controller.faturamentoAoVivoSubstituto(req, res));
router.post('/substituto/aviso', (req, res) => controller.enviarAvisoSubstituto(req, res));

// Fonte da planilha no Portal da Transparência (compete | invest)
router.get('/fonte/:programa', (req, res) => controller.fontePlanilha(req, res));

export default router;
