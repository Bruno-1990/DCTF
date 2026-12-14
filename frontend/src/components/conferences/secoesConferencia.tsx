/**
 * Configuração das seções da página /conferencias sobre o ConferenceSection
 * genérico: colunas (tela + Excel), descrição, base legal, ação por linha,
 * detalhe e agrupamento de cada uma.
 */

import {
  ArrowPathIcon,
  BuildingOfficeIcon,
  CalendarDaysIcon,
  CheckCircleIcon,
  ClockIcon,
  ExclamationTriangleIcon,
  UserMinusIcon,
  XCircleIcon,
} from '@heroicons/react/24/outline';
import type { ReactNode } from 'react';
import type {
  ClienteDispensadoDCTF,
  ClienteSemDCTFComMovimento,
  ClienteSemDCTFVigente,
  ClienteSemMovimentacao,
  CnpjForaDoCadastro,
  CompetenciaAnteriorVencida,
  ConferenceSummary,
  DCTFEmAndamento,
  DCTFForaDoPrazo,
  GrupoDoItem,
  MarcadoresConferencia,
  TipoOcorrenciaForaDoCadastro,
} from '../../services/conferences-modules';
import {
  chipsMotivo,
  dias,
  formatCNPJ,
  formatData,
  formatMes,
  motivoLegivel,
  ROTULO_GRUPO,
  seloDoItem,
  soDigitos,
} from '../../utils/conferencias';
import type { OrigemItem } from '../../utils/conferencias';
import type { ColunaConferencia, ConferenceSectionConfig } from './ConferenceSection';
import {
  Badge,
  Campo,
  ChipsMotivo,
  CnpjCopiavel,
  RegimeCurto,
  rotuloSeveridade,
  rotuloTipoMovimento,
  SeloGrupo,
  SeveridadePonto,
} from './ui';

/** Chaves das seções. São as chaves da ordem salva no localStorage: não renomear. */
export const DEFAULT_SECTION_ORDER = [
  'clientesSemDCTFVigente',
  'clientesSemDCTFComMovimento',
  'competenciasAnterioresVencidas',
  'dctfsForaDoPrazo',
  'foraDoCadastro',
  'clientesDispensadosDCTF',
  'clientesSemMovimentacao',
  'clientesEmAndamento',
] as const;

export type SectionKey = (typeof DEFAULT_SECTION_ORDER)[number];

/** Seções que entram na partição dos totais (recebem o recorte dos cards de grupo). */
export const SECOES_CLASSIFICADAS: ReadonlySet<SectionKey> = new Set<SectionKey>([
  'clientesSemDCTFVigente',
  'clientesSemDCTFComMovimento',
  'competenciasAnterioresVencidas',
  'dctfsForaDoPrazo',
  'foraDoCadastro',
]);

/**
 * Ordem salva + seções novas. Chaves desconhecidas (ex.: a aposentada
 * `dctfsPeriodoInconsistente`) saem; as que faltam entram na posição da
 * ordem padrão (depois da seção que as precede nela).
 */
export function mesclarOrdemSecoes(salva: readonly string[] | null | undefined): SectionKey[] {
  const validas = new Set<string>(DEFAULT_SECTION_ORDER);
  const ordem = (salva ?? []).filter((k, i, a) => validas.has(k) && a.indexOf(k) === i) as SectionKey[];
  if (ordem.length === 0) return [...DEFAULT_SECTION_ORDER];
  DEFAULT_SECTION_ORDER.forEach((k, i) => {
    if (ordem.includes(k)) return;
    const anteriores = DEFAULT_SECTION_ORDER.slice(0, i).filter((a) => ordem.includes(a));
    const ref = anteriores[anteriores.length - 1];
    ordem.splice(ref ? ordem.indexOf(ref) + 1 : 0, 0, k);
  });
  return ordem;
}

export interface ContextoSecoes {
  summary: ConferenceSummary;
  navegar: (url: string) => void;
}

