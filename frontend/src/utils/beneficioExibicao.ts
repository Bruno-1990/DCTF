/**
 * Nome de exibição dos benefícios fiscais.
 *
 * `clientes.beneficios_fiscais` guarda o nome oficial da planilha da SEFAZ
 * (ex.: "COMPETE SETOR COML ATACADISTA"), que é o que a comparação usa. Na tela
 * mostramos o nome curto, alinhado ao OneClick ("COMPETE ATACADISTA"). O de-para
 * vem da tabela mestra de tipos (`nome_exibicao`) — nada aqui altera o dado.
 */
import { useEffect, useState } from 'react';
import { beneficiosService } from '../services/beneficios';

let mapa = new Map<string, string>();
let carregamento: Promise<void> | null = null;
const ouvintes = new Set<() => void>();

const chave = (nome: string) => nome.trim().toUpperCase();

export function carregarNomesExibicao(forcar = false): Promise<void> {
  if (carregamento && !forcar) return carregamento;
  carregamento = beneficiosService.listarTipos()
    .then(tipos => {
      const novo = new Map<string, string>();
      for (const t of tipos) if (t.nome_exibicao) novo.set(chave(t.nome), t.nome_exibicao);
      mapa = novo;
      ouvintes.forEach(fn => fn());
    })
    .catch(() => { carregamento = null; }); // sem a lista, mostra o nome oficial
  return carregamento;
}

/** Nome para exibir de um benefício (o próprio nome se não houver de-para). */
export function nomeExibicaoBeneficio(nome: string): string {
  const n = nome.trim();
  return mapa.get(chave(n)) ?? n;
}

/** Aplica o de-para num campo "A, B, C" e devolve no mesmo formato. */
export function exibirBeneficios(campo: string | null | undefined): string {
  if (!campo) return '';
  return campo.split(',').map(b => b.trim()).filter(Boolean).map(nomeExibicaoBeneficio).join(', ');
}

/** Garante o de-para carregado e redesenha o componente quando chegar. */
export function useNomesExibicaoBeneficio(): void {
  const [, setVersao] = useState(0);
  useEffect(() => {
    const fn = () => setVersao(v => v + 1);
    ouvintes.add(fn);
    carregarNomesExibicao();
    return () => { ouvintes.delete(fn); };
  }, []);
}
