/**
 * PÁGINA: Conferências
 *
 * Cards do topo = grupos disjuntos de `totais` (CNPJs distintos; ver backend
 * regras/totais.ts) + informativos. Clicar num card de grupo recorta as
 * seções para as linhas daquele grupo — pelo `grupo`/`grupoCliente` que o
 * backend manda em cada item (banner único, com "Mostrar tudo"); seções
 * sem linha do grupo ficam ocultas durante o recorte. Card informativo abre
 * a seção correspondente e rola até ela. Item sem `grupo` (backend antigo)
 * desliga o recorte: selo neutro e cards de grupo desabilitados.
 * Tela enxuta de propósito: explicações em tooltip/"Base legal"/detalhe da
 * linha; a planilha exportada leva todas as colunas.
 * As seções (ConferenceSection, config em secoesConferencia) podem ser
 * reordenadas arrastando; a ordem é salva no localStorage.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { DragEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowPathIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import { fetchConferenceSummary } from '../services/conferences-modules';
import type { ConferenceSummary, GrupoConferencia, GrupoDoItem } from '../services/conferences-modules';
import { algumSemGrupo, linhaNoGrupo, ROTULO_GRUPO, soDigitos } from '../utils/conferencias';
import { ConferenceSection } from '../components/conferences/ConferenceSection';
import type { RecorteSecao } from '../components/conferences/ConferenceSection';
import { CardsTotais } from '../components/conferences/CardsTotais';
import { AvisosErros, DadosAtualizados } from '../components/conferences/AvisosConferencia';
import {
  DEFAULT_SECTION_ORDER,
  mesclarOrdemSecoes,
  SECOES_CLASSIFICADAS,
  secaoCompetenciasAnteriores,
  secaoDispensados,
  secaoEmAndamento,
  secaoForaDoCadastro,
  secaoForaDoPrazo,
  secaoSemDCTFComMovimento,
  secaoSemDCTFVigente,
  secaoSemMovimentacao,
  vencimentoDaVigente,
} from '../components/conferences/secoesConferencia';
import type { ContextoSecoes, SectionKey } from '../components/conferences/secoesConferencia';

const STORAGE_KEY_SECTION_ORDER = 'conferencias-section-order';

function loadSectionOrder(): SectionKey[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SECTION_ORDER);
    return mesclarOrdemSecoes(raw ? (JSON.parse(raw) as string[]) : null);
  } catch {
    return [...DEFAULT_SECTION_ORDER];
  }
}

function saveSectionOrder(order: SectionKey[]) {
  try {
    localStorage.setItem(STORAGE_KEY_SECTION_ORDER, JSON.stringify(order));
  } catch {
    // ignore
  }
}

const TODAS_RECOLHIDAS = Object.fromEntries(DEFAULT_SECTION_ORDER.map((k) => [k, false])) as Record<SectionKey, boolean>;

/** Configs das seções (montadas uma vez por summary; ver useMemo na página). */
function montarConfigs(ctx: ContextoSecoes) {
  return {
    clientesSemDCTFVigente: secaoSemDCTFVigente(ctx),
    clientesSemDCTFComMovimento: secaoSemDCTFComMovimento(ctx),
    competenciasAnterioresVencidas: secaoCompetenciasAnteriores(ctx),
    dctfsForaDoPrazo: secaoForaDoPrazo(ctx),
    foraDoCadastro: secaoForaDoCadastro(),
    clientesDispensadosDCTF: secaoDispensados(ctx),
    clientesSemMovimentacao: secaoSemMovimentacao(ctx),
    clientesEmAndamento: secaoEmAndamento(ctx),
  };
}
type ConfigsSecoes = ReturnType<typeof montarConfigs>;

