/**
 * Classificação do movimento do SCI (host_dados.relatorio) — função pura.
 *   FPG  = folha de pagamento
 *   FISE = fiscal (entradas)   FISS = fiscal (saídas/serviços)
 *   CTB  = contábil
 */

export interface TiposMovimento {
  folha: boolean;
  fiscal: boolean;
  contabil: boolean;
}

export function classificarMovimento(relatorios: Iterable<string>): TiposMovimento {
  const r = new Set(Array.from(relatorios, (x) => String(x).trim().toUpperCase()));
  return {
    folha: r.has('FPG'),
    fiscal: r.has('FISE') || r.has('FISS'),
    contabil: r.has('CTB'),
  };
}

export function isSimplesNacional(regimeTributario: string | null | undefined): boolean {
  return /SIMPLES/i.test(regimeTributario ?? '');
}

/**
 * Opções de "que movimento do SCI conta".
 *  - `ignorarMesSoContabil` vale para tudo (dispensa e cards).
 *  - `simplesSoFolhaQuebraDispensa` vale SÓ para a quebra da dispensa do
 *    "sem movimento" (regras/dispensa.ts). Os cards de "sem DCTF com
 *    movimento" / competências anteriores NÃO usam essa opção: lá o Simples
 *    sem folha e sem débito recente segue listado com `requerAnalise` ("a
 *    conferir"), nunca como pendência firme (ver avaliarRequerAnalise).
 */
export interface OpcoesMovimento {
  /**
   * Meses em que o SCI só tem lançamento CONTÁBIL (CTB) não contam como
   * movimento. Desligado por padrão (qualquer movimento conta).
   */
  ignorarMesSoContabil?: boolean;
  /**
   * SIMPLES NACIONAL: só a FOLHA (FPG) QUEBRA A DISPENSA do "sem movimento".
   *
   * Base legal: IN RFB 2.237/2024, art. 8º, § 4º — os tributos apurados no
   * Simples Nacional não são declarados na DCTFWeb (vão no PGDAS-D/DAS). Para
   * o optante, o que gera débito na DCTFWeb é folha/pró-labore (eSocial),
   * retenções (EFD-Reinf) e a CPP do Anexo IV; faturamento (FISE/FISS) ou
   * lançamento contábil (CTB) sozinhos não obrigam a sair da dispensa.
   *
   * Evidência empírica (base real, 12/2026): depois de um "sem movimento",
   * em 29 de 29 casos em que a regra desligada previa quebra por FISE/FISS/
   * CTB, o cliente do Simples entregou "sem movimento" de novo — e nenhum
   * entregou com débito.
   *
   * LIGADA por padrão (inclusive com opções vazias `{}`). Desliga com a env
   * CONFERENCIA_SIMPLES_SO_FOLHA=false/0/nao/não/off/no. Para LUCRO
   * PRESUMIDO/REAL nada muda: qualquer movimento (inclusive CTB) quebra a
   * dispensa — ignorar CTB lá perderia débitos reais.
   */
  simplesSoFolhaQuebraDispensa?: boolean;
}

const VALORES_DESLIGA = ['false', '0', 'nao', 'não', 'off', 'no'];

/** Opções padrão lidas do ambiente (o summary e as rotas usam estas). */
export function opcoesMovimentoPadrao(env: NodeJS.ProcessEnv = process.env): OpcoesMovimento {
  const v = String(env['CONFERENCIA_SIMPLES_SO_FOLHA'] ?? '').trim().toLowerCase();
  return {
    ignorarMesSoContabil: false,
    simplesSoFolhaQuebraDispensa: !VALORES_DESLIGA.includes(v),
  };
}

/** A regra "Simples: só folha quebra a dispensa" está ligada nestas opções? (padrão: sim) */
export function simplesSoFolhaLigada(opcoes: OpcoesMovimento = {}): boolean {
  return opcoes.simplesSoFolhaQuebraDispensa !== false;
}