/** Vencimento da competência vigente (é o mesmo em todos os itens dela). */
export function vencimentoDaVigente(summary: ConferenceSummary): string | null {
  return (
    summary.modulos.clientesSemDCTFVigente?.[0]?.vencimento ??
    summary.modulos.clientesSemDCTFComMovimento?.[0]?.prazoVencimento ??
    null
  );
}

// ---------------------------------------------------------------- colunas comuns

function colEmpresa<T extends { razao_social?: string | null }>(): ColunaConferencia<T> {
  return {
    id: 'empresa',
    header: 'Empresa',
    render: (i) => <span className="text-gray-900">{i.razao_social || '—'}</span>,
    exportValue: (i) => i.razao_social || '—',
  };
}

function colCnpj<T extends { cnpj: string }>(): ColunaConferencia<T> {
  return {
    id: 'cnpj',
    header: 'CNPJ',
    render: (i) => <CnpjCopiavel cnpj={i.cnpj} />,
    exportValue: (i) => formatCNPJ(i.cnpj),
  };
}

function colRegime<T extends { regime_tributario?: string | null }>(): ColunaConferencia<T> {
  const v = (i: T) => (i.regime_tributario ? String(i.regime_tributario).toUpperCase() : '—');
  return { id: 'regime', header: 'Regime', render: (i) => <RegimeCurto regime={i.regime_tributario} />, exportValue: v };
}

/** Selo do grupo da linha (`item.grupo`) + nota quando o cliente conta noutro grupo (`item.grupoCliente`). */
function colSituacao<T extends Partial<GrupoDoItem> & Parameters<typeof seloDoItem>[0]>(origem: OrigemItem): ColunaConferencia<T> {
  return {
    id: 'situacao',
    header: 'Situação',
    render: (i) => <SeloGrupo selo={seloDoItem(i, origem)} grupoDoCliente={i.grupoCliente} />,
    exportValue: (i) => seloDoItem(i, origem).rotulo,
  };
}

/** Só na planilha: grupo do item e grupo em que o cliente é contado nos cards. */
function colsGrupoExport<T extends Partial<GrupoDoItem>>(): ColunaConferencia<T>[] {
  return [
    { id: 'grupo', header: 'Grupo', exportValue: (i) => (i.grupo ? ROTULO_GRUPO[i.grupo] ?? i.grupo : 'indisponível') },
    {
      id: 'grupoCliente',
      header: 'Grupo do cliente',
      exportValue: (i) => (i.grupoCliente ? ROTULO_GRUPO[i.grupoCliente] ?? i.grupoCliente : 'indisponível'),
    },
  ];
}

/** Grupo da linha para o recorte dos cards (vem do backend). */
const grupoDaLinha = (i: GrupoDoItem): GrupoDoItem => ({ grupo: i.grupo, grupoCliente: i.grupoCliente });

/** "N dias" / "N dias vencido" (dias até o vencimento; negativo = vencido). */
function diasAteVencimentoTexto(n: number | null | undefined): string {
  if (typeof n !== 'number') return '—';
  return n < 0 ? `${dias(Math.abs(n))} vencido` : dias(n);
}

/** Só na planilha (na tela vai para o detalhe da linha). */
function colSeveridade<T extends { severidade: 'high' | 'medium' | 'low' }>(): ColunaConferencia<T> {
  return { id: 'severidade', header: 'Severidade', exportValue: (i) => rotuloSeveridade(i.severidade) };
}

/** Só na planilha (na tela vai para o detalhe da linha). */
function colMensagem<T extends { mensagem?: string | null }>(): ColunaConferencia<T> {
  return { id: 'mensagem', header: 'Mensagem', exportValue: (i) => i.mensagem || '—' };
}

/** Na tela: chips curtos (texto completo no tooltip e no detalhe). */
function renderMotivo<T extends MarcadoresConferencia>(i: T): ReactNode {
  return <ChipsMotivo chips={chipsMotivo(i)} completo={motivoLegivel(i)} />;
}

