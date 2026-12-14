/**
 * COMPONENTE: seção genérica de conferência (config-driven).
 *
 * Cabeçalho enxuto (título, contagem, filtro, exportar + uma frase curta);
 * base legal/recomendação ficam atrás do botão "Base legal" (expansível) e
 * vão também na planilha. O título expande/recolhe a tabela. A tabela vem das colunas da config;
 * opcionalmente: ação por linha, detalhe expansível da linha e agrupamento
 * (ex.: por cliente / por competência).
 *
 * O total do cabeçalho é SEMPRE o tamanho da lista recebida — não há filtro
 * oculto. Os únicos filtros são visíveis: a busca por CNPJ/razão e o recorte
 * por grupo vindo dos cards do topo (banner único na página, com "Mostrar
 * tudo"; aqui a contagem vira "N de M"). O recorte usa o `grupo`/
 * `grupoCliente` que o backend manda em cada item.
 *
 * Acessibilidade: só o TÍTULO (h2 > button com aria-expanded) expande/recolhe;
 * filtro e Exportar ficam fora do botão.
 */

import { Fragment, useEffect, useId, useMemo, useState } from 'react';
import type { ComponentType, ReactNode, SVGProps } from 'react';
import {
  ArrowDownTrayIcon,
  ArrowTopRightOnSquareIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  InformationCircleIcon,
  ScaleIcon,
} from '@heroicons/react/24/outline';
import { Pagination } from '../Pagination';
import { exportToExcel } from '../../utils/exportExcel';
import { dataArquivoSP, filtrarPorCnpjOuRazao, linhaNoGrupo, soDigitos } from '../../utils/conferencias';
import type { GrupoConferencia, GrupoDoItem, ModuloMeta } from '../../services/conferences-modules';
import { FiltroConferencias } from './FiltroConferencias';
import { MetaModulo } from './ui';

export interface ColunaConferencia<T> {
  id: string;
  header: string;
  /** Célula na tela; sem ele a coluna é só da planilha. */
  render?: (item: T) => ReactNode;
  /** Valor da coluna na planilha; sem ele a coluna não vai para o Excel. */
  exportValue?: (item: T) => string | number;
  className?: string;
}

export interface AgrupamentoConferencia<T> {
  id: string;
  label: string;
  chave: (item: T) => string;
  titulo: (chave: string, itens: T[]) => ReactNode;
  /** Ordem dos grupos (padrão: alfabética da chave). */
  ordenar?: (a: string, b: string) => number;
}

export interface ConferenceSectionConfig<T> {
  titulo: string;
  icone: ComponentType<SVGProps<SVGSVGElement>>;
  corIcone: string;
  descricao: ReactNode;
  meta?: ModuloMeta;
  /** Rótulo do item no total/paginação: [singular, plural]. */
  rotuloItem: [string, string];
  colunas: ColunaConferencia<T>[];
  idDoItem: (item: T, indice: number) => string;
  exportacao: { arquivo: string; planilha: string; titulo: string; metadata?: Record<string, string> };
  /** Ação por linha (coluna "Ações"). */
  acao?: { label: string; title?: string; onClick: (item: T) => void };
  /** Detalhe expansível da linha. */
  detalhe?: (item: T) => ReactNode;
  agrupamentos?: AgrupamentoConferencia<T>[];
  /** id do agrupamento inicial ('' = sem agrupamento). */
  agrupamentoPadrao?: string;
  /** Texto quando a lista está vazia (sem filtro). */
  vazio: string;
  /** Nota extra exibida acima da tabela. */
  aviso?: ReactNode;
  /** Grupo da linha e do cliente (do backend). Sem ele a seção não entra no recorte por grupo. */
  grupoDaLinha?: (item: T) => GrupoDoItem;
}

/** Recorte por grupo vindo dos cards do topo (o banner com "Mostrar tudo" fica na página). */
export interface RecorteSecao {
  grupo: GrupoConferencia;
  rotulo: string;
}

