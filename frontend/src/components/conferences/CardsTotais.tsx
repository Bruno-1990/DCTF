/**
 * Cards do topo de /conferencias: os grupos de `totais` (CNPJs distintos,
 * disjuntos — ver backend regras/totais.ts) e, numa linha compacta, os
 * informativos (não somam pendência). null = "indisponível", nunca zero.
 * Visual enxuto: título + número + no máximo uma legenda curta; a explicação
 * de cada card fica no tooltip.
 * Com os totais indisponíveis — ou com itens sem `grupo` (backend antigo,
 * `semRecorte`) — os cards de grupo ficam desabilitados (não há grupo
 * confiável para recortar).
 */

import type { ReactNode } from 'react';
import type { GrupoConferencia, TotaisConferencia } from '../../services/conferences-modules';
import { formatData } from '../../utils/conferencias';

export type InformativoKey = 'clientesSemMovimentacao' | 'clientesEmAndamento' | 'clientesDispensadosDCTF';

interface Props {
  totais?: TotaisConferencia | null;
  vencimentoVigente: string | null;
  grupoAtivo: GrupoConferencia | null;
  onGrupo: (g: GrupoConferencia) => void;
  onInformativo: (k: InformativoKey) => void;
  /** Motivo para desabilitar o recorte mesmo com totais (ex.: itens sem `grupo`). */
  semRecorte?: string | null;
}

interface CardGrupoProps {
  grupo: GrupoConferencia;
  titulo: string;
  valor: number | null | undefined;
  legenda?: ReactNode;
  dica: string;
  cor: { texto: string; anel: string };
  ativo: boolean;
  /** Motivo do bloqueio (null = clicável). */
  bloqueio: string | null;
  onClick: () => void;
}

function CardGrupo({ titulo, valor, legenda, dica, cor, ativo, bloqueio, onClick, grupo }: CardGrupoProps) {
  const desabilitado = !!bloqueio;
  return (
    <button
      type="button"
      onClick={desabilitado ? undefined : onClick}
      disabled={desabilitado}
      aria-disabled={desabilitado}
      title={bloqueio ?? dica}
      aria-pressed={desabilitado ? undefined : ativo}
      data-testid={`card-${grupo}`}
      className={`rounded-lg border bg-white px-4 py-3 text-left transition-colors ${
        desabilitado
          ? 'cursor-not-allowed border-gray-200 opacity-60'
          : `cursor-pointer ${ativo ? `border-transparent ring-2 ${cor.anel}` : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50'}`
      }`}
    >
      <p className="text-xs text-gray-500">{titulo}</p>
      {valor === null || valor === undefined ? (
        <p className="mt-1 text-sm text-gray-400">indisponível</p>
      ) : (
        <p className={`mt-0.5 text-3xl font-semibold leading-tight ${cor.texto}`}>{valor}</p>
      )}
      {legenda && <p className="mt-0.5 text-[11px] text-gray-400">{legenda}</p>}
    </button>
  );
}

export function CardsTotais({ totais, vencimentoVigente, grupoAtivo, onGrupo, onInformativo, semRecorte = null }: Props) {
  const disponivel = !!totais?.disponivel;
  const motivo = !totais
    ? 'O servidor não enviou os totais.'
    : !totais.disponivel
      ? totais.indisponivelMotivo || 'Totais não calculados.'
      : null;
  const bloqueio = !disponivel ? 'Totais indisponíveis: não dá para filtrar por grupo.' : semRecorte;
  const v = (n: number | null | undefined) => (disponivel ? n : null);
  const inf = totais?.informativos;
  const comum = (g: GrupoConferencia) => ({
    grupo: g,
    bloqueio,
    ativo: grupoAtivo === g,
    onClick: () => onGrupo(g),
  });

  return (
    <div className="mt-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <CardGrupo
          {...comum('firme')}
          titulo="Pendência firme"
          valor={v(totais?.clientesComPendencia)}
          legenda={
            disponivel && (
              <span title="Um cliente pode estar nos dois; o total conta cada cliente uma vez.">
                {totais!.omissas} omissa{totais!.omissas === 1 ? '' : 's'} · {totais!.entreguesComAtraso} com atraso
              </span>
            )
          }
          dica="Clientes com competência vencida sem DCTFWeb (omissa) ou com DCTFWeb entregue fora do prazo. Clique para filtrar as seções."
          cor={{ texto: 'text-red-600', anel: 'ring-red-300' }}
        />
        <CardGrupo
          {...comum('aConferir')}
          titulo="A conferir"
          valor={v(totais?.pendenciaAConferir)}
          legenda={disponivel && 'antes de cobrar'}
          dica="Clientes (fora da pendência firme) com item que requer análise ou cuja coleta do e-CAC terminou até o vencimento. Clique para filtrar as seções."
          cor={{ texto: 'text-amber-600', anel: 'ring-amber-300' }}
        />
        <CardGrupo
          {...comum('aVencer')}
          titulo="A vencer"
          valor={v(totais?.aVencer)}
          legenda={disponivel && vencimentoVigente && <>vence {formatData(vencimentoVigente).slice(0, 5)}</>}
          dica="Clientes só com a competência vigente pendente, ainda no prazo e sem marcador de análise. Clique para filtrar as seções."
          cor={{ texto: 'text-blue-600', anel: 'ring-blue-300' }}
        />
        <CardGrupo
          {...comum('foraDoCadastro')}
          titulo="Fora do cadastro"
          valor={v(totais?.foraDoCadastro)}
          dica="CNPJs com DCTFWeb coletada que não estão no cadastro de clientes. Clique para filtrar as seções."
          cor={{ texto: 'text-purple-600', anel: 'ring-purple-300' }}
        />
      </div>
      {motivo && (
        <p role="status" className="mt-2 text-xs text-red-700">
          Totais indisponíveis: {motivo}
        </p>
      )}

      <div
        className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500"
        title="Informativos: não somam pendência"
      >
        <span className="text-gray-400">Informativos</span>
        {(
          [
            ['clientesSemMovimentacao', 'Sem movimentação', inf?.semMovimentacao],
            ['clientesEmAndamento', 'Em andamento', inf?.emAndamento],
            ['clientesDispensadosDCTF', 'Dispensados', inf?.dispensados],
          ] as const
        ).map(([k, titulo, valor]) => (
          <button
            key={k}
            type="button"
            onClick={() => onInformativo(k)}
            data-testid={`info-${k}`}
            className="inline-flex items-baseline gap-1 rounded px-1 hover:bg-gray-100 hover:text-gray-800"
          >
            {titulo}
            <span className={valor === null || valor === undefined ? 'text-gray-400' : 'font-semibold text-gray-700'}>
              {valor === null || valor === undefined ? 'indisponível' : valor}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