/** Motivo: chips na tela, texto completo na planilha. */
function colMotivo<T extends MarcadoresConferencia>(): ColunaConferencia<T> {
  return {
    id: 'motivo',
    header: 'Motivo / evidências',
    render: renderMotivo,
    exportValue: (i) => motivoLegivel(i) || '—',
  };
}

function lancamentos<T extends { cnpj: string }>(ctx: ContextoSecoes): ConferenceSectionConfig<T>['acao'] {
  return {
    label: 'Lançamentos',
    title: 'Abrir os lançamentos do cliente',
    onClick: (i) => ctx.navegar(`/clientes?tab=lancamentos&cnpj=${soDigitos(i.cnpj)}`),
  };
}

/** Detalhe da linha: mensagem + marcadores de análise em texto legível. */
function DetalheMarcadores({
  mensagem,
  item,
  extra,
}: {
  mensagem?: ReactNode;
  item: MarcadoresConferencia & Partial<GrupoDoItem>;
  extra?: ReactNode;
}) {
  const mov = item.movimentos;
  return (
    <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {mensagem && (
        <div className="sm:col-span-2 lg:col-span-3">
          <Campo rotulo="Situação">{mensagem}</Campo>
        </div>
      )}
      {extra}
      {item.grupoCliente && item.grupo && item.grupoCliente !== item.grupo && (
        <Campo rotulo="Cliente contado em">{ROTULO_GRUPO[item.grupoCliente]}</Campo>
      )}
      {item.requerAnalise && item.motivoAnalise && <Campo rotulo="Conferir antes de cobrar">{item.motivoAnalise}</Campo>}
      <Campo rotulo="Evidências de obrigação">
        {item.evidencias && item.evidencias.length > 0 ? item.evidencias.join('; ') : 'nenhuma'}
      </Campo>
      {mov !== undefined && (
        <Campo rotulo="Movimento no SCI no mês">
          {mov
            ? [mov.folha && 'folha', mov.fiscal && 'fiscal', mov.contabil && 'contábil'].filter(Boolean).join(', ') || 'nenhum'
            : 'sem movimento registrado'}
        </Campo>
      )}
      {item.debitoRecenteNaDCTF && (
        <Campo rotulo="Débito declarado recente">{item.competenciaDebitoRecente ?? 'sim'}</Campo>
      )}
      {item.semDeclaracaoNaJanela && <Campo rotulo="Coleta do e-CAC">nenhuma declaração do CNPJ na janela coletada</Campo>}
      {item.coletaAteOVencimento && (
        <Campo rotulo="Coleta do e-CAC">terminou até o vencimento: pode ter sido transmitida depois</Campo>
      )}
      {item.movimentoRecorrenteSemDCTF && (
        <Campo rotulo="Recorrência">folha em 2+ meses dos últimos 12 e nenhuma DCTF na coleta (verificar procuração)</Campo>
      )}
    </dl>
  );
}

// ---------------------------------------------------------------- seções