/** Renderiza a seção `key` (cada uma com o seu tipo de item). */
function renderSecao(
  key: SectionKey,
  s: ConferenceSummary,
  cfg: ConfigsSecoes,
  props: { expanded: boolean; onToggle: () => void; recorte: RecorteSecao | null },
) {
  const m = s.modulos;
  switch (key) {
    case 'clientesSemDCTFVigente':
      return <ConferenceSection config={cfg.clientesSemDCTFVigente} itens={m.clientesSemDCTFVigente ?? []} {...props} />;
    case 'clientesSemDCTFComMovimento':
      return <ConferenceSection config={cfg.clientesSemDCTFComMovimento} itens={m.clientesSemDCTFComMovimento ?? []} {...props} />;
    case 'competenciasAnterioresVencidas':
      return (
        <ConferenceSection config={cfg.competenciasAnterioresVencidas} itens={m.competenciasAnterioresVencidas ?? []} {...props} />
      );
    case 'dctfsForaDoPrazo':
      return <ConferenceSection config={cfg.dctfsForaDoPrazo} itens={m.dctfsForaDoPrazo ?? []} {...props} />;
    case 'foraDoCadastro':
      return <ConferenceSection config={cfg.foraDoCadastro} itens={s.foraDoCadastro ?? []} {...props} />;
    case 'clientesDispensadosDCTF':
      return <ConferenceSection config={cfg.clientesDispensadosDCTF} itens={m.clientesDispensadosDCTF ?? []} {...props} />;
    case 'clientesSemMovimentacao':
      return <ConferenceSection config={cfg.clientesSemMovimentacao} itens={m.clientesSemMovimentacao ?? []} {...props} />;
    case 'clientesEmAndamento':
      return <ConferenceSection config={cfg.clientesEmAndamento} itens={m.dctfsEmAndamento ?? []} {...props} />;
  }
}

type LinhaClassificada = Partial<GrupoDoItem> & { cnpj: string };

/** Linhas (com o grupo do backend) das seções classificadas; as demais não entram no recorte por grupo. */
function itensDaSecao(key: SectionKey, s: ConferenceSummary): ReadonlyArray<LinhaClassificada> {
  switch (key) {
    case 'clientesSemDCTFVigente':
      return s.modulos.clientesSemDCTFVigente ?? [];
    case 'clientesSemDCTFComMovimento':
      return s.modulos.clientesSemDCTFComMovimento ?? [];
    case 'competenciasAnterioresVencidas':
      return s.modulos.competenciasAnterioresVencidas ?? [];
    case 'dctfsForaDoPrazo':
      return s.modulos.dctfsForaDoPrazo ?? [];
    case 'foraDoCadastro':
      // lista própria do grupo "fora do cadastro"
      return (s.foraDoCadastro ?? []).map((i) => ({ cnpj: i.cnpj, grupo: 'foraDoCadastro', grupoCliente: 'foraDoCadastro' }));
    default:
      return [];
  }
}

/** Id do elemento da seção (para rolar até ela). */
const idSecao = (k: SectionKey) => `secao-${k}`;

