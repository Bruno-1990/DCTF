/**
 * Peças visuais compartilhadas pelas seções de conferência.
 */

import { useState } from 'react';
import { CheckIcon, ClipboardDocumentIcon, ScaleIcon, UserIcon } from '@heroicons/react/24/outline';
import { copiarTexto, formatCNPJ, regimeCurto, ROTULO_GRUPO } from '../../utils/conferencias';
import type { ChipMotivo, SeloItem, TomSelo } from '../../utils/conferencias';
import type { GrupoConferencia, ModuloMeta } from '../../services/conferences-modules';

const TONS: Record<TomSelo, string> = {
  vermelho: 'bg-red-50 text-red-700 border-red-100',
  laranja: 'bg-amber-50 text-amber-700 border-amber-100',
  azul: 'bg-blue-50 text-blue-700 border-blue-100',
  cinza: 'bg-gray-50 text-gray-600 border-gray-200',
  roxo: 'bg-purple-50 text-purple-700 border-purple-100',
};

export function Badge({ tom, children, title }: { tom: TomSelo; children: React.ReactNode; title?: string }) {
  return (
    <span
      title={title}
      className={`inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] ${TONS[tom]}`}
    >
      {children}
    </span>
  );
}

const SEVERIDADE: Record<'high' | 'medium' | 'low', string> = { high: 'Alta', medium: 'Média', low: 'Baixa' };

export function rotuloSeveridade(s: 'high' | 'medium' | 'low'): string {
  return SEVERIDADE[s] ?? s;
}

/**
 * Selo do grupo da linha (`item.grupo`, vindo do backend). Quando o CLIENTE
 * está noutro grupo (`item.grupoCliente`: outro item dele pesa mais na
 * partição dos totais), um indicador discreto ao lado diz isso no tooltip —
 * o card conta o cliente pelo grupo dele.
 */
export function SeloGrupo({ selo, grupoDoCliente }: { selo: SeloItem; grupoDoCliente?: GrupoConferencia | null }) {
  const outro = grupoDoCliente && selo.grupo && grupoDoCliente !== selo.grupo ? ROTULO_GRUPO[grupoDoCliente] : null;
  return (
    <span className="inline-flex items-center gap-1">
      <Badge tom={selo.tom} title={selo.dica}>
        {selo.rotulo}
      </Badge>
      {outro && (
        <span
          role="img"
          aria-label={`Cliente contado em ${outro}`}
          title={`Nos cards do topo este cliente é contado em: ${outro}`}
          className="inline-flex text-gray-400"
        >
          <UserIcon className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
      )}
    </span>
  );
}

/** Severidade como ponto colorido (rótulo no tooltip/leitor de tela). */
export function SeveridadePonto({ severity }: { severity: 'high' | 'medium' | 'low' }) {
  const cor = { high: 'bg-red-500', medium: 'bg-amber-400', low: 'bg-blue-400' }[severity] ?? 'bg-gray-300';
  const rotulo = `Severidade ${rotuloSeveridade(severity).toLowerCase()}`;
  return <span role="img" aria-label={rotulo} title={rotulo} className={`inline-block h-2 w-2 rounded-full ${cor}`} />;
}

/** Motivo/evidências em chips curtos; o texto completo fica no tooltip. */
export function ChipsMotivo({ chips, completo }: { chips: ChipMotivo[]; completo: string }) {
  if (chips.length === 0) {
    return completo ? (
      <span className="text-gray-500" title={completo}>
        ver detalhe
      </span>
    ) : (
      <span className="text-gray-400">—</span>
    );
  }
  return (
    <span className="flex flex-wrap gap-1" title={completo || undefined}>
      {chips.map((c) => (
        <span key={c.rotulo} className="whitespace-nowrap rounded bg-gray-100 px-1.5 py-0.5 text-[11px] text-gray-600">
          {c.rotulo}
        </span>
      ))}
    </span>
  );
}

/** Regime abreviado (SN/LP/LR) com o nome completo no tooltip. */
export function RegimeCurto({ regime }: { regime?: string | null }) {
  return <span title={regime ? String(regime).toUpperCase() : undefined}>{regimeCurto(regime)}</span>;
}

export function CnpjCopiavel({ cnpj }: { cnpj: string }) {
  const [copiado, setCopiado] = useState(false);
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="font-mono whitespace-nowrap">{formatCNPJ(cnpj)}</span>
      <button
        type="button"
        onClick={async (e) => {
          e.stopPropagation();
          if (await copiarTexto(formatCNPJ(cnpj))) {
            setCopiado(true);
            setTimeout(() => setCopiado(false), 2000);
          }
        }}
        className="p-1 text-gray-400 hover:text-gray-600 transition-colors"
        title="Copiar CNPJ"
        aria-label="Copiar CNPJ"
      >
        {copiado ? <CheckIcon className="h-3.5 w-3.5 text-green-600" /> : <ClipboardDocumentIcon className="h-3.5 w-3.5" />}
      </button>
    </span>
  );
}

/** Base legal + "o que fazer" do módulo (modulosMeta do summary). */
export function MetaModulo({ meta }: { meta?: ModuloMeta }) {
  if (!meta?.baseLegal && !meta?.recomendacao) return null;
  return (
    <div className="mt-2 max-w-3xl space-y-1 text-xs text-gray-600" data-testid="meta-modulo">
      {meta.baseLegal && (
        <p className="flex items-start gap-1.5">
          <ScaleIcon className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-gray-400" />
          <span>
            <span className="font-medium text-gray-700">Base legal: {meta.baseLegal.norma}.</span> {meta.baseLegal.descricao}
          </span>
        </p>
      )}
      {meta.recomendacao && (
        <p className="pl-5">
          <span className="font-medium text-gray-700">O que fazer:</span> {meta.recomendacao}
        </p>
      )}
    </div>
  );
}

const TIPOS_MOVIMENTO: Record<string, string> = {
  CTB: 'CONTÁBIL',
  FISE: 'FISCAL ENTRADA',
  FPG: 'TRABALHISTA',
  FISS: 'FISCAL SAÍDA',
};

export function rotuloTipoMovimento(tipo: string): string {
  return TIPOS_MOVIMENTO[tipo.toUpperCase()] ?? tipo;
}

/** Linha "rótulo: valor" usada nos detalhes das linhas. */
export function Campo({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] text-gray-400">{rotulo}</dt>
      <dd className="text-xs text-gray-700">{children}</dd>
    </div>
  );
}