export function secaoSemDCTFVigente(ctx: ContextoSecoes): ConferenceSectionConfig<ClienteSemDCTFVigente> {
  const comp = ctx.summary.competenciaVigente.competencia;
  const venc = vencimentoDaVigente(ctx.summary);
  return {
    titulo: 'Clientes sem DCTF na competência vigente',
    icone: BuildingOfficeIcon,
    corIcone: 'text-amber-600',
    descricao: (
      <>
        Sem DCTFWeb transmitida para {comp}
        {venc ? <>, vence {formatData(venc)}</> : null}.
      </>
    ),
    meta: ctx.summary.modulosMeta?.clientesSemDCTFVigente,
    rotuloItem: ['cliente', 'clientes'],
    idDoItem: (i) => i.id,
    colunas: [
      colEmpresa(),
      colCnpj(),
      colRegime(),
      { id: 'competencia', header: 'Competência', render: (i) => i.competencia_vigente, exportValue: (i) => i.competencia_vigente },
      { id: 'vencimento', header: 'Vencimento', render: (i) => formatData(i.vencimento), exportValue: (i) => formatData(i.vencimento) },
      { id: 'dias', header: 'Dias para vencer', exportValue: (i) => diasAteVencimentoTexto(i.diasAteVencimento) },
      colSituacao('vigente'),
      ...colsGrupoExport<ClienteSemDCTFVigente>(),
      colSeveridade(),
      colMotivo(),
      colMensagem(),
    ],
    grupoDaLinha,
    acao: lancamentos(ctx),
    detalhe: (i) => <DetalheMarcadores item={i} mensagem={i.mensagem} />,
    exportacao: {
      arquivo: `clientes-sem-dctf-${comp.replace('/', '-')}`,
      planilha: 'Clientes sem DCTF',
      titulo: `Clientes sem DCTF - Competência ${comp}`,
    },
    vazio: `Nenhum cliente sem DCTF na competência ${comp}.`,
  };
}

const tiposMovimentoTexto = (i: ClienteSemDCTFComMovimento) =>
  i.tipos_movimento.map(rotuloTipoMovimento).join(', ') || 'Sem movimento no SCI';

/** O indício é só o débito declarado (nenhum movimento do SCI no mês). */
function soDebito(c: ClienteSemDCTFComMovimento): boolean {
  return (!c.tipos_movimento || c.tipos_movimento.length === 0) && !!c.debitoRecenteNaDCTF;
}

export function secaoSemDCTFComMovimento(ctx: ContextoSecoes): ConferenceSectionConfig<ClienteSemDCTFComMovimento> {
  const comp = ctx.summary.competenciaVigente.competencia;
  return {
    titulo: 'Clientes sem DCTF com movimento no mês',
    icone: ExclamationTriangleIcon,
    corIcone: 'text-red-600',
    descricao: <>Movimento no SCI em {comp} e sem DCTFWeb no mesmo mês.</>,
    meta: ctx.summary.modulosMeta?.clientesSemDCTFComMovimento,
    rotuloItem: ['cliente', 'clientes'],
    idDoItem: (i) => `${soDigitos(i.cnpj)}-${i.competencia_obrigacao}`,
    colunas: [
      colEmpresa(),
      colCnpj(),
      colRegime(),
      { id: 'competencia', header: 'Competência', render: (i) => i.competencia_obrigacao, exportValue: (i) => i.competencia_obrigacao },
      { id: 'movimentoEm', header: 'Movimento em', exportValue: (i) => i.competencia_movimento },
      { id: 'tipos', header: 'Movimento no SCI', exportValue: tiposMovimentoTexto },
      { id: 'total', header: 'Lançamentos no mês', exportValue: (i) => (soDebito(i) ? '' : i.total_movimentacoes) },
      { id: 'vencimento', header: 'Vencimento', render: (i) => formatData(i.prazoVencimento), exportValue: (i) => formatData(i.prazoVencimento) },
      { id: 'dias', header: 'Dias até vencimento', exportValue: (i) => diasAteVencimentoTexto(i.diasAteVencimento) },
      colSituacao('vigente'),
      ...colsGrupoExport<ClienteSemDCTFComMovimento>(),
      {
        id: 'possivelObrigacao',
        header: 'Possível obrigação',
        exportValue: (i) => (i.grupo === 'aConferir' ? 'A conferir' : i.possivelObrigacaoEnvio ? 'Sim' : 'Não'),
      },
      // tela: chips; planilha: análise e evidências em colunas separadas
      { id: 'motivo', header: 'Motivo', render: renderMotivo },
      {
        id: 'motivoAnalise',
        header: 'Motivo da análise',
        exportValue: (i) => (i.requerAnalise && i.motivoAnalise ? i.motivoAnalise : '—'),
      },
      { id: 'evidencias', header: 'Evidências', exportValue: (i) => (i.evidencias ?? []).join('; ') || i.motivo || '—' },
      { id: 'motivoObrigacao', header: 'Motivo da obrigação', exportValue: (i) => i.motivoObrigacao || '—' },
    ],
    grupoDaLinha,
    acao: lancamentos(ctx),
    detalhe: (i) => (
      <DetalheMarcadores
        item={i}
        mensagem={i.motivoObrigacao}
        extra={
          <Campo rotulo="Movimento no SCI">
            {tiposMovimentoTexto(i)}
            {soDebito(i) ? ' (só débito declarado)' : ` · ${i.total_movimentacoes} lançamento(s)`}
          </Campo>
        }
      />
    ),
    exportacao: {
      arquivo: `clientes-sem-dctf-com-movimento-${comp.replace('/', '-')}`,
      planilha: 'Sem DCTF com movimento',
      titulo: `Clientes sem DCTF com movimento no mês - Competência ${comp}`,
    },
    vazio: `Nenhum cliente sem DCTF com movimento no SCI na competência ${comp}.`,
  };
}

