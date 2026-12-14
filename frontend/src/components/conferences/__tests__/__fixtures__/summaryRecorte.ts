/**
 * Recorte do GET /api/conferencias/summary real (rodada 5, 11/12/2026): poucos
 * itens de cada módulo, escolhidos para cobrir os grupos (firme, a conferir,
 * a vencer, fora do cadastro) e o caso "item num grupo, cliente noutro".
 */
import type { ConferenceSummary } from "../../../../services/conferences-modules";

const summaryRecorte = {
  "generatedAt": "2026-12-11T17:52:07.349Z",
  "competenciaVigente": {
    "mes": 11,
    "ano": 2026,
    "competencia": "11/2026"
  },
  "modulos": {
    "clientesSemDCTFVigente": [
      {
        "id": "298cddd5-ea22-4635-8d3e-1c1c3df49812",
        "cnpj": "35957760000176",
        "razao_social": "FORMASET INDUSTRIAL LTDA",
        "regime_tributario": "LUCRO PRESUMIDO",
        "competencia_vigente": "11/2026",
        "vencimento": "2026-12-31T12:00:00.000Z",
        "diasAteVencimento": 20,
        "severidade": "medium",
        "mensagem": "Cliente sem DCTF transmitida na competência 11/2026. Prazo em 20 dia(s).",
        "status": "a_vencer",
        "diasParaVencer": 20,
        "movimentos": {
          "folha": true,
          "fiscal": true,
          "contabil": true
        },
        "semMovimentoNoSCI": false,
        "semDeclaracaoNaJanela": false,
        "coletaAteOVencimento": false,
        "debitoRecenteNaDCTF": true,
        "competenciaDebitoRecente": "10/2026",
        "movimentoRecorrenteSemDCTF": false,
        "evidencias": [
          "folha no SCI",
          "faturamento (não Simples)",
          "débito declarado nas últimas competências (10/2026)"
        ],
        "motivo": "folha no SCI; faturamento (não Simples); débito declarado nas últimas competências (10/2026)",
        "requerAnalise": false,
        "motivoAnalise": null,
        "grupo": "aVencer",
        "grupoCliente": "aVencer"
      },
      {
        "id": "a3ec690f-1152-4250-9fd7-413638bc71c1",
        "cnpj": "37092170000153",
        "razao_social": "ELETRO MAQUINAS ATACADISTA LTDA",
        "regime_tributario": "LUCRO PRESUMIDO",
        "competencia_vigente": "11/2026",
        "vencimento": "2026-12-31T12:00:00.000Z",
        "diasAteVencimento": 20,
        "severidade": "medium",
        "mensagem": "Cliente sem DCTF transmitida na competência 11/2026. Prazo em 20 dia(s).",
        "status": "a_vencer",
        "diasParaVencer": 20,
        "movimentos": {
          "folha": false,
          "fiscal": true,
          "contabil": true
        },
        "semMovimentoNoSCI": false,
        "semDeclaracaoNaJanela": false,
        "coletaAteOVencimento": false,
        "debitoRecenteNaDCTF": false,
        "competenciaDebitoRecente": null,
        "movimentoRecorrenteSemDCTF": false,
        "evidencias": [
          "faturamento (não Simples)"
        ],
        "motivo": "faturamento (não Simples)",
        "requerAnalise": false,
        "motivoAnalise": null,
        "grupo": "aVencer",
        "grupoCliente": "aVencer"
      },
      {
        "id": "8072e5f0-f406-4341-a945-ef69cdbe26ad",
        "cnpj": "32401481000133",
        "razao_social": "CENTRAL CONTABIL LTDA",
        "regime_tributario": "SIMPLES NACIONAL",
        "competencia_vigente": "11/2026",
        "vencimento": "2026-12-31T12:00:00.000Z",
        "diasAteVencimento": 20,
        "severidade": "medium",
        "mensagem": "Cliente sem DCTF transmitida na competência 11/2026. Prazo em 20 dia(s).",
        "status": "a_vencer",
        "diasParaVencer": 20,
        "movimentos": {
          "folha": false,
          "fiscal": false,
          "contabil": true
        },
        "semMovimentoNoSCI": false,
        "semDeclaracaoNaJanela": false,
        "coletaAteOVencimento": false,
        "debitoRecenteNaDCTF": true,
        "competenciaDebitoRecente": "10/2026",
        "movimentoRecorrenteSemDCTF": false,
        "evidencias": [
          "só movimento contábil no SCI",
          "débito declarado nas últimas competências (10/2026)"
        ],
        "motivo": "Movimento só contábil (CTB) no mês — confirmar obrigação (consulta Econet pendente).",
        "requerAnalise": true,
        "motivoAnalise": "Movimento só contábil (CTB) no mês — confirmar obrigação (consulta Econet pendente).",
        "grupo": "aConferir",
        "grupoCliente": "aConferir"
      },
      {
        "id": "3b847ccd-4a0c-4c24-a09d-247023eaa4c5",
        "cnpj": "52945020000139",
        "razao_social": "ZEGBOX INDUSTRIA E COMERCIO DE EMBALAGENS LTDA",
        "regime_tributario": "SIMPLES NACIONAL",
        "competencia_vigente": "11/2026",
        "vencimento": "2026-12-31T12:00:00.000Z",
        "diasAteVencimento": 20,
        "severidade": "medium",
        "mensagem": "Cliente sem DCTF transmitida na competência 11/2026. Prazo em 20 dia(s).",
        "status": "a_vencer",
        "diasParaVencer": 20,
        "movimentos": null,
        "semMovimentoNoSCI": true,
        "semDeclaracaoNaJanela": true,
        "coletaAteOVencimento": false,
        "debitoRecenteNaDCTF": false,
        "competenciaDebitoRecente": null,
        "movimentoRecorrenteSemDCTF": false,
        "evidencias": [],
        "motivo": "Sem movimento no SCI no mês (possível dispensa anterior à janela); Nenhuma declaração deste CNPJ na janela da coleta do e-CAC",
        "requerAnalise": true,
        "motivoAnalise": "Sem movimento no SCI no mês (possível dispensa anterior à janela); Nenhuma declaração deste CNPJ na janela da coleta do e-CAC",
        "grupo": "aConferir",
        "grupoCliente": "firme"
      }
    ],
    "clientesSemDCTFComMovimento": [
      {
        "cnpj": "11318082000133",
        "razao_social": "ACAI BRASIL INDUSTRIA E COMERCIO DE ALIMENTOS LTDA",
        "regime_tributario": "LUCRO REAL",
        "cod_emp": 2,
        "competencia_obrigacao": "11/2026",
        "competencia_movimento": "11/2026",
        "ano_movimento": 2026,
        "mes_movimento": 11,
        "tipos_movimento": [
          "CTB",
          "FISE",
          "FISS"
        ],
        "total_movimentacoes": 1275,
        "prazoVencimento": "2026-12-31T12:00:00.000Z",
        "diasAteVencimento": 20,
        "possivelObrigacaoEnvio": true,
        "motivoObrigacao": "Faturamento (não Simples); débito declarado nas últimas competências (10/2026) — obrigação de DCTFWeb na competência 11/2026 (IN RFB 2.237/2024).",
        "movimentos": {
          "folha": false,
          "fiscal": true,
          "contabil": true
        },
        "debitoRecenteNaDCTF": true,
        "competenciaDebitoRecente": "10/2026",
        "movimentoRecorrenteSemDCTF": false,
        "evidencias": [
          "faturamento (não Simples)",
          "débito declarado nas últimas competências (10/2026)"
        ],
        "motivo": "faturamento (não Simples); débito declarado nas últimas competências (10/2026)",
        "requerAnalise": false,
        "motivoAnalise": null,
        "coletaAteOVencimento": false,
        "status": "a_vencer",
        "diasParaVencer": 20,
        "grupo": "aVencer",
        "grupoCliente": "aVencer"
      },
      {
        "cnpj": "36578434000110",
        "razao_social": "ARAME NOBRE INDUSTRIA E COMERCIO LTDA",
        "regime_tributario": "SIMPLES NACIONAL",
        "cod_emp": 301,
        "competencia_obrigacao": "11/2026",
        "competencia_movimento": "11/2026",
        "ano_movimento": 2026,
        "mes_movimento": 11,
        "tipos_movimento": [
          "CTB"
        ],
        "total_movimentacoes": 237,
        "prazoVencimento": "2026-12-31T12:00:00.000Z",
        "diasAteVencimento": 20,
        "possivelObrigacaoEnvio": true,
        "motivoObrigacao": "Movimento só contábil (CTB) no mês — confirmar obrigação (consulta Econet pendente).",
        "movimentos": {
          "folha": false,
          "fiscal": false,
          "contabil": true
        },
        "debitoRecenteNaDCTF": true,
        "competenciaDebitoRecente": "10/2026",
        "movimentoRecorrenteSemDCTF": false,
        "evidencias": [
          "só movimento contábil no SCI",
          "débito declarado nas últimas competências (10/2026)"
        ],
        "motivo": "Movimento só contábil (CTB) no mês — confirmar obrigação (consulta Econet pendente).",
        "requerAnalise": true,
        "motivoAnalise": "Movimento só contábil (CTB) no mês — confirmar obrigação (consulta Econet pendente).",
        "coletaAteOVencimento": false,
        "status": "a_vencer",
        "diasParaVencer": 20,
        "grupo": "aConferir",
        "grupoCliente": "aConferir"
      }
    ],
    "dctfsForaDoPrazo": [
      {
        "id": "3b76e823-2788-479a-a27a-28253b03645e",
        "cnpj": "27.930.220/0001-70",
        "razao_social": "RECICLABEM METAIS LTDA",
        "periodo_apuracao": "2026-01",
        "data_transmissao": "2026-04-29T14:45:17.000Z",
        "data_vencimento": "2026-02-27T12:00:00.000Z",
        "dias_atraso": 61,
        "situacao": "Ativa",
        "tipo": "Original",
        "severidade": "high",
        "mensagem": "DCTF enviada com 61 dias de atraso. Prazo: 27/02/2026, Enviada: 29/04/2026",
        "foraDoCadastro": false,
        "grupo": "firme",
        "grupoCliente": "firme"
      },
      {
        "id": "ccd7bd18-33fc-47e0-a886-570d88f14785",
        "cnpj": "27.930.220/0001-70",
        "razao_social": "RECICLABEM METAIS LTDA",
        "periodo_apuracao": "2026-02",
        "data_transmissao": "2026-04-29T14:46:43.000Z",
        "data_vencimento": "2026-03-31T12:00:00.000Z",
        "dias_atraso": 29,
        "situacao": "Ativa",
        "tipo": "Original",
        "severidade": "medium",
        "mensagem": "DCTF enviada com 29 dias de atraso. Prazo: 31/03/2026, Enviada: 29/04/2026",
        "foraDoCadastro": false,
        "grupo": "firme",
        "grupoCliente": "firme"
      },
      {
        "id": "183f3158-65e4-499d-a65d-7d611b18294f",
        "cnpj": "65.529.518/0001-62",
        "razao_social": "K L S ASSESSORIA E CONSULTORIA LTDA",
        "periodo_apuracao": "2026-03",
        "data_transmissao": "2026-05-11T19:38:55.000Z",
        "data_vencimento": "2026-04-30T12:00:00.000Z",
        "dias_atraso": 11,
        "situacao": "Ativa",
        "tipo": "Original sem movimento",
        "severidade": "medium",
        "mensagem": "DCTF enviada com 11 dias de atraso. Prazo: 30/04/2026, Enviada: 11/05/2026",
        "foraDoCadastro": false,
        "grupo": "firme",
        "grupoCliente": "firme"
      }
    ],
    "dctfsPeriodoInconsistente": [],
    "clientesSemMovimentacao": [
      {
        "id": "5605c007-adfe-49c7-8da5-d0a724a5ad2e",
        "cnpj": "07.567.242/0001-00",
        "razao_social": "SERV-FOOD ALIMENTACAO E SERVICOS LTDA.",
        "ultima_movimentacao": null,
        "meses_sem_movimentacao": 25,
        "ultima_dctf": "2026-11-25T17:16:29.000Z",
        "severidade": "high",
        "mensagem": "Cliente sem movimentação registrada no SCI desde 11/2024 (início dos dados do SCI) — 25 meses.",
        "informativo": true,
        "nunca_teve_movimentacao": true,
        "contagem_desde": "2024-11"
      },
      {
        "id": "0e38536e-75dd-4c77-a724-64d53fdf11ae",
        "cnpj": "18.715.515/0001-33",
        "razao_social": "LECAPE COMERCIO DE TECIDOS E CONFECCOES LTDA",
        "ultima_movimentacao": null,
        "meses_sem_movimentacao": 25,
        "ultima_dctf": null,
        "severidade": "high",
        "mensagem": "Cliente sem movimentação registrada no SCI desde 11/2024 (início dos dados do SCI) — 25 meses.",
        "informativo": true,
        "nunca_teve_movimentacao": true,
        "contagem_desde": "2024-11"
      }
    ],
    "dctfsEmAndamento": [
      {
        "id": "793daf25726d1ae0296b463f9ab22106c50daa70",
        "cnpj": "03.080.722/0001-91",
        "razao_social": "TENAX DO BRASIL LTDA.",
        "periodo_apuracao": "2026-11",
        "situacao": "Em andamento",
        "tipo": "Original",
        "data_transmissao": null,
        "informativo": true,
        "foraDoCadastro": false
      },
      {
        "id": "72f7c15080c587d0a0ec9dbc121b3d88e298192f",
        "cnpj": "22.180.979/0001-60",
        "razao_social": "CLOSET COLLECTION CONFECCOES LTDA",
        "periodo_apuracao": "2026-11",
        "situacao": "Em andamento",
        "tipo": "Original",
        "data_transmissao": null,
        "informativo": true,
        "foraDoCadastro": false
      }
    ],
    "clientesDispensadosDCTF": [
      {
        "id": "90eeb98d-51ef-4784-ab3f-a0309c45ced0",
        "cnpj": "43.340.265/0001-41",
        "razao_social": "ACBL INFORMACOES LTDA",
        "periodo_original_sem_movimento": "2026-10",
        "data_transmissao_original": "2026-11-05T18:14:42.000Z",
        "competencia_vigente": "11/2026",
        "tem_movimentacao_atual": false,
        "mensagem": "Cliente dispensado de transmitir DCTF para 11/2026. Transmitiu \"Original sem movimento\" em 2026-10 e não teve movimentação desde então (IN RFB 2.237/2024, art. 6º, § 2º, II).",
        "tipo_declaracao_sem_movimento": "Original sem movimento",
        "informativo": true,
        "foraDoCadastro": false
      },
      {
        "id": "50723360-b700-4e94-a786-1a4256f9db9f",
        "cnpj": "41.004.473/0001-44",
        "razao_social": "AYKO HOLDING E PARTICIPACOES LTDA",
        "periodo_original_sem_movimento": "2026-10",
        "data_transmissao_original": "2026-11-13T18:41:12.000Z",
        "competencia_vigente": "11/2026",
        "tem_movimentacao_atual": false,
        "mensagem": "Cliente dispensado de transmitir DCTF para 11/2026. Transmitiu \"Original sem movimento\" em 2026-10 e não teve movimentação desde então (IN RFB 2.237/2024, art. 6º, § 2º, II).",
        "tipo_declaracao_sem_movimento": "Original sem movimento",
        "informativo": true,
        "foraDoCadastro": false
      }
    ],
    "competenciasAnterioresVencidas": [
      {
        "id": "f7d109c9-78d9-4473-8d8b-4054fe467453",
        "cnpj": "52945020000139",
        "razao_social": "ZEGBOX INDUSTRIA E COMERCIO DE EMBALAGENS LTDA",
        "regime_tributario": "SIMPLES NACIONAL",
        "competencia": "10/2026",
        "periodo_apuracao": "2026-10",
        "vencimento": "2026-11-30T12:00:00.000Z",
        "diasAtraso": 11,
        "severidade": "medium",
        "movimentos": {
          "folha": true,
          "fiscal": true,
          "contabil": true
        },
        "semMovimentoNoSCI": false,
        "coletaAteOVencimento": true,
        "semDeclaracaoNaJanela": true,
        "debitoRecenteNaDCTF": false,
        "competenciaDebitoRecente": null,
        "movimentoRecorrenteSemDCTF": true,
        "evidencias": [
          "folha no SCI",
          "movimento fiscal no SCI (Simples)"
        ],
        "motivo": "movimento recorrente e nenhuma DCTF na coleta — verificar procuração/e-CAC",
        "requerAnalise": false,
        "motivoAnalise": null,
        "mensagem": "Sem DCTF transmitida na competência 10/2026 (venceu em 30/11/2026, 11 dia(s) de atraso). Folha recorrente no SCI e nenhuma DCTF na coleta: movimento recorrente e nenhuma DCTF na coleta — verificar procuração/e-CAC.",
        "grupo": "aConferir",
        "grupoCliente": "firme"
      },
      {
        "id": "c017be7a-1e05-4730-bd98-8110b46fe99b",
        "cnpj": "52945020000139",
        "razao_social": "ZEGBOX INDUSTRIA E COMERCIO DE EMBALAGENS LTDA",
        "regime_tributario": "SIMPLES NACIONAL",
        "competencia": "09/2026",
        "periodo_apuracao": "2026-09",
        "vencimento": "2026-10-30T12:00:00.000Z",
        "diasAtraso": 42,
        "severidade": "high",
        "movimentos": {
          "folha": true,
          "fiscal": true,
          "contabil": true
        },
        "semMovimentoNoSCI": false,
        "coletaAteOVencimento": false,
        "semDeclaracaoNaJanela": true,
        "debitoRecenteNaDCTF": false,
        "competenciaDebitoRecente": null,
        "movimentoRecorrenteSemDCTF": true,
        "evidencias": [
          "folha no SCI",
          "movimento fiscal no SCI (Simples)"
        ],
        "motivo": "movimento recorrente e nenhuma DCTF na coleta — verificar procuração/e-CAC",
        "requerAnalise": false,
        "motivoAnalise": null,
        "mensagem": "Sem DCTF transmitida na competência 09/2026 (venceu em 30/10/2026, 42 dia(s) de atraso). Folha recorrente no SCI e nenhuma DCTF na coleta: movimento recorrente e nenhuma DCTF na coleta — verificar procuração/e-CAC.",
        "grupo": "firme",
        "grupoCliente": "firme"
      },
      {
        "id": "55d979a6-93ac-427e-8e23-8e657e6054aa",
        "cnpj": "40891182000152",
        "razao_social": "BRUCON CONSTRUCAO COMERCIO VAREJISTA DE MATERIAL DE CONSTRUCAO LTDA",
        "regime_tributario": "LUCRO PRESUMIDO",
        "competencia": "05/2026",
        "periodo_apuracao": "2026-05",
        "vencimento": "2026-06-30T12:00:00.000Z",
        "diasAtraso": 164,
        "severidade": "high",
        "movimentos": {
          "folha": false,
          "fiscal": false,
          "contabil": true
        },
        "semMovimentoNoSCI": false,
        "coletaAteOVencimento": false,
        "semDeclaracaoNaJanela": false,
        "debitoRecenteNaDCTF": false,
        "competenciaDebitoRecente": null,
        "movimentoRecorrenteSemDCTF": false,
        "evidencias": [
          "só movimento contábil no SCI"
        ],
        "motivo": "Movimento só contábil (CTB) no mês — confirmar obrigação (consulta Econet pendente).",
        "requerAnalise": true,
        "motivoAnalise": "Movimento só contábil (CTB) no mês — confirmar obrigação (consulta Econet pendente).",
        "mensagem": "Sem DCTF transmitida na competência 05/2026 (venceu em 30/06/2026, 164 dia(s) de atraso).",
        "grupo": "aConferir",
        "grupoCliente": "firme"
      },
      {
        "id": "0defa134-13d0-413f-97e1-e47d1008f1af",
        "cnpj": "27930220000170",
        "razao_social": "RECICLABEM METAIS LTDA",
        "regime_tributario": "LUCRO REAL",
        "competencia": "10/2026",
        "periodo_apuracao": "2026-10",
        "vencimento": "2026-11-30T12:00:00.000Z",
        "diasAtraso": 11,
        "severidade": "medium",
        "movimentos": {
          "folha": false,
          "fiscal": true,
          "contabil": true
        },
        "semMovimentoNoSCI": false,
        "coletaAteOVencimento": true,
        "semDeclaracaoNaJanela": false,
        "debitoRecenteNaDCTF": true,
        "competenciaDebitoRecente": "09/2026",
        "movimentoRecorrenteSemDCTF": false,
        "evidencias": [
          "faturamento (não Simples)",
          "débito declarado nas últimas competências (09/2026)"
        ],
        "motivo": "faturamento (não Simples); débito declarado nas últimas competências (09/2026)",
        "requerAnalise": false,
        "motivoAnalise": null,
        "mensagem": "Sem DCTF transmitida na competência 10/2026 (venceu em 30/11/2026, 11 dia(s) de atraso).",
        "grupo": "aConferir",
        "grupoCliente": "firme"
      },
      {
        "id": "96779392-34d2-4513-96ff-7a40c3eee181",
        "cnpj": "68049096000116",
        "razao_social": "ELOS SERVICO DE GESTAO LTDA",
        "regime_tributario": "LUCRO PRESUMIDO",
        "competencia": "10/2026",
        "periodo_apuracao": "2026-10",
        "vencimento": "2026-11-30T12:00:00.000Z",
        "diasAtraso": 11,
        "severidade": "medium",
        "movimentos": null,
        "semMovimentoNoSCI": true,
        "coletaAteOVencimento": true,
        "semDeclaracaoNaJanela": false,
        "debitoRecenteNaDCTF": false,
        "competenciaDebitoRecente": null,
        "movimentoRecorrenteSemDCTF": false,
        "evidencias": [],
        "motivo": "Sem movimento no SCI no mês (possível dispensa anterior à janela)",
        "requerAnalise": true,
        "motivoAnalise": "Sem movimento no SCI no mês (possível dispensa anterior à janela)",
        "mensagem": "Sem DCTF transmitida na competência 10/2026 (venceu em 30/11/2026, 11 dia(s) de atraso). Sem movimento no SCI no mês: conferir se há \"sem movimento\" anterior à janela da coleta.",
        "grupo": "aConferir",
        "grupoCliente": "aConferir"
      },
      {
        "id": "438d4b2b-b434-434d-a575-10ebe02dd0cf",
        "cnpj": "58071976000135",
        "razao_social": "LIDERANCA HOLDING E PARTICIPACOES LTDA",
        "regime_tributario": "LUCRO PRESUMIDO",
        "competencia": "10/2026",
        "periodo_apuracao": "2026-10",
        "vencimento": "2026-11-30T12:00:00.000Z",
        "diasAtraso": 11,
        "severidade": "medium",
        "movimentos": {
          "folha": false,
          "fiscal": false,
          "contabil": true
        },
        "semMovimentoNoSCI": false,
        "coletaAteOVencimento": true,
        "semDeclaracaoNaJanela": true,
        "debitoRecenteNaDCTF": false,
        "competenciaDebitoRecente": null,
        "movimentoRecorrenteSemDCTF": false,
        "evidencias": [
          "só movimento contábil no SCI"
        ],
        "motivo": "Movimento só contábil (CTB) no mês — confirmar obrigação (consulta Econet pendente).; Nenhuma declaração deste CNPJ na janela da coleta do e-CAC",
        "requerAnalise": true,
        "motivoAnalise": "Movimento só contábil (CTB) no mês — confirmar obrigação (consulta Econet pendente).; Nenhuma declaração deste CNPJ na janela da coleta do e-CAC",
        "mensagem": "Sem DCTF transmitida na competência 10/2026 (venceu em 30/11/2026, 11 dia(s) de atraso).",
        "grupo": "aConferir",
        "grupoCliente": "aConferir"
      }
    ]
  },
  "modulosMeta": {
    "clientesSemDCTFVigente": {
      "baseLegal": {
        "norma": "IN RFB 2.237/2024 (alterada pelas IN RFB 2.248/2025, 2.267/2025, 2.319/2026 e 2.325/2026) e Lei 10.426/2002, art. 7º",
        "descricao": "Toda pessoa jurídica é obrigada à DCTFWeb, salvo dispensa por \"sem movimento\". O prazo para entrega da DCTFWeb é o último dia útil do mês seguinte ao da competência (sábados, domingos e feriados nacionais não são dias úteis)."
      },
      "recomendacao": "Transmitir DCTFWeb da competência 11/2026 até 31/12/2026, ou verificar se há dispensa (IN RFB 2.237/2024 – sem movimento)."
    },
    "clientesSemDCTFComMovimento": {
      "baseLegal": {
        "norma": "IN RFB 2.237/2024 (alterada pelas IN RFB 2.248/2025, 2.267/2025, 2.319/2026 e 2.325/2026)",
        "descricao": "Quando há movimentação na competência, o declarante deve transmitir a DCTFWeb dessa competência até o último dia útil do mês seguinte."
      },
      "recomendacao": "Transmitir a DCTFWeb da competência indicada até o vencimento. Itens marcados \"requer análise\" (só contábil, ou Simples sem folha) devem ser conferidos antes."
    },
    "dctfsForaDoPrazo": {
      "baseLegal": {
        "norma": "Lei 10.426/2002, art. 7º",
        "descricao": "A entrega da DCTFWeb após o prazo, ou a falta de entrega, sujeita o declarante à multa do art. 7º da Lei 10.426/2002."
      },
      "recomendacao": "Transmissão após o prazo sujeita a multa do art. 7º da Lei 10.426/2002. Acompanhar a notificação de multa e evitar novos atrasos."
    },
    "dctfsPeriodoInconsistente": {
      "baseLegal": {
        "norma": "Descontinuado",
        "descricao": "Conferência descontinuada: transmitir declaração de competência diferente do mês anterior não é, por si, irregularidade. Atrasos aparecem em \"fora do prazo\"."
      },
      "recomendacao": "Conferência descontinuada — nenhuma ação.",
      "deprecated": true
    },
    "clientesSemMovimentacao": {
      "baseLegal": {
        "norma": "Informativo",
        "descricao": "Cliente sem movimentação recente. Verificar se há dispensa (IN RFB 2.237/2024 – sem movimento) ou se deve transmitir DCTFWeb."
      },
      "recomendacao": "Conferir se o cliente está dispensado (já transmitiu \"sem movimento\") ou se deve enviar DCTFWeb para a competência vigente.",
      "informativo": true
    },
    "dctfsEmAndamento": {
      "baseLegal": {
        "norma": "Informativo",
        "descricao": "DCTFs com situação \"Em andamento\" ainda não foram transmitidas; só aparecem se não houver declaração transmitida para o mesmo período."
      },
      "recomendacao": "Concluir a transmissão das declarações em andamento ou descartá-las no e-CAC.",
      "informativo": true
    },
    "clientesDispensadosDCTF": {
      "baseLegal": {
        "norma": "IN RFB 2.237/2024, art. 6º, § 2º, II",
        "descricao": "A declaração sem movimento é entregue apenas no primeiro mês sem fato gerador; nas competências seguintes o declarante fica dispensado até que volte a ter movimento."
      },
      "recomendacao": "Nenhuma ação necessária. Cliente dispensado na competência vigente pela IN RFB 2.237/2024 (sem movimento); a obrigação volta quando houver movimento.",
      "informativo": true
    },
    "competenciasAnterioresVencidas": {
      "baseLegal": {
        "norma": "IN RFB 2.237/2024 (alterada pelas IN RFB 2.248/2025, 2.267/2025, 2.319/2026 e 2.325/2026) e Lei 10.426/2002, art. 7º",
        "descricao": "Competência com prazo vencido sem DCTFWeb transmitida: omissão sujeita à multa do art. 7º da Lei 10.426/2002, salvo dispensa por \"sem movimento\"."
      },
      "recomendacao": "Transmitir a DCTFWeb em atraso o quanto antes (a multa do art. 7º da Lei 10.426/2002 corre por mês-calendário). Se o item estiver sem movimento no SCI, conferir antes se há \"sem movimento\" transmitido antes da janela da coleta."
    }
  },
  "totais": {
    "disponivel": true,
    "indisponivelMotivo": null,
    "omissas": 2,
    "entreguesComAtraso": 2,
    "clientesComPendencia": 4,
    "pendenciaAConferir": 33,
    "foraDoCadastro": 14,
    "aVencer": 52,
    "informativos": {
      "semMovimentacao": 10,
      "emAndamento": 2,
      "dispensados": 19
    }
  },
  "foraDoCadastro": [
    {
      "cnpj": "05.285.270/0001-00",
      "tipos": [
        "emAndamento"
      ],
      "ocorrencias": [
        {
          "tipo": "emAndamento",
          "periodo_apuracao": "2026-11",
          "mensagem": "DCTF \"Em andamento\" sem declaração transmitida no período."
        }
      ],
      "mensagem": "CNPJ fora do cadastro de clientes com 1 ocorrência(s): em andamento. Cadastrar o cliente ou confirmar que não é da carteira."
    },
    {
      "cnpj": "07.894.229/0001-66",
      "tipos": [
        "foraDoPrazo"
      ],
      "ocorrencias": [
        {
          "tipo": "foraDoPrazo",
          "periodo_apuracao": "2026-03",
          "mensagem": "DCTF enviada com 194 dias de atraso. Prazo: 30/04/2026, Enviada: 10/11/2026"
        },
        {
          "tipo": "foraDoPrazo",
          "periodo_apuracao": "2026-04",
          "mensagem": "DCTF enviada com 165 dias de atraso. Prazo: 29/05/2026, Enviada: 10/11/2026"
        },
        {
          "tipo": "foraDoPrazo",
          "periodo_apuracao": "2026-06",
          "mensagem": "DCTF enviada com 102 dias de atraso. Prazo: 31/07/2026, Enviada: 10/11/2026"
        },
        {
          "tipo": "foraDoPrazo",
          "periodo_apuracao": "2026-07",
          "mensagem": "DCTF enviada com 71 dias de atraso. Prazo: 31/08/2026, Enviada: 10/11/2026"
        }
      ],
      "mensagem": "CNPJ fora do cadastro de clientes com 4 ocorrência(s): fora do prazo. Cadastrar o cliente ou confirmar que não é da carteira."
    }
  ],
  "alertasCadastro": {
    "matrizesNaoCadastradas": [
      {
        "cnpj": "00.490.732/0001-07",
        "razao_social": "H.G. RAUPP COMERCIAL S.A",
        "filiaisAtivas": [
          {
            "cnpj": "00.490.732/0005-30",
            "razao_social": "H.G. RAUPP COMERCIAL S.A"
          }
        ],
        "totalDeclaracoes": 7,
        "ultimoPeriodo": "2026-10",
        "mensagem": "Matriz 00.490.732/0001-07 tem 7 declaração(ões) coletada(s) mas não está no cadastro; 1 filial(is) ativa(s) cadastrada(s). Cadastrar a matriz para que a DCTFWeb da empresa seja conferida."
      }
    ]
  },
  "erros": [],
  "dadosAtualizadosEm": {
    "declaracoes": "2026-11-30T14:02:42.000Z",
    "declaracoesSync": "2026-11-30T15:10:20.000Z",
    "hostDados": "2026-12-11T11:26:11.000Z"
  },
  "janelaDados": {
    "primeiraTransmissao": "2026-04-29T12:02:45.000Z",
    "ultimaTransmissao": "2026-11-30T14:02:42.000Z",
    "inicioCompetencias": "04/2026",
    "observacao": "dctf_declaracoes guarda só a janela da última coleta do e-CAC (não é histórico acumulado). Competências anteriores ao início da janela não são cobradas, e dispensas por \"sem movimento\" transmitido antes dela não são visíveis. O fim da janela é a transmissão mais recente coletada: o que foi transmitido depois dela ainda não aparece (itens com coletaAteOVencimento)."
  },
  "regras": {
    "simplesSoFolhaQuebraDispensa": true,
    "ignorarMesSoContabil": false
  }
} as unknown as ConferenceSummary;

export default summaryRecorte;
