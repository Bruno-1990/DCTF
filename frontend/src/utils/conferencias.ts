/**
 * Funções puras das telas de conferência (/conferencias e Administração),
 * extraídas para teste.
 */

import type { GrupoConferencia, GrupoDoItem } from '../services/conferences-modules';

const FUSO = 'America/Sao_Paulo';

/** Data de hoje (ou de `agora`) como AAAA-MM-DD no fuso de São Paulo — para nome de arquivo. */
export function dataArquivoSP(agora: Date = new Date()): string {
  // en-CA formata como AAAA-MM-DD
  return new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora);
}

/** 'YYYY-MM[-DD]' → 'MM/YYYY' sem passar por Date (evita virar o mês anterior no fuso de SP). */
export function formatMes(value?: string | null): string {
  if (!value) return '—';
  const m = /^(\d{4})-(\d{2})/.exec(value);
  return m ? `${m[2]}/${m[1]}` : value;
}

/** Só os dígitos do CNPJ ('' quando vazio). */
export function soDigitos(cnpj?: string | null): string {
  return (cnpj ?? '').replace(/\D/g, '');
}

/** CNPJ com máscara (14 dígitos); outro formato volta como veio; vazio vira travessão. */
export function formatCNPJ(cnpj?: string | null): string {
  if (!cnpj) return '—';
  const d = soDigitos(cnpj);
  if (d.length !== 14) return cnpj;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

/** Data ISO → DD/MM/AAAA no fuso de São Paulo; inválida volta como veio; vazia vira travessão. */
export function formatData(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString('pt-BR', { timeZone: FUSO });
}

/** Data ISO → "DD/MM HH:mm" no fuso de São Paulo (null quando vazia/inválida). */
export function formatDataHoraCurta(value?: string | null): string | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const p = new Intl.DateTimeFormat('pt-BR', {
    timeZone: FUSO,
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const v = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return `${v('day')}/${v('month')} ${v('hour')}:${v('minute')}`;
}

/** Dias inteiros entre a data ISO e `agora` (null quando vazia/inválida). */
export function diasDesde(value: string | null | undefined, agora: Date): number | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return Math.floor((agora.getTime() - d.getTime()) / 86_400_000);
}

/** Limite, em dias, para a coleta do e-CAC ser considerada desatualizada. */
export const DIAS_COLETA_DESATUALIZADA = 7;

/** "1 dia" / "N dias". */
export function dias(n: number): string {
  return `${n} dia${Math.abs(n) === 1 ? '' : 's'}`;
}

/**
 * Filtra por termo de busca: CNPJ (só dígitos) ou Razão Social (sem
 * diferenciar maiúsculas). Termo vazio devolve a lista inteira.
 */
export function filtrarPorCnpjOuRazao<T extends { cnpj?: string | null; razao_social?: string | null }>(
  itens: readonly T[],
  termo: string,
): T[] {
  const t = termo.trim();
  if (!t) return [...itens];
  const tLower = t.toLowerCase();
  const tDigits = t.replace(/\D/g, '');
  return itens.filter((item) => {
    const cnpj = soDigitos(item.cnpj);
    const razao = (item.razao_social || '').toLowerCase();
    return (tDigits.length > 0 && cnpj.includes(tDigits)) || razao.includes(tLower);
  });
}

/** Copia texto (API de clipboard, com fallback para HTTP sem contexto seguro). */
export async function copiarTexto(texto: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(texto);
      return true;
    }
    const ta = document.createElement('textarea');
    ta.value = texto;
    ta.style.position = 'fixed';
    ta.style.left = '-999999px';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
    } finally {
      document.body.removeChild(ta);
    }
    return true;
  } catch (err) {
    console.error('Erro ao copiar:', err);
    return false;
  }
}

/**
 * Erros do summary que deixam CARD/SEÇÃO da tela vazia: o módulo de uma
 * seção ou uma fonte de dados que as seções leem. `carga:atualizacoes` (só a
 * data de "dados atualizados em") e `matrizesNaoCadastradas` (alerta à parte)
 * NÃO esvaziam card.
 */
export const MODULOS_COM_CARD: readonly string[] = [
  'clientesSemDCTFVigente',
  'clientesSemDCTFComMovimento',
  'competenciasAnterioresVencidas',
  'clientesDispensadosDCTF',
  'dctfsForaDoPrazo',
  'foraDoCadastro',
  'clientesSemMovimentacao',
  'dctfsEmAndamento',
  'carga:clientes',
  'carga:declaracoes',
  'carga:hostDados',
];

export function afetaCard(modulo: string): boolean {
  return MODULOS_COM_CARD.includes(modulo);
}

/**
 * Separa os erros do summary em "esvaziam card" (banner vermelho) e "não
 * esvaziam card" (aviso amarelo). Nenhum erro some: os dois grupos juntos são
 * a lista inteira.
 */
export function separarErros<E extends { modulo: string }>(erros: readonly E[] | undefined | null): {
  comCard: E[];
  semCard: E[];
} {
  const lista = erros ?? [];
  return {
    comCard: lista.filter((e) => afetaCard(e.modulo)),
    semCard: lista.filter((e) => !afetaCard(e.modulo)),
  };
}