/**
 * O movimento do mês conta como fato gerador da DCTFWeb para esta empresa
 * (cards de pendência)? NÃO aplica a regra do Simples — ela só vale para a
 * dispensa (movimentoQuebraDispensa). Relatórios desconhecidos/vazios contam
 * (lado conservador: cobra).
 */
export function movimentoGeraObrigacao(
  relatorios: Iterable<string> | null | undefined,
  opcoes: OpcoesMovimento = {},
): boolean {
  const rel = relatorios ? Array.from(relatorios, (r) => String(r).trim().toUpperCase()).filter(Boolean) : [];
  if (rel.length === 0) return true;
  if (opcoes.ignorarMesSoContabil) return rel.some((r) => r !== 'CTB');
  return true;
}

/**
 * O movimento do mês QUEBRA a dispensa do "sem movimento"? Simples Nacional
 * com a regra ligada (padrão): só se houver folha (FPG). Demais regimes:
 * mesma regra de movimentoGeraObrigacao.
 */
export function movimentoQuebraDispensa(
  relatorios: Iterable<string> | null | undefined,
  simplesNacional: boolean,
  opcoes: OpcoesMovimento = {},
): boolean {
  const rel = relatorios ? Array.from(relatorios, (r) => String(r).trim().toUpperCase()).filter(Boolean) : [];
  if (rel.length === 0) return true;
  if (simplesNacional && simplesSoFolhaLigada(opcoes)) return rel.includes('FPG');
  return movimentoGeraObrigacao(rel, opcoes);
}

/**
 * Casos em que o movimento do SCI, sozinho, não garante fato gerador de
 * tributo declarado na DCTFWeb. Não excluímos esses clientes — só marcamos
 * para análise humana (consulta Econet pendente):
 *  - movimento só contábil (CTB);
 *  - Simples Nacional sem folha (IN RFB 2.237/2024, art. 8º, § 4º: o tributo
 *    do Simples vai no PGDAS-D/DAS, não na DCTFWeb) — SALVO quando o CNPJ
 *    declarou débito na DCTFWeb nas competências recentes (`debitoRecente`):
 *    aí a obrigação já está demonstrada pela própria declaração.
 */
export function avaliarRequerAnalise(
  tipos: TiposMovimento,
  regimeTributario: string | null | undefined,
  contexto: { debitoRecente?: boolean } = {},
): { requerAnalise: boolean; motivoAnalise: string | null } {
  const motivos: string[] = [];
  if (tipos.contabil && !tipos.folha && !tipos.fiscal) {
    motivos.push('Movimento só contábil (CTB) no mês');
  }
  if (isSimplesNacional(regimeTributario) && !tipos.folha && !contexto.debitoRecente) {
    motivos.push('Simples Nacional sem folha no mês (tributo do Simples não vai na DCTFWeb — IN RFB 2.237/2024, art. 8º, § 4º)');
  }
  return motivos.length
    ? { requerAnalise: true, motivoAnalise: `${motivos.join('; ')} — confirmar obrigação (consulta Econet pendente).` }
    : { requerAnalise: false, motivoAnalise: null };
}

/**
 * Evidências textuais de obrigação a partir dos tipos de movimento do mês
 * (exibidas em cada item: "folha no SCI", "faturamento (não Simples)" ...).
 */
export function evidenciasDoMovimento(tipos: TiposMovimento | null, regimeTributario: string | null | undefined): string[] {
  if (!tipos) return [];
  const ev: string[] = [];
  const simples = isSimplesNacional(regimeTributario);
  if (tipos.folha) ev.push('folha no SCI');
  if (tipos.fiscal) ev.push(simples ? 'movimento fiscal no SCI (Simples)' : 'faturamento (não Simples)');
  if (tipos.contabil && !tipos.folha && !tipos.fiscal) ev.push('só movimento contábil no SCI');
  return ev;
}