interface Props<T> {
  config: ConferenceSectionConfig<T>;
  itens: readonly T[];
  expanded: boolean;
  onToggle: () => void;
  recorte?: RecorteSecao | null;
  itensPorPagina?: number;
}

type ItemBase = { cnpj: string; razao_social?: string | null };

function plural(n: number, [s, p]: [string, string]) {
  return `${n} ${n === 1 ? s : p}`;
}

export function ConferenceSection<T extends ItemBase>({
  config,
  itens,
  expanded,
  onToggle,
  recorte = null,
  itensPorPagina = 10,
}: Props<T>) {
  const [filtro, setFiltro] = useState('');
  const [pagina, setPagina] = useState(1);
  const [exportando, setExportando] = useState(false);
  const [abertos, setAbertos] = useState<Set<string>>(() => new Set());
  const [agrupamentoId, setAgrupamentoId] = useState(config.agrupamentoPadrao ?? '');
  const [metaAberta, setMetaAberta] = useState(false);
  const agrupamento = config.agrupamentos?.find((a) => a.id === agrupamentoId) ?? null;

  const grupoRecorte = recorte?.grupo ?? null;
  const { grupoDaLinha } = config;
  const doRecorte = useMemo(
    () =>
      grupoRecorte
        ? itens.filter((i) => (grupoDaLinha ? linhaNoGrupo(grupoDaLinha(i), grupoRecorte) : false))
        : [...itens],
    [itens, grupoRecorte, grupoDaLinha],
  );
  const filtrados = useMemo(() => filtrarPorCnpjOuRazao(doRecorte, filtro), [doRecorte, filtro]);
  const clientesDistintos = useMemo(() => new Set(doRecorte.map((i) => soDigitos(i.cnpj))).size, [doRecorte]);

  useEffect(() => setPagina(1), [filtro, grupoRecorte, agrupamentoId]);

  /** Grupos (com agrupamento) ou um "grupo" por item (sem). */
  const blocos = useMemo(() => {
    if (!agrupamento) return filtrados.map((item, i) => ({ chave: config.idDoItem(item, i), itens: [item], cabecalho: false }));
    const mapa = new Map<string, T[]>();
    for (const item of filtrados) {
      const k = agrupamento.chave(item);
      const l = mapa.get(k);
      if (l) l.push(item);
      else mapa.set(k, [item]);
    }
    const chaves = [...mapa.keys()].sort(agrupamento.ordenar ?? ((a, b) => a.localeCompare(b)));
    return chaves.map((k) => ({ chave: k, itens: mapa.get(k)!, cabecalho: true }));
  }, [filtrados, agrupamento, config]);

  const totalPaginas = Math.max(1, Math.ceil(blocos.length / itensPorPagina));
  // A lista pode encolher (novo summary, por exemplo): a página fica no limite.
  const paginaAtual = Math.min(pagina, totalPaginas);
  const paginaBlocos = blocos.slice((paginaAtual - 1) * itensPorPagina, paginaAtual * itensPorPagina);
  const colunasTela = config.colunas.filter((c) => c.render);
  const colunasExport = config.colunas.filter((c) => c.exportValue);
  const nColunas = colunasTela.length + (config.acao ? 1 : 0) + (config.detalhe ? 1 : 0);
  const idCorpo = useId();

  const exportar = async () => {
    const lista = blocos.flatMap((b) => b.itens);
    if (lista.length === 0) {
      alert('Não há dados para exportar');
      return;
    }
    try {
      setExportando(true);
      const hoje = dataArquivoSP();
      await exportToExcel({
        filename: `${config.exportacao.arquivo}-${hoje}.xlsx`,
        sheetName: config.exportacao.planilha,
        headers: colunasExport.map((c) => c.header),
        data: lista.map((item) => colunasExport.map((c) => c.exportValue!(item))),
        title: config.exportacao.titulo,
        metadata: {
          'Data de Exportação': new Date().toLocaleString('pt-BR'),
          Total: String(lista.length),
          ...(filtro.trim() ? { Filtro: filtro.trim() } : {}),
          ...(recorte ? { Grupo: recorte.rotulo } : {}),
          ...(config.meta?.baseLegal
            ? { 'Base legal': `${config.meta.baseLegal.norma}. ${config.meta.baseLegal.descricao}` }
            : {}),
          ...(config.meta?.recomendacao ? { 'O que fazer': config.meta.recomendacao } : {}),
          ...config.exportacao.metadata,
        },
      });
    } catch (err: any) {
      console.error('Erro ao exportar:', err);
      alert('Erro ao exportar dados: ' + (err?.message || 'Erro desconhecido'));
    } finally {
      setExportando(false);
    }
  };

  const alternarDetalhe = (id: string) =>
    setAbertos((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const Icone = config.icone;
  const temMeta = !!(config.meta?.baseLegal || config.meta?.recomendacao);
  const rotuloQtd = (n: number) => (n === 1 ? config.rotuloItem[0] : config.rotuloItem[1]);
  const textoTotal = [
    recorte ? `${doRecorte.length} de ${itens.length} ${rotuloQtd(itens.length)}` : `${doRecorte.length} ${rotuloQtd(doRecorte.length)}`,
    clientesDistintos !== doRecorte.length ? plural(clientesDistintos, ['cliente', 'clientes']) : null,
    filtro.trim() ? `${filtrados.length} filtrado${filtrados.length !== 1 ? 's' : ''}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const tituloTotal = recorte ? `Só as linhas do grupo ${recorte.rotulo}` : undefined;
  let indice = (paginaAtual - 1) * itensPorPagina;

  return (
    <section className="bg-white rounded-lg border border-gray-200 overflow-hidden" aria-label={config.titulo}>
      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-[260px] flex-1 text-left">
          <h2 className="flex items-center gap-2 text-sm font-medium text-gray-800">
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={expanded ? idCorpo : undefined}
              onClick={onToggle}
              className="inline-flex items-center gap-2 rounded text-left hover:text-gray-950 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
            >
              {expanded ? (
                <ChevronDownIcon className="h-4 w-4 text-gray-400 flex-shrink-0" aria-hidden="true" />
              ) : (
                <ChevronRightIcon className="h-4 w-4 text-gray-400 flex-shrink-0" aria-hidden="true" />
              )}
              <Icone className={`h-4 w-4 ${config.corIcone}`} aria-hidden="true" />
              {config.titulo}
            </button>
            <span className="text-xs font-normal text-gray-500" data-testid="total-secao" title={tituloTotal}>
              {textoTotal}
            </span>
          </h2>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 pl-6 text-xs text-gray-500">
            <span>{config.descricao}</span>
            {temMeta && (
              <button
                type="button"
                onClick={() => setMetaAberta((v) => !v)}
                aria-expanded={metaAberta}
                className="inline-flex items-center gap-0.5 text-gray-400 hover:text-gray-700"
                title={config.meta?.baseLegal ? 'Base legal e o que fazer' : 'O que fazer'}
              >
                {config.meta?.baseLegal ? (
                  <ScaleIcon className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <InformationCircleIcon className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {config.meta?.baseLegal ? 'Base legal' : 'O que fazer'}
              </button>
            )}
          </div>
          {metaAberta && (
            <div className="pl-6">
              <MetaModulo meta={config.meta} />
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {itens.length > 0 && expanded && <FiltroConferencias value={filtro} onChange={setFiltro} />}
          {itens.length > 0 && (
            <button
              type="button"
              onClick={exportar}
              disabled={exportando}
              className="inline-flex items-center gap-1.5 rounded-md border border-gray-200 px-2.5 py-1.5 text-xs text-gray-600 hover:bg-gray-50 hover:text-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed"
              title="Exportar para Excel"
            >
              <ArrowDownTrayIcon className="h-4 w-4" aria-hidden="true" />
              {exportando ? 'Exportando...' : 'Exportar'}
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <div id={idCorpo}>
          {config.aviso}
          {config.agrupamentos && config.agrupamentos.length > 0 && filtrados.length > 0 && (
            <div className="flex items-center gap-2 px-4 py-1.5 border-t border-gray-100 text-xs text-gray-500">
              <label htmlFor={`agrupar-${config.exportacao.arquivo}`}>
                Agrupar:
              </label>
              <select
                id={`agrupar-${config.exportacao.arquivo}`}
                value={agrupamentoId}
                onChange={(e) => setAgrupamentoId(e.target.value)}
                className="rounded border border-gray-200 px-1.5 py-0.5 text-xs text-gray-600"
              >
                <option value="">sem agrupamento</option>
                {config.agrupamentos.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </div>
          )}
          {filtrados.length === 0 ? (
            <div className="px-4 py-6 text-center border-t border-gray-100">
              <InformationCircleIcon className="h-6 w-6 text-gray-300 mx-auto mb-1" />
              <p className="text-sm text-gray-600">
                {filtro.trim() ? 'Nenhum resultado para o filtro informado.' : config.vazio}
              </p>
              {filtro.trim() && <p className="text-xs text-gray-500 mt-2">Tente outro CNPJ ou Razão Social.</p>}
            </div>
          ) : (
            <>
              <div className="overflow-x-auto border-t border-gray-100">
                <table className="min-w-full divide-y divide-gray-100 text-xs">
                  <thead>
                    <tr>
                      {config.detalhe && <th className="w-8 px-2 py-2" aria-label="Detalhes" />}
                      {colunasTela.map((c) => (
                        <th key={c.id} className="px-3 py-2 text-left font-normal text-gray-400">
                          {c.header}
                        </th>
                      ))}
                      {config.acao && <th className="px-3 py-2 text-left font-normal text-gray-400">Ações</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {paginaBlocos.map((bloco) => (
                      <Fragment key={bloco.chave}>
                        {bloco.cabecalho && agrupamento && (
                          <tr className="bg-gray-50">
                            <td colSpan={nColunas} className="px-3 py-1.5 text-xs font-medium text-gray-700">
                              {agrupamento.titulo(bloco.chave, bloco.itens)}
                            </td>
                          </tr>
                        )}
                        {bloco.itens.map((item) => {
                          const id = config.idDoItem(item, indice++);
                          const aberto = abertos.has(id);
                          return (
                            <Fragment key={id}>
                              <tr className="hover:bg-gray-50/70 align-top">
                                {config.detalhe && (
                                  <td className="px-2 py-2">
                                    <button
                                      type="button"
                                      onClick={() => alternarDetalhe(id)}
                                      aria-expanded={aberto}
                                      aria-label={aberto ? 'Recolher detalhes' : 'Ver detalhes'}
                                      className="p-0.5 text-gray-400 hover:text-gray-700"
                                    >
                                      {aberto ? <ChevronDownIcon className="h-4 w-4" /> : <ChevronRightIcon className="h-4 w-4" />}
                                    </button>
                                  </td>
                                )}
                                {colunasTela.map((c) => (
                                  <td key={c.id} className={`px-3 py-2 text-gray-700 ${c.className ?? ''}`}>
                                    {c.render!(item)}
                                  </td>
                                ))}
                                {config.acao && (
                                  <td className="px-3 py-2">
                                    <button
                                      type="button"
                                      onClick={() => config.acao!.onClick(item)}
                                      title={config.acao.title}
                                      className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-800"
                                    >
                                      <ArrowTopRightOnSquareIcon className="h-3.5 w-3.5" />
                                      {config.acao.label}
                                    </button>
                                  </td>
                                )}
                              </tr>
                              {config.detalhe && aberto && (
                                <tr className="bg-gray-50/60">
                                  <td colSpan={nColunas} className="px-10 py-2">
                                    {config.detalhe(item)}
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        })}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
              {totalPaginas > 1 && (
                <div className="px-4 py-2 border-t border-gray-100">
                  <Pagination
                    currentPage={paginaAtual}
                    totalPages={totalPaginas}
                    totalItems={blocos.length}
                    itemsPerPage={itensPorPagina}
                    onPageChange={setPagina}
                    itemLabel={agrupamento ? 'grupo' : config.rotuloItem[0]}
                    variant="amber"
                  />
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
