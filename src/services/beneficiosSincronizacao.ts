/**
 * Regras puras do "Atualizar todos" da comparação Sistema × Planilha (Benefícios).
 *
 * `clientes.beneficios_fiscais` é uma string com vários benefícios separados por
 * vírgula, de programas diferentes (COMPETE, INVEST, SUBSTITUTO, FUNDAP...). A
 * planilha de um programa só manda na parte daquele programa: o resto do campo
 * é preservado como está. O nome gravado é o da planilha (nome oficial da SEFAZ).
 */

export type ProgramaBeneficio = 'compete' | 'invest';

/**
 * Desfaz texto UTF-8 que foi lido como latin1 ("NÃ\u0083O" → "NÃO"). Só converte
 * quando o resultado é UTF-8 válido; texto já correto passa intacto.
 */
export function corrigirMojibake(s: string): string {
  if (!/[Â-ô][\u0080-¿]/.test(s)) return s;
  if (/[^\u0000-ÿ]/.test(s)) return s; // tem caractere fora do latin1: não é mojibake
  const convertido = Buffer.from(s, 'latin1').toString('utf8');
  return convertido.includes('�') ? s : convertido;
}

function normalizar(item: string): string {
  return corrigirMojibake(item).trim().replace(/\s+/g, ' ').toUpperCase();
}

export function separarBeneficios(campo: string | null | undefined): string[] {
  if (!campo) return [];
  const vistos = new Set<string>();
  const itens: string[] = [];
  for (const parte of campo.split(',')) {
    const n = normalizar(parte);
    if (n && !vistos.has(n)) { vistos.add(n); itens.push(n); }
  }
  return itens;
}

/** O item do cadastro pertence ao programa cuja planilha está sendo aplicada? */
export function pertenceAoPrograma(item: string, programa: ProgramaBeneficio): boolean {
  const n = normalizar(item);
  if (programa === 'invest') return n === 'INVEST';
  // A planilha do COMPETE usa "COMPETE ..." e também a abreviação "COMP SETOR ...".
  return /^COMP(ETE)?\b/.test(n);
}

/**
 * Monta o novo valor do campo: os benefícios do programa passam a ser os da
 * planilha; os dos outros programas ficam. Devolve null quando o campo fica vazio.
 */
export function mesclarBeneficios(
  atual: string | null | undefined,
  daPlanilha: string[],
  programa: ProgramaBeneficio,
): string | null {
  const novosDoPrograma = separarBeneficios(daPlanilha.join(','));
  const preservados = separarBeneficios(atual).filter(i => !pertenceAoPrograma(i, programa));
  const resultado = [...novosDoPrograma, ...preservados.filter(p => !novosDoPrograma.includes(p))];
  return resultado.length ? resultado.join(', ') : null;
}

/** Mesmo conjunto de benefícios, ignorando ordem, caixa e espaços? */
export function mesmosBeneficios(a: string | null | undefined, b: string | null | undefined): boolean {
  const sa = separarBeneficios(a).sort();
  const sb = separarBeneficios(b).sort();
  return sa.length === sb.length && sa.every((v, i) => v === sb[i]);
}