/** Rótulos legíveis das fontes/cards que podem impedir o envio do e-mail (503). */
export const ROTULOS_IMPEDIMENTO: Record<string, string> = {
  'carga:clientes': 'cadastro de clientes',
  'carga:declaracoes': 'declarações coletadas do e-CAC',
  'carga:hostDados': 'movimento do SCI (host_dados)',
  clientesSemDCTFComMovimento: 'card "sem DCTF com movimento"',
};

/** Texto como frase: sem espaços nas pontas e terminado em pontuação. */
function frase(texto: string): string {
  const t = texto.trim();
  if (!t) return '';
  return /[.!?…]$/.test(t) ? t : `${t}.`;
}

/**
 * Mensagem de erro do envio de e-mail. No 503 (dados indisponíveis) mostra o
 * `error` do backend ("e-mail NÃO enviado") + um resumo legível do que faltou,
 * em vez do texto técnico cru de `message`.
 */
export function mensagemErroEnvioEmail(err: any): string {
  const data = err?.response?.data;
  if (err?.response?.status === 503 && data) {
    const erros: Array<{ modulo: string; mensagem: string }> = Array.isArray(data.erros) ? data.erros : [];
    const fontes = Array.from(new Set(erros.map((e) => ROTULOS_IMPEDIMENTO[e.modulo] ?? e.modulo)));
    const resumo = fontes.length
      ? `Falha ao ler: ${fontes.join(', ')}`
      : typeof data.message === 'string' && data.message
        ? data.message.length > 200 ? `${data.message.slice(0, 200)}…` : data.message
        : '';
    return [
      frase(typeof data.error === 'string' && data.error ? data.error : 'Dados indisponíveis — e-mail NÃO enviado'),
      frase(resumo),
      'Tente novamente em alguns minutos.',
    ]
      .filter(Boolean)
      .join(' ');
  }
  return data?.message || data?.error || err?.message || 'Erro ao enviar email';
}

// ---------------------------------------------------------------- grupos (só formatação)
// O grupo vem PRONTO do backend (`grupo`/`grupoCliente` em cada item): aqui
// só rótulo, cor e o critério do recorte — nenhuma regra de classificação.

export const ROTULO_GRUPO: Record<GrupoConferencia, string> = {
  firme: 'Pendência firme',
  aConferir: 'A conferir',
  aVencer: 'A vencer',
  foraDoCadastro: 'Fora do cadastro',
};

export type TomSelo = 'vermelho' | 'laranja' | 'azul' | 'cinza' | 'roxo';

export interface SeloItem {
  /** null quando o item veio sem `grupo` (backend antigo): selo neutro. */
  grupo: GrupoConferencia | null;
  rotulo: string;
  tom: TomSelo;
  /** Explicação curta (tooltip). */
  dica: string;
}

/** De que lista o item veio: só muda o RÓTULO do selo (ex.: "Entregue com atraso"). */
export type OrigemItem = 'vigente' | 'anterior' | 'foraDoPrazo';

/**
 * Selo da linha a partir do `grupo` que o backend mandou. Rótulos:
 * "Entregue com atraso" (fora do prazo), "A vencer em N dias", "Pendência
 * firme", "A conferir", "Fora do cadastro".
 */
export function seloDoItem(
  i: { grupo?: GrupoDoItem['grupo'] | null } & {
    requerAnalise?: boolean;
    coletaAteOVencimento?: boolean;
    motivoAnalise?: string | null;
    diasParaVencer?: number | null;
    diasAteVencimento?: number | null;
  },
  origem: OrigemItem,
): SeloItem {
  const grupo = i.grupo;
  if (!grupo) {
    // backend antigo (sem `grupo` por item): não inventa grupo no front
    return { grupo: null, rotulo: '—', tom: 'cinza', dica: 'Grupo não informado pelo servidor.' };
  }
  if (grupo === 'foraDoCadastro') {
    return { grupo, rotulo: 'Fora do cadastro', tom: 'roxo', dica: 'CNPJ fora do cadastro de clientes.' };
  }
  if (grupo === 'firme') {
    return origem === 'foraDoPrazo'
      ? { grupo, rotulo: 'Entregue com atraso', tom: 'vermelho', dica: 'DCTFWeb transmitida depois do vencimento (multa do art. 7º da Lei 10.426/2002).' }
      : { grupo, rotulo: 'Pendência firme', tom: 'vermelho', dica: 'Competência vencida sem DCTFWeb e sem marcador de análise.' };
  }
  if (grupo === 'aConferir') {
    const porColeta = !i.requerAnalise && i.coletaAteOVencimento;
    return {
      grupo,
      rotulo: 'A conferir',
      tom: 'laranja',
      dica: porColeta
        ? 'A coleta do e-CAC terminou até o vencimento: a DCTFWeb pode ter sido transmitida depois dela.'
        : i.motivoAnalise || 'Conferir antes de cobrar.',
    };
  }
  const n = i.diasParaVencer ?? i.diasAteVencimento;
  return {
    grupo,
    rotulo: typeof n === 'number' ? `A vencer em ${dias(n)}` : 'A vencer',
    tom: 'azul',
    dica: 'Competência vigente ainda no prazo.',
  };
}