export default function Conferencias() {
  const navigate = useNavigate();
  const [summary, setSummary] = useState<ConferenceSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [sectionOrder, setSectionOrder] = useState<SectionKey[]>(() => loadSectionOrder());
  const [draggingKey, setDraggingKey] = useState<SectionKey | null>(null);
  const [expandedSections, setExpandedSections] = useState<Record<SectionKey, boolean>>(TODAS_RECOLHIDAS);
  const [grupoAtivo, setGrupoAtivo] = useState<GrupoConferencia | null>(null);

  const toggleSection = (section: SectionKey) => setExpandedSections((prev) => ({ ...prev, [section]: !prev[section] }));

  const handleSectionDragStart = useCallback((e: DragEvent, key: SectionKey) => {
    const target = e.target as HTMLElement;
    if (target.closest('button, input, a, select, textarea, [contenteditable="true"]')) {
      e.preventDefault();
      return;
    }
    e.dataTransfer.setData('text/plain', key);
    e.dataTransfer.effectAllowed = 'move';
    setDraggingKey(key);
  }, []);

  const handleSectionDragOver = useCallback((e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
  }, []);

  const handleSectionDrop = useCallback(
    (e: DragEvent, dropKey: SectionKey) => {
      e.preventDefault();
      e.stopPropagation();
      setDraggingKey(null);
      const raw = e.dataTransfer.getData('text/plain') as SectionKey | '';
      if (!raw || raw === dropKey) return;
      const fromIndex = sectionOrder.indexOf(raw);
      const toIndex = sectionOrder.indexOf(dropKey);
      if (fromIndex === -1 || toIndex === -1) return;
      const next = [...sectionOrder];
      const [removed] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, removed);
      setSectionOrder(next);
      saveSectionOrder(next);
    },
    [sectionOrder],
  );

  const loadData = async (isRefresh = false) => {
    try {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      setSummary(await fetchConferenceSummary());
    } catch (err: any) {
      console.error('[Conferências] Erro ao carregar:', err);
      setError(err?.message || 'Erro ao carregar conferências. Tente novamente.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const configs = useMemo(() => (summary ? montarConfigs({ summary, navegar: navigate }) : null), [summary, navigate]);

  /** Backend antigo (item sem `grupo`): sem recorte por card. */
  const semGrupo = useMemo(
    () =>
      !!summary &&
      [...SECOES_CLASSIFICADAS].some((k) => k !== 'foraDoCadastro' && algumSemGrupo(itensDaSecao(k, summary))),
    [summary],
  );

  const totaisDisponiveis = !!summary?.totais?.disponivel;
  // Sem totais (ou sem grupo por item) não há recorte: os cards ficam desabilitados.
  const recortePossivel = totaisDisponiveis && !semGrupo;
  const grupoEfetivo = recortePossivel ? grupoAtivo : null;

  const recorte: RecorteSecao | null = useMemo(
    () => (grupoEfetivo ? { grupo: grupoEfetivo, rotulo: ROTULO_GRUPO[grupoEfetivo] } : null),
    [grupoEfetivo],
  );

  /** Linhas do recorte por seção e clientes distintos delas (= número do card). */
  const linhasDoRecorte = useMemo(() => {
    if (!summary || !grupoEfetivo) return null;
    const porSecao = new Map<SectionKey, number>();
    const clientes = new Set<string>();
    for (const k of SECOES_CLASSIFICADAS) {
      const linhas = itensDaSecao(k, summary).filter((i) => linhaNoGrupo(i, grupoEfetivo));
      porSecao.set(k, linhas.length);
      for (const i of linhas) clientes.add(soDigitos(i.cnpj));
    }
    return { porSecao, clientes: clientes.size };
  }, [summary, grupoEfetivo]);

  if (loading) {
    return (
      <div className="container mx-auto px-4 py-6 max-w-7xl min-h-screen">
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-8">
          <div className="animate-pulse space-y-4">
            <div className="h-8 bg-gray-200 rounded w-1/3"></div>
            <div className="h-4 bg-gray-200 rounded w-1/2"></div>
            <div className="space-y-3 mt-6">
              <div className="h-24 bg-gray-200 rounded"></div>
              <div className="h-24 bg-gray-200 rounded"></div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (error || !summary || !configs) {
    return (
      <div className="container mx-auto px-4 py-6 max-w-7xl min-h-screen">
        <div className="bg-white rounded-xl shadow-sm border border-red-200 p-8">
          <div className="flex items-center gap-3 text-red-600 mb-4">
            <ExclamationTriangleIcon className="h-6 w-6" />
            <h1 className="text-2xl font-bold">Erro ao Carregar Conferências</h1>
          </div>
          <p className="text-gray-600 mb-4">{error ?? 'Resposta vazia do servidor.'}</p>
          <button
            onClick={() => loadData(true)}
            className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
          >
            <ArrowPathIcon className="h-5 w-5" />
            Tentar Novamente
          </button>
        </div>
      </div>
    );
  }

  const matrizesNaoCadastradas = summary.alertasCadastro?.matrizesNaoCadastradas;

  /** Card de grupo: liga/desliga o recorte e abre as seções que têm linha do grupo. */
  const escolherGrupo = (g: GrupoConferencia) => {
    if (!recortePossivel) return;
    const novo = grupoAtivo === g ? null : g;
    setGrupoAtivo(novo);
    if (!novo) return;
    setExpandedSections((prev) => {
      const next = { ...prev };
      for (const k of SECOES_CLASSIFICADAS) {
        if (itensDaSecao(k, summary).some((i) => linhaNoGrupo(i, novo))) next[k] = true;
      }
      return next;
    });
  };

  /** Card informativo: sempre ABRE a seção (não alterna) e rola até ela. */
  const abrirSecao = (k: SectionKey) => {
    setGrupoAtivo(null);
    setExpandedSections((prev) => ({ ...prev, [k]: true }));
    // depois do render (a seção pode ter acabado de voltar, se havia recorte)
    setTimeout(() => document.getElementById(idSecao(k))?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }), 0);
  };

  /** Durante o recorte só aparecem as seções classificadas com linha do grupo. */
  const secoesVisiveis = linhasDoRecorte
    ? sectionOrder.filter((k) => (linhasDoRecorte.porSecao.get(k) ?? 0) > 0)
    : sectionOrder;

  return (
    <div className="container mx-auto px-4 py-6 max-w-7xl min-h-screen">
      <div className="bg-white rounded-lg border border-gray-200 p-5 mb-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold text-gray-900">Conferências</h1>
            <DadosAtualizados
              competencia={summary.competenciaVigente.competencia}
              dadosAtualizadosEm={summary.dadosAtualizadosEm}
              erros={summary.erros}
              agora={new Date()}
            />
          </div>
          <button
            onClick={() => loadData(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-md border border-gray-200 px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <ArrowPathIcon className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Atualizando...' : 'Atualizar'}
          </button>
        </div>

        <AvisosErros erros={summary.erros} />

        {/* Alerta de cadastro (informativo, recolhido): matriz com DCTF coletada fora do cadastro, com filial ativa */}
        {matrizesNaoCadastradas === null && (
          <p className="mt-2 text-xs text-gray-400">Alerta de matrizes não cadastradas indisponível.</p>
        )}
        {matrizesNaoCadastradas && matrizesNaoCadastradas.length > 0 && (
          <details className="mt-2 text-xs text-gray-500">
            <summary
              className="cursor-pointer hover:text-gray-700"
              title="Informativo (não soma pendência): a filial declara pela matriz; sem a matriz no cadastro, a DCTFWeb da empresa não é conferida."
            >
              {matrizesNaoCadastradas.length === 1
                ? '1 matriz não cadastrada com filial ativa'
                : `${matrizesNaoCadastradas.length} matrizes não cadastradas com filial ativa`}
            </summary>
            <p className="mt-1 pl-4 text-gray-400">
              A filial declara pela matriz: sem a matriz no cadastro, a DCTFWeb da empresa não é conferida.
            </p>
            <ul className="mt-1 space-y-0.5 pl-4 text-gray-600">
              {matrizesNaoCadastradas.map((m) => (
                <li key={m.cnpj}>
                  <span className="font-mono">{m.cnpj}</span>
                  {m.razao_social ? ` — ${m.razao_social}` : ''}
                  <span className="text-gray-400">
                    {' '}
                    · filial(is): {m.filiaisAtivas.map((f) => f.cnpj).join(', ')} · {m.totalDeclaracoes} declaração(ões)
                    {m.ultimoPeriodo ? `, última ${m.ultimoPeriodo}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}

        <CardsTotais
          totais={summary.totais}
          vencimentoVigente={vencimentoDaVigente(summary)}
          grupoAtivo={grupoEfetivo}
          onGrupo={escolherGrupo}
          onInformativo={abrirSecao}
          semRecorte={semGrupo ? 'O servidor não informou o grupo de cada item: atualize o backend para filtrar por card.' : null}
        />
      </div>

      <div className="space-y-3">
        {recorte && linhasDoRecorte && (
          <div
            role="status"
            title="Seções sem linha deste grupo ficam ocultas."
            className="flex flex-wrap items-center gap-2 rounded-md bg-blue-50 px-3 py-1.5 text-xs text-blue-900"
          >
            Filtrando pelo grupo {recorte.rotulo}: {linhasDoRecorte.clientes} cliente
            {linhasDoRecorte.clientes === 1 ? '' : 's'}
            <button type="button" onClick={() => setGrupoAtivo(null)} className="underline hover:text-blue-700">
              Mostrar tudo
            </button>
          </div>
        )}
        {secoesVisiveis.map((sectionKey) => (
          <div
            key={sectionKey}
            id={idSecao(sectionKey)}
            onDragOver={handleSectionDragOver}
            onDrop={(e) => handleSectionDrop(e, sectionKey)}
            className={
              draggingKey === sectionKey
                ? 'rounded-lg ring-2 ring-blue-300 opacity-80 transition-all duration-200'
                : 'transition-all duration-200'
            }
          >
            <div
              draggable={!recorte}
              onDragStart={(e) => handleSectionDragStart(e, sectionKey)}
              onDragEnd={() => setDraggingKey(null)}
              className={recorte ? 'outline-none' : 'cursor-grab active:cursor-grabbing outline-none'}
              title={recorte ? undefined : 'Arraste para reordenar'}
            >
              {renderSecao(sectionKey, summary, configs, {
                expanded: expandedSections[sectionKey],
                onToggle: () => toggleSection(sectionKey),
                recorte: recorte && SECOES_CLASSIFICADAS.has(sectionKey) ? recorte : null,
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