/** 'MM/AAAA' → 'AAAA-MM' para ordenar. */
function chaveMes(mmAaaa: string): string {
  const m = /^(\d{2})\/(\d{4})$/.exec(mmAaaa);
  return m ? `${m[2]}-${m[1]}` : mmAaaa;
}

export function secaoCompetenciasAnteriores(ctx: ContextoSecoes): ConferenceSectionConfig<CompetenciaAnteriorVencida> {
  const inicio = ctx.summary.janelaDados?.inicioCompetencias;
  return {
    titulo: 'Competências anteriores vencidas',
    icone: CalendarDaysIcon,
    corIcone: 'text-red-700',
    descricao: (
      <span title={inicio ? `A coleta do e-CAC cobre desde ${inicio}.` : undefined}>
        Competências vencidas sem DCTFWeb{inicio ? <> desde {inicio}</> : null}.
      </span>
    ),
    meta: ctx.summary.modulosMeta?.competenciasAnterioresVencidas,
    rotuloItem: ['competência', 'competências'],
    idDoItem: (i) => i.id,
    colunas: [
      colEmpresa(),
      colCnpj(),
      colRegime(),
      { id: 'competencia', header: 'Competência', render: (i) => i.competencia, exportValue: (i) => i.competencia },
      { id: 'vencimento', header: 'Venceu em', render: (i) => formatData(i.vencimento), exportValue: (i) => formatData(i.vencimento) },
      {
        id: 'atraso',
        header: 'Atraso',
        render: (i) => <span className="text-red-600">{dias(i.diasAtraso)}</span>,
        exportValue: (i) => i.diasAtraso,
      },
      colSituacao('anterior'),
      ...colsGrupoExport<CompetenciaAnteriorVencida>(),
      colSeveridade(),
      colMotivo(),
      colMensagem(),
    ],
    grupoDaLinha,
    acao: lancamentos(ctx),
    detalhe: (i) => <DetalheMarcadores item={i} mensagem={i.mensagem} />,
    agrupamentos: [
      {
        id: 'cliente',
        label: 'por cliente',
        chave: (i) => soDigitos(i.cnpj),
        titulo: (_k, itens) => (
          <>
            {itens[0].razao_social || '—'} <span className="font-mono font-normal text-gray-500">{formatCNPJ(itens[0].cnpj)}</span>{' '}
            <span className="font-normal text-gray-500">
              · {itens.length} competência{itens.length === 1 ? '' : 's'}: {itens.map((i) => i.competencia).join(', ')}
            </span>
          </>
        ),
      },
      {
        id: 'competencia',
        label: 'por competência',
        chave: (i) => i.competencia,
        ordenar: (a, b) => chaveMes(b).localeCompare(chaveMes(a)),
        titulo: (k, itens) => (
          <>
            Competência {k} · {itens.length} cliente{itens.length === 1 ? '' : 's'}
          </>
        ),
      },
    ],
    agrupamentoPadrao: 'cliente',
    exportacao: {
      arquivo: 'competencias-anteriores-vencidas',
      planilha: 'Competências vencidas',
      titulo: 'Competências anteriores vencidas sem DCTF',
    },
    vazio: 'Nenhuma competência anterior vencida sem DCTF na janela da coleta.',
  };
}