/**
 * Linha entra no recorte do card `g`: o item é desse grupo E o cliente é
 * contado nele. Assim os clientes distintos das linhas recortadas = número do
 * card (a linha "a vencer" de um cliente firme não aparece no recorte "a vencer").
 */
export function linhaNoGrupo(i: Partial<GrupoDoItem>, g: GrupoConferencia): boolean {
  return !!i.grupo && i.grupo === g && (i.grupoCliente ?? i.grupo) === g;
}

/**
 * Motivo legível do item: o da análise quando é "a conferir", senão as
 * evidências de obrigação (ou o `motivo` em texto que o backend já monta).
 */
export function motivoLegivel(
  i: { requerAnalise?: boolean; motivoAnalise?: string | null; evidencias?: string[]; motivo?: string; coletaAteOVencimento?: boolean },
): string {
  if (i.requerAnalise && i.motivoAnalise) return i.motivoAnalise;
  if (i.evidencias && i.evidencias.length > 0) return i.evidencias.join('; ');
  if (i.motivo) return i.motivo;
  if (i.coletaAteOVencimento) return 'Coleta do e-CAC terminou até o vencimento: conferir se foi transmitida depois.';
  return '';
}


/** Algum item veio sem `grupo` (backend antigo): sem recorte por card. */
export function algumSemGrupo(itens: ReadonlyArray<Partial<GrupoDoItem>>): boolean {
  return itens.some((i) => !i.grupo);
}

// ---------------------------------------------------------------- texto curto da tela

const REGIME_CURTO: Array<[RegExp, string]> = [
  [/SIMPLES/, 'SN'],
  [/PRESUMIDO/, 'LP'],
  [/REAL/, 'LR'],
  [/\bMEI\b|MICROEMPREENDEDOR/, 'MEI'],
  [/IMUNE/, 'Imune'],
  [/ISENT/, 'Isenta'],
  [/ARBITRADO/, 'LA'],
];

/** Regime abreviado para a tela (SN, LP, LR…); o nome completo vai no tooltip/planilha. */
export function regimeCurto(regime?: string | null): string {
  if (!regime) return '—';
  const r = String(regime).toUpperCase();
  return REGIME_CURTO.find(([re]) => re.test(r))?.[1] ?? r;
}

export interface ChipMotivo {
  rotulo: string;
}

/** Evidência em texto (do backend) → rótulo curto. */
const CHIP_DA_EVIDENCIA: Array<[RegExp, string]> = [
  [/s[óo] (movimento )?cont[áa]bil/i, 'Só contábil'],
  [/folha/i, 'Folha'],
  [/faturamento/i, 'Faturamento'],
  [/fiscal/i, 'Fiscal'],
  [/d[ée]bito/i, 'Débito recente'],
  [/sem movimento no sci/i, 'Sem movimento no SCI'],
  [/nenhuma declara|sem dctf|nenhuma dctf/i, 'Sem DCTF na coleta'],
];

/**
 * Motivo/evidências do item em chips curtos (o texto completo vai no tooltip
 * e no detalhe da linha). Usa os marcadores do backend e, para o que não tem
 * marcador (faturamento, fiscal), o texto das evidências.
 */
export function chipsMotivo(i: {
  requerAnalise?: boolean;
  motivoAnalise?: string | null;
  evidencias?: string[];
  motivo?: string;
  movimentos?: { folha?: boolean; fiscal?: boolean; contabil?: boolean } | null;
  semMovimentoNoSCI?: boolean;
  semDeclaracaoNaJanela?: boolean;
  coletaAteOVencimento?: boolean;
  debitoRecenteNaDCTF?: boolean;
  movimentoRecorrenteSemDCTF?: boolean;
}): ChipMotivo[] {
  const rotulos: string[] = [];
  const add = (r: string) => {
    if (!rotulos.includes(r)) rotulos.push(r);
  };
  const textos = [...(i.evidencias ?? []), ...(i.requerAnalise && i.motivoAnalise ? [i.motivoAnalise] : [])];
  if (textos.length === 0 && i.motivo) textos.push(i.motivo);
  for (const t of textos) {
    for (const parte of t.split(/;|—/)) {
      const achado = CHIP_DA_EVIDENCIA.find(([re]) => re.test(parte));
      if (achado) add(achado[1]);
    }
  }
  if (i.debitoRecenteNaDCTF) add('Débito recente');
  if (i.semMovimentoNoSCI) add('Sem movimento no SCI');
  if (i.semDeclaracaoNaJanela || i.movimentoRecorrenteSemDCTF) add('Sem DCTF na coleta');
  if (i.coletaAteOVencimento) add('Coleta até o vencimento');
  // "Folha" e "Só contábil" se excluem: só contábil = sem folha/fiscal
  if (rotulos.includes('Só contábil')) {
    for (const r of ['Folha', 'Fiscal']) if (rotulos.includes(r)) rotulos.splice(rotulos.indexOf(r), 1);
  }
  return rotulos.map((rotulo) => ({ rotulo }));
}
