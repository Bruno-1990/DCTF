/**
 * Avisos do topo de /conferencias:
 *  - erros do summary: vermelho para o que esvazia card/seção (afetaCard),
 *    amarelo para o resto. Os dois aparecem JUNTOS quando há os dois tipos —
 *    nenhuma mensagem some;
 *  - linha discreta com competência e até quando vão os dados; faixa curta
 *    se a última transmissão coletada tiver mais de 7 dias (coleta manual).
 */

import { useState } from 'react';
import { ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import type { ConferenceSummary, ErroModulo } from '../../services/conferences-modules';
import {
  DIAS_COLETA_DESATUALIZADA,
  diasDesde,
  formatDataHoraCurta,
  separarErros,
} from '../../utils/conferencias';

/** Nome legível do módulo/fonte que falhou (o técnico vai entre parênteses). */
const ROTULO_MODULO: Record<string, string> = {
  clientesSemDCTFVigente: 'Sem DCTF na competência vigente',
  clientesSemDCTFComMovimento: 'Sem DCTF com movimento no mês',
  competenciasAnterioresVencidas: 'Competências anteriores vencidas',
  dctfsForaDoPrazo: 'Fora do prazo',
  foraDoCadastro: 'Fora do cadastro',
  clientesSemMovimentacao: 'Sem movimentação',
  dctfsEmAndamento: 'Em andamento',
  clientesDispensadosDCTF: 'Dispensados',
  matrizesNaoCadastradas: 'Alerta de matrizes não cadastradas',
  'carga:clientes': 'Cadastro de clientes',
  'carga:declaracoes': 'Declarações coletadas do e-CAC',
  'carga:hostDados': 'Movimento do SCI (host_dados)',
  'carga:atualizacoes': 'Data de atualização dos dados',
};

function ListaErros({ erros }: { erros: ErroModulo[] }) {
  return (
    <ul className="mt-1 list-disc pl-6">
      {erros.map((e, i) => (
        <li key={`${e.modulo}-${i}`}>
          <span className="font-medium">{ROTULO_MODULO[e.modulo] ?? e.modulo}</span>{' '}
          <span className="font-mono text-xs opacity-75">({e.modulo})</span>: {e.mensagem}
        </li>
      ))}
    </ul>
  );
}

export function AvisosErros({ erros }: { erros?: ErroModulo[] | null }) {
  const { comCard, semCard } = separarErros(erros);
  return (
    <>
      {comCard.length > 0 && (
        <div role="alert" className="mt-3 rounded-md bg-red-50 px-3 py-2 text-xs text-red-800">
          <div className="flex items-center gap-2 font-medium">
            <ExclamationTriangleIcon className="h-4 w-4" />
            Parte das conferências não foi calculada — as seções afetadas aparecem vazias, o que NÃO significa ausência de
            pendência.
          </div>
          <ListaErros erros={comCard} />
        </div>
      )}
      {semCard.length > 0 && (
        <div role="status" className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <p className="font-medium">
            {comCard.length > 0
              ? 'Também não foram calculados (não esvaziam seção):'
              : 'Conferência complementar não calculada (as seções foram calculadas normalmente).'}
          </p>
          <ListaErros erros={semCard} />
        </div>
      )}
    </>
  );
}

interface DadosAtualizadosProps {
  competencia?: string | null;
  dadosAtualizadosEm?: ConferenceSummary['dadosAtualizadosEm'];
  erros?: ErroModulo[] | null;
  agora: Date;
}

/**
 * Uma linha discreta: "Competência 11/2026 · declarações até 30/11 11:02 ·
 * SCI até 11/12 08:26". Coleta desatualizada vira uma faixa curta de uma
 * linha, com o detalhe atrás do "saiba mais".
 */
export function DadosAtualizados({ competencia, dadosAtualizadosEm, erros, agora }: DadosAtualizadosProps) {
  const [detalhe, setDetalhe] = useState(false);
  const falhou = (erros ?? []).some((e) => e.modulo === 'carga:atualizacoes');
  const declaracoes = dadosAtualizadosEm?.declaracoes ?? null;
  const quando = formatDataHoraCurta(declaracoes);
  const idade = diasDesde(declaracoes, agora);
  const sci = formatDataHoraCurta(dadosAtualizadosEm?.hostDados);
  const desatualizada = !!quando && idade !== null && idade > DIAS_COLETA_DESATUALIZADA;

  const partes = [
    competencia ? `Competência ${competencia}` : null,
    quando
      ? `declarações até ${quando}`
      : falhou
        ? 'data de atualização dos dados indisponível'
        : 'data da coleta indisponível',
    sci ? `SCI até ${sci}` : null,
  ].filter(Boolean);

  return (
    <div className="mt-0.5" data-testid="dados-atualizados">
      <p className="text-sm text-gray-500" title={falhou && !quando ? 'As seções foram calculadas normalmente.' : undefined}>
        {partes.join(' · ')}
      </p>
      {desatualizada && (
        <div role="status" className="mt-2 text-xs text-amber-800">
          <p className="inline-flex flex-wrap items-center gap-x-2 rounded-md bg-amber-50 px-2.5 py-1">
            <ExclamationTriangleIcon className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
            Coleta do e-CAC com {idade} dias — itens sem DCTF podem já estar entregues
            <button
              type="button"
              onClick={() => setDetalhe((v) => !v)}
              aria-expanded={detalhe}
              className="text-amber-700 underline decoration-dotted hover:text-amber-900"
            >
              {detalhe ? 'fechar' : 'saiba mais'}
            </button>
          </p>
          {detalhe && (
            <p className="mt-1 max-w-3xl px-2.5 text-gray-600">
              A última transmissão coletada do e-CAC tem {idade} dias. A coleta é manual: o que foi transmitido depois dela
              ainda não aparece. Atualize a coleta antes de cobrar.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