export function secaoForaDoPrazo(ctx: ContextoSecoes): ConferenceSectionConfig<DCTFForaDoPrazo> {
  return {
    titulo: 'DCTFs entregues fora do prazo',
    icone: ClockIcon,
    corIcone: 'text-amber-600',
    descricao: 'Transmitidas depois do vencimento, nas últimas 12 competências.',
    meta: ctx.summary.modulosMeta?.dctfsForaDoPrazo,
    rotuloItem: ['DCTF', 'DCTFs'],
    idDoItem: (i) => i.id,
    colunas: [
      colEmpresa(),
      colCnpj(),
      { id: 'periodo', header: 'Período', render: (i) => formatMes(i.periodo_apuracao), exportValue: (i) => formatMes(i.periodo_apuracao) },
      { id: 'vencimento', header: 'Vencimento', render: (i) => formatData(i.data_vencimento), exportValue: (i) => formatData(i.data_vencimento) },
      { id: 'transmissao', header: 'Transmissão', render: (i) => formatData(i.data_transmissao), exportValue: (i) => formatData(i.data_transmissao) },
      {
        id: 'atraso',
        header: 'Atraso',
        render: (i) => <span className="text-red-600">{dias(i.dias_atraso)}</span>,
        exportValue: (i) => i.dias_atraso,
      },
      { id: 'tipo', header: 'Tipo', exportValue: (i) => i.tipo || '—' },
      { id: 'situacaoDctf', header: 'Situação da DCTF', exportValue: (i) => i.situacao || '—' },
      colSeveridade(),
      colSituacao('foraDoPrazo'),
      ...colsGrupoExport<DCTFForaDoPrazo>(),
      colMensagem(),
    ],
    grupoDaLinha,
    detalhe: (i) => (
      <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2 lg:col-span-4">
          <Campo rotulo="Situação">{i.mensagem || '—'}</Campo>
        </div>
        <Campo rotulo="Tipo">{i.tipo || '—'}</Campo>
        <Campo rotulo="Situação da DCTF">{i.situacao || '—'}</Campo>
        <Campo rotulo="Severidade">{rotuloSeveridade(i.severidade)}</Campo>
        {i.grupoCliente && i.grupo && i.grupoCliente !== i.grupo && (
          <Campo rotulo="Cliente contado em">{ROTULO_GRUPO[i.grupoCliente]}</Campo>
        )}
      </dl>
    ),
    exportacao: { arquivo: 'dctfs-fora-do-prazo', planilha: 'DCTFs Fora do Prazo', titulo: 'DCTFs entregues fora do prazo' },
    vazio: 'Nenhuma DCTF entregue fora do prazo.',
  };
}

const ROTULO_OCORRENCIA: Record<TipoOcorrenciaForaDoCadastro, string> = {
  foraDoPrazo: 'fora do prazo',
  emAndamento: 'em andamento',
  dispensado: 'dispensado (sem movimento)',
};

const grupoForaDoCadastro = (): GrupoDoItem => ({ grupo: 'foraDoCadastro', grupoCliente: 'foraDoCadastro' });

export function secaoForaDoCadastro(): ConferenceSectionConfig<CnpjForaDoCadastro> {
  return {
    titulo: 'Fora do cadastro',
    icone: UserMinusIcon,
    corIcone: 'text-purple-600',
    descricao: 'DCTFWeb coletada de CNPJs fora do cadastro de clientes ativos.',
    meta: {
      recomendacao: 'Cadastrar o cliente, ou confirmar que não é da carteira (ex-cliente com procuração ainda ativa).',
    },
    rotuloItem: ['CNPJ', 'CNPJs'],
    idDoItem: (i) => soDigitos(i.cnpj),
    colunas: [
      colCnpj(),
      {
        id: 'tipos',
        header: 'Ocorrências',
        render: (i) => (
          <div className="flex flex-wrap gap-1">
            {i.tipos.map((t) => (
              <Badge key={t} tom={t === 'foraDoPrazo' ? 'vermelho' : 'cinza'}>
                {ROTULO_OCORRENCIA[t] ?? t}
              </Badge>
            ))}
          </div>
        ),
        exportValue: (i) => i.tipos.map((t) => ROTULO_OCORRENCIA[t] ?? t).join(', '),
      },
      {
        id: 'periodos',
        header: 'Períodos',
        render: (i) => i.ocorrencias.map((o) => formatMes(o.periodo_apuracao)).join(', '),
        exportValue: (i) => i.ocorrencias.map((o) => formatMes(o.periodo_apuracao)).join(', '),
      },
      { id: 'situacao', header: 'Situação', exportValue: () => 'Fora do cadastro' },
      { id: 'mensagem', header: 'Mensagem', exportValue: (i) => i.mensagem },
    ],
    detalhe: (i) => (
      <ul className="list-disc space-y-0.5 pl-4 text-xs text-gray-600">
        {i.ocorrencias.map((o, k) => (
          <li key={k}>
            {formatMes(o.periodo_apuracao)} · {ROTULO_OCORRENCIA[o.tipo] ?? o.tipo}: {o.mensagem}
          </li>
        ))}
      </ul>
    ),
    // Lista própria do grupo "fora do cadastro" (esses CNPJs não estão nas listas principais).
    grupoDaLinha: grupoForaDoCadastro,
    exportacao: { arquivo: 'cnpjs-fora-do-cadastro', planilha: 'Fora do cadastro', titulo: 'CNPJs fora do cadastro de clientes' },
    vazio: 'Nenhum CNPJ fora do cadastro.',
  };
}

export function secaoSemMovimentacao(ctx: ContextoSecoes): ConferenceSectionConfig<ClienteSemMovimentacao> {
  const ultima = (i: ClienteSemMovimentacao) => (i.nunca_teve_movimentacao ? 'Nunca' : formatMes(i.ultima_movimentacao));
  return {
    titulo: 'Clientes sem movimentação há 12 meses ou mais',
    icone: XCircleIcon,
    corIcone: 'text-indigo-600',
    descricao: 'Sem movimento no SCI há 12 meses ou mais.',
    meta: ctx.summary.modulosMeta?.clientesSemMovimentacao,
    rotuloItem: ['cliente', 'clientes'],
    idDoItem: (i) => i.id,
    colunas: [
      colEmpresa(),
      colCnpj(),
      { id: 'ultima', header: 'Última movimentação', render: ultima, exportValue: ultima },
      {
        id: 'meses',
        header: 'Meses sem movimentação',
        render: (i) => (i.nunca_teve_movimentacao ? `Nunca (${i.meses_sem_movimentacao} meses)` : `${i.meses_sem_movimentacao} meses`),
        exportValue: (i) => i.meses_sem_movimentacao,
      },
      { id: 'ultimaDctf', header: 'Última DCTF', render: (i) => formatData(i.ultima_dctf), exportValue: (i) => formatData(i.ultima_dctf) },
      {
        id: 'severidade',
        header: 'Severidade',
        render: (i) => <SeveridadePonto severity={i.severidade} />,
        exportValue: (i) => rotuloSeveridade(i.severidade),
      },
      { id: 'mensagem', header: 'Mensagem', exportValue: (i) => i.mensagem },
    ],
    detalhe: (i) => <p className="text-xs text-gray-600">{i.mensagem}</p>,
    exportacao: {
      arquivo: 'clientes-sem-movimentacao',
      planilha: 'Clientes sem Movimentação',
      titulo: 'Clientes sem movimentação há 12 meses ou mais',
    },
    vazio: 'Nenhum cliente sem movimentação há 12 meses ou mais.',
  };
}

export function secaoEmAndamento(ctx: ContextoSecoes): ConferenceSectionConfig<DCTFEmAndamento> {
  return {
    titulo: 'Em andamento',
    icone: ArrowPathIcon,
    corIcone: 'text-blue-600',
    descricao: 'DCTFWeb “Em andamento” sem transmitida no mesmo período.',
    meta: ctx.summary.modulosMeta?.dctfsEmAndamento,
    rotuloItem: ['DCTF', 'DCTFs'],
    idDoItem: (i) => i.id,
    colunas: [
      colEmpresa(),
      colCnpj(),
      { id: 'periodo', header: 'Período', render: (i) => formatMes(i.periodo_apuracao), exportValue: (i) => formatMes(i.periodo_apuracao) },
      {
        id: 'situacao',
        header: 'Situação',
        render: (i) => i.situacao || '—',
        exportValue: (i) => i.situacao || '—',
      },
      { id: 'tipo', header: 'Tipo', render: (i) => i.tipo || '—', exportValue: (i) => i.tipo || '—' },
      {
        id: 'transmissao',
        header: 'Data transmissão',
        render: (i) => formatData(i.data_transmissao),
        exportValue: (i) => formatData(i.data_transmissao),
      },
    ],
    exportacao: { arquivo: 'em-andamento', planilha: 'Em Andamento', titulo: 'DCTFs em andamento' },
    vazio: 'Nenhuma DCTF em andamento.',
  };
}

export function secaoDispensados(ctx: ContextoSecoes): ConferenceSectionConfig<ClienteDispensadoDCTF> {
  const comp = ctx.summary.competenciaVigente.competencia;
  const status = (i: ClienteDispensadoDCTF) =>
    i.tem_movimentacao_atual ? 'Obrigação retornou (movimento detectado)' : 'Dispensado (obrigação volta com movimento)';
  return {
    titulo: 'Clientes sem obrigação de transmitir DCTF',
    icone: CheckCircleIcon,
    corIcone: 'text-green-600',
    descricao: <>Transmitiram “Original sem movimento” e seguem sem movimento em {comp}.</>,
    meta: ctx.summary.modulosMeta?.clientesDispensadosDCTF,
    rotuloItem: ['cliente', 'clientes'],
    idDoItem: (i) => i.id,
    colunas: [
      colEmpresa(),
      colCnpj(),
      {
        id: 'original',
        header: 'Original sem movimento',
        render: (i) => formatMes(i.periodo_original_sem_movimento),
        exportValue: (i) => formatMes(i.periodo_original_sem_movimento),
      },
      {
        id: 'transmissao',
        header: 'Transmitida em',
        render: (i) => formatData(i.data_transmissao_original),
        exportValue: (i) => formatData(i.data_transmissao_original),
      },
      { id: 'vigente', header: 'Competência vigente', exportValue: (i) => i.competencia_vigente },
      {
        id: 'status',
        header: 'Status da dispensa',
        render: (i) => (
          <Badge tom={i.tem_movimentacao_atual ? 'vermelho' : 'cinza'} title={status(i)}>
            {i.tem_movimentacao_atual ? 'Obrigação retornou' : 'Dispensado'}
          </Badge>
        ),
        exportValue: status,
      },
      // Só na planilha: a mensagem traz a base legal da dispensa.
      colMensagem(),
    ],
    detalhe: (i) => <p className="text-xs text-gray-600">{i.mensagem}</p>,
    exportacao: {
      arquivo: 'clientes-dispensados-dctf',
      planilha: 'Clientes Dispensados DCTF',
      titulo: 'Clientes dispensados de transmitir DCTF',
    },
    vazio: 'Nenhum cliente dispensado por "sem movimento" na competência vigente.',
  };
}
