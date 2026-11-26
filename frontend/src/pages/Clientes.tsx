import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useClientes } from '../hooks/useClientes';
import type { Cliente } from '../types';
import { Pagination } from '../components/Pagination';
import {
  ClipboardDocumentIcon,
  ClipboardDocumentCheckIcon,
  CheckIcon,
  PlusIcon,
  BuildingOfficeIcon,
  MagnifyingGlassIcon,
  UserGroupIcon,
  PencilIcon,
  TrashIcon,
  XMarkIcon,
  ArrowLeftIcon,
  ArrowPathIcon,
  ArrowUpIcon,
  ArrowRightIcon,
  FunnelIcon,
  ChevronDownIcon,
  ShareIcon,
  DocumentArrowDownIcon,
  DocumentTextIcon,
} from '@heroicons/react/24/outline';
import { api } from '../services/api';
import type { AxiosError } from 'axios';
import CFOPTab from '../components/Clientes/CFOPTab';
import EBEFTab from '../components/Clientes/EBEFTab';
import CotaAprendizagemTab from '../components/Clientes/CotaAprendizagemTab';
import AtualizarParticipacaoSitf from '../components/Clientes/AtualizarParticipacaoSitf';
import { capitalZeradoEnquadrado } from '../utils/naturezaJuridica';
import { exportToExcel } from '../utils/exportExcel';
import { participacaoSitfService } from '../services/participacaoSitf';
import ExportClientesModal from '../components/Clientes/ExportClientesModal';
import { clientesService } from '../services';
import { beneficiosService } from '../services/beneficios';
import { useToast } from '../hooks/useToast';
import { irpfService, type FaturamentoAnual, type FaturamentoPorEmpresa } from '../services/irpf';
import { CurrencyDollarIcon, CalendarIcon, ChevronLeftIcon, ChevronRightIcon, NoSymbolIcon, CheckCircleIcon } from '@heroicons/react/24/outline';
import { Menu, Transition } from '@headlessui/react';
import ExcelJS from 'exceljs';
import { exibirBeneficios, nomeExibicaoBeneficio, useNomesExibicaoBeneficio } from '../utils/beneficioExibicao';
import jsPDF from 'jspdf';

/** Cliente com sócio fora do cartão CNPJ cuja saída ainda não foi confirmada. */
const temSaidaDeSocioAConfirmar = (c: any): boolean =>
  (c.socios || []).some((s: any) => s.ausente_no_cartao === true || s.ausente_no_cartao === 1);

/** Prefixo fixo do caminho de rede; o usuário informa apenas o nome da pasta após este caminho. */
const PREFIXO_PASTA_REDE = '\\\\192.168.0.9\\Clientes\\';

function suffixRede(full: string | null | undefined): string {
  if (!full) return '';
  return full.startsWith(PREFIXO_PASTA_REDE) ? full.slice(PREFIXO_PASTA_REDE.length) : full;
}

function fullPathRede(suffix: string): string {
  const s = (suffix || '').trim();
  return s ? PREFIXO_PASTA_REDE + s : '';
}

/** Exibe texto de cliente em maiúsculas (padrão único na tela). */
function displayUppercase(s: string | null | undefined, fallback = ''): string {
  const t = s != null && String(s).trim() !== '' ? String(s).trim().toUpperCase() : fallback;
  return t;
}

/**
 * Participação dos sócios incompleta: algum sócio ativo SEM valor (percentual ou
 * valor vazio) OU percentuais que não somam 100%. Zero preenchido é valor válido
 * (ex.: sócio com 0%), então não conta como faltante.
 * Sócio que não consta mais no cartão CNPJ (`ausente_no_cartao`) fica de fora.
 * Usado pelo filtro "Informações Faltantes" (Participação) e "Itens Faltantes" (Cadastro).
 */
function temParticipacaoIncompleta(c: any): boolean {
  const socios: any[] = (Array.isArray(c?.socios) ? c.socios : []).filter(
    (s: any) => !(s?.ausente_no_cartao === true || s?.ausente_no_cartao === 1)
  );
  if (socios.length === 0) return false;

  // CONSORCIO CONSERVA-VITORIA: participação zerada é esperada (mesma exceção do filtro "Divergente").
  const cnpjLimpo = c?.cnpj_limpo || String(c?.cnpj ?? '').replace(/\D/g, '');
  if (cnpjLimpo === '48401933000117') return false;
  // Natureza jurídica que permite capital zerado (consórcio, empresário individual, associação...):
  // sócio sem valor não é falta, a empresa está enquadrada.
  if (capitalZeradoEnquadrado(c)) return false;

  const semValor = (v: any) =>
    v === null || v === undefined || String(v).trim() === '' || Number.isNaN(parseFloat(String(v)));
  // Quem a qualificação já diz não ter capital (05-Administrador, 53-Sócio sem Capital)
  // tem participação zero por definição: vazio aí não é informação faltante.
  // Mesma regra de `qualificacaoSemCapital` no backend (src/utils/pythonExtractor.ts).
  const semCapital = (qual: any) => {
    const q = String(qual ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
    if (!q) return false;
    if (/SEM\s+CAPITAL/.test(q)) return true;
    if (/\bSOCIO\b/.test(q)) return false;
    return /\bADMINISTRADOR\b/.test(q);
  };
  if (
    socios.some(
      (s) =>
        !semCapital(s?.qual) && (semValor(s?.participacao_percentual) || semValor(s?.participacao_valor))
    )
  ) {
    return true;
  }

  const comQualificacao = socios.filter((s) => s?.qual && String(s.qual).trim() !== '');
  if (comQualificacao.length === 0) return false;
  const somaPercentuais = comQualificacao.reduce((acc, s) => {
    const p = parseFloat(String(s.participacao_percentual ?? 0));
    return acc + (Number.isNaN(p) ? 0 : p);
  }, 0);
  return Math.abs(somaPercentuais - 100) >= 0.01;
}

/**
 * Retorna a lista de itens de cadastro que estão faltando em um cliente.
 * Usado pelo filtro "Itens Faltantes" na aba clientes.
 */
function getItensFaltantes(c: any): string[] {
  const faltantes: string[] = [];

  const email = String(c?.email ?? '').trim();
  if (!email) faltantes.push('E-mail');

  const telefone = String(c?.telefone ?? '').trim();
  if (!telefone) faltantes.push('Telefone');

  // Endereço: considera preenchido se houver `endereco` (linha única)
  // OU o endereço estruturado mínimo (logradouro + município + uf).
  const endereco = String(c?.endereco ?? '').trim();
  const temEnderecoEstruturado =
    String(c?.logradouro ?? '').trim() !== '' &&
    String(c?.municipio ?? '').trim() !== '' &&
    String(c?.uf ?? '').trim() !== '';
  if (!endereco && !temEnderecoEstruturado) faltantes.push('Endereço');

  const regime = String(c?.regime_tributario ?? '').trim();
  if (!regime || regime === '-' || regime === '—') faltantes.push('Regime Trib.');

  // Participantes (sócios / QSA)
  const socios: any[] = Array.isArray(c?.socios) ? c.socios : [];
  // Filiais não possuem sócios; só cobramos cadastro de sócios de matrizes.
  const ehMatriz = c?.tipo_empresa === 'Matriz';
  if (ehMatriz && socios.length === 0) {
    faltantes.push('Sócios');
  } else if (temParticipacaoIncompleta(c)) {
    faltantes.push('Particip. sócio');
  }

  return faltantes;
}

/**
 * Abre a pasta da rede no Windows Explorer.
 *
 * Ordem de tentativa:
 *  1. protocolo `dctf-openfolder://` — registrado na MÁQUINA DE QUEM CLICOU
 *     (scripts/open-pasta-rede.ps1 -Register). É o caminho certo: a pasta abre
 *     na tela do usuário, mesmo quando ele acessa o app de outro PC.
 *  2. fallback no backend (`explorer` no servidor) — só serve quando o usuário
 *     está sentado na máquina que roda o DCTF WEB.
 * Em qualquer caso o caminho vai para a área de transferência.
 */
function abrirPastaRede(pathRede: string | undefined | null, toast: { success: (m: string) => void; error: (m: string) => void }) {
  const path = (pathRede || '').trim();
  if (!path) {
    toast.error('Informe o nome da pasta na Rede antes de abrir.');
    return;
  }
  navigator.clipboard.writeText(path).catch(() => {});

  // Fallback: pede ao backend para abrir via explorer.exe no servidor.
  const abrirPeloServidor = () => {
    clientesService.abrirPasta(path)
      .then((res: any) => {
        if (res.success) {
          toast.success('Pasta aberta no Explorer. Caminho também copiado.');
        } else {
          toast.error(`${res.error ?? 'Não foi possível abrir a pasta'}. Caminho copiado — cole no Explorer (Win+E).`);
        }
      })
      .catch((err: any) => {
        // O backend devolve 404 quando o caminho não existe/está inacessível.
        const msg = err?.response?.data?.error ?? 'Não foi possível abrir a pasta';
        toast.error(`${msg}. Caminho copiado — cole no Explorer (Win+E).`);
      });
  };

  try {
    const protocolUrl = 'dctf-openfolder://' + encodeURIComponent(path).replace(/%2F/g, '/');
    const w = window.open(protocolUrl, '_blank', 'noopener');
    if (!w || w.closed) {
      // Protocolo não registrado nesta máquina (ou popup bloqueado).
      abrirPeloServidor();
    } else {
      toast.success('Abrindo pasta no Explorer. Caminho também copiado.');
    }
  } catch {
    abrirPeloServidor();
  }
}

// Componente moderno de seleção de Mês/Ano
const MonthYearPicker: React.FC<{
  value: string;
  onChange: (value: string) => void;
}> = ({ value, onChange }) => {
  const [anoAtual, setAnoAtual] = React.useState(() => {
    if (value) {
      const [ano] = value.split('-');
      return parseInt(ano);
    }
    return new Date().getFullYear();
  });

  // Sincronizar anoAtual quando value mudar externamente
  React.useEffect(() => {
    if (value) {
      const [ano] = value.split('-');
      const anoValue = parseInt(ano);
      setAnoAtual(prev => prev !== anoValue ? anoValue : prev);
    }
  }, [value]);

  const meses = [
    { num: 1, nome: 'Janeiro', abrev: 'jan' },
    { num: 2, nome: 'Fevereiro', abrev: 'fev' },
    { num: 3, nome: 'Março', abrev: 'mar' },
    { num: 4, nome: 'Abril', abrev: 'abr' },
    { num: 5, nome: 'Maio', abrev: 'mai' },
    { num: 6, nome: 'Junho', abrev: 'jun' },
    { num: 7, nome: 'Julho', abrev: 'jul' },
    { num: 8, nome: 'Agosto', abrev: 'ago' },
    { num: 9, nome: 'Setembro', abrev: 'set' },
    { num: 10, nome: 'Outubro', abrev: 'out' },
    { num: 11, nome: 'Novembro', abrev: 'nov' },
    { num: 12, nome: 'Dezembro', abrev: 'dez' },
  ];

  const mesSelecionado = value ? parseInt(value.split('-')[1]) : null;
  const anoSelecionado = value ? parseInt(value.split('-')[0]) : null;

  const textoExibido = value
    ? `${meses.find(m => m.num === mesSelecionado)?.nome || ''} de ${anoSelecionado}`
    : 'Selecione o mês e ano...';

  const handleSelecionarMes = (mes: number) => {
    const novoValor = `${anoAtual}-${String(mes).padStart(2, '0')}`;
    onChange(novoValor);
  };

  const anosDisponiveis = Array.from({ length: 10 }, (_, i) => new Date().getFullYear() - i);

  return (
    <Menu as="div" className="relative">
      {({ open, close }) => (
        <>
          <Menu.Button className="w-full px-4 py-2.5 text-left border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-purple-500 bg-white hover:bg-gray-50 transition-colors flex items-center justify-between">
            <span className={value ? 'text-gray-900' : 'text-gray-500'}>
              {textoExibido}
            </span>
            <CalendarIcon className="h-5 w-5 text-gray-400" />
          </Menu.Button>

          <Transition
            show={open}
            enter="transition ease-out duration-100"
            enterFrom="transform opacity-0 scale-95"
            enterTo="transform opacity-100 scale-100"
            leave="transition ease-in duration-75"
            leaveFrom="transform opacity-100 scale-100"
            leaveTo="transform opacity-0 scale-95"
          >
            <Menu.Items static className="absolute z-50 mt-2 w-full bg-white rounded-lg shadow-lg border border-gray-200 p-4 focus:outline-none">
              {/* Header com botão X */}
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2 flex-1">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setAnoAtual(prev => prev - 1);
                    }}
                    className="p-1 hover:bg-gray-100 rounded transition-colors"
                  >
                    <ChevronLeftIcon className="h-5 w-5 text-gray-600" />
                  </button>
                  <span className="text-lg font-semibold text-gray-900 flex-1 text-center">{anoAtual}</span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setAnoAtual(prev => prev + 1);
                    }}
                    className="p-1 hover:bg-gray-100 rounded transition-colors"
                  >
                    <ChevronRightIcon className="h-5 w-5 text-gray-600" />
                  </button>
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    close();
                  }}
                  className="ml-2 p-1 hover:bg-gray-100 rounded transition-colors"
                  title="Fechar"
                >
                  <XMarkIcon className="h-5 w-5 text-gray-500" />
                </button>
              </div>

              {/* Grid de Meses */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 mb-4">
                {meses.map((mes) => {
                  const isSelected = value === `${anoAtual}-${String(mes.num).padStart(2, '0')}`;
                  return (
                    <button
                      key={mes.num}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSelecionarMes(mes.num);
                        // Fechar automaticamente após selecionar
                        setTimeout(() => close(), 150);
                      }}
                      className={`
                        px-3 py-2 text-sm font-medium rounded-lg transition-all
                        ${isSelected
                          ? 'bg-purple-600 text-white shadow-md'
                          : 'bg-gray-50 text-gray-700 hover:bg-purple-50 hover:text-purple-700'
                        }
                      `}
                    >
                      {mes.abrev}
                    </button>
                  );
                })}
              </div>

              {/* Seleção Rápida de Ano */}
              <div className="border-t border-gray-200 pt-3">
                <p className="text-xs font-medium text-gray-500 mb-2">Anos Recentes</p>
                <div className="flex flex-wrap gap-2">
                  {anosDisponiveis.map((ano) => (
                    <button
                      key={ano}
                      onClick={(e) => {
                        e.stopPropagation();
                        setAnoAtual(ano);
                      }}
                      className={`
                        px-3 py-1.5 text-sm rounded-md transition-colors
                        ${anoAtual === ano
                          ? 'bg-purple-100 text-purple-700 font-medium'
                          : 'bg-gray-50 text-gray-700 hover:bg-gray-100'
                        }
                      `}
                    >
                      {ano}
                    </button>
                  ))}
                </div>
              </div>

              {/* Botões de Ação */}
              <div className="flex items-center justify-between gap-2 mt-4 pt-3 border-t border-gray-200">
                <div className="flex gap-2">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onChange('');
                      close();
                    }}
                    className="px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-100 rounded-md transition-colors"
                  >
                    Limpar
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      const hoje = new Date();
                      const mesAtual = hoje.getMonth() + 1;
                      const anoAtualHoje = hoje.getFullYear();
                      handleSelecionarMes(mesAtual);
                      setAnoAtual(anoAtualHoje);
                      setTimeout(() => close(), 150);
                    }}
                    className="px-3 py-1.5 text-sm text-purple-700 hover:bg-purple-50 rounded-md transition-colors font-medium"
                  >
                    Mês Atual
                  </button>
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    close();
                  }}
                  className="px-4 py-1.5 text-sm bg-purple-600 text-white hover:bg-purple-700 rounded-md transition-colors font-medium"
                >
                  OK
                </button>
              </div>
            </Menu.Items>
          </Transition>
        </>
      )}
    </Menu>
  );
};

// ─── Modal de Participação: formulário controlado ───
// Percentual e valor se auto-calculam a partir do Capital Social:
//   valor = capital × % / 100        % = valor / capital × 100
type SocioForm = {
  id: any;
  nome: string;
  cpf: string;
  percentual: string;
  valor: string;
  removido: boolean;
};

// Arredonda para 2 casas evitando o erro de ponto flutuante do JS (ex.: 1.005)
const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

// Converte o texto de um input numérico em número, aceitando vírgula decimal
const paraNumero = (texto: string): number => {
  const n = parseFloat(String(texto ?? '').replace(',', '.'));
  return isNaN(n) ? 0 : n;
};

// Formata um número para exibição no input (sem casas decimais sobrando)
const paraTextoInput = (n: number): string => (n === 0 ? '0' : String(round2(n)));

const Clientes: React.FC = () => {
  // Benefícios aparecem pelo nome de exibição (ex.: COMPETE ATACADISTA); o dado gravado é o nome oficial.
  useNomesExibicaoBeneficio();
  const { clientes, loadClientes, createCliente, updateClienteById, deleteClienteById, loading, error, clearError } = useClientes();
  const toast = useToast();

  // Função para formatar tipos de relatório
  const formatTipoRelatorio = (tipo: string): string => {
    const tiposRelatorio: Record<string, string> = {
      'CTB': 'CONTÁBIL',
      'FISE': 'FISCAL ENTRADA',
      'FPG': 'TRABALHISTA',
      'FISS': 'FISCAL SAÍDA',
    };
    return tiposRelatorio[tipo?.toUpperCase()] || tipo;
  };

  const getTipoRelatorioColor = (tipo: string): string => {
    const colors: Record<string, string> = {
      'CTB': 'bg-blue-100 text-blue-800 border-blue-200',
      'FISE': 'bg-green-100 text-green-800 border-green-200',
      'FPG': 'bg-purple-100 text-purple-800 border-purple-200',
      'FISS': 'bg-orange-100 text-orange-800 border-orange-200',
    };
    return colors[tipo?.toUpperCase()] || 'bg-gray-100 text-gray-800 border-gray-200';
  };

  const [showForm, setShowForm] = useState(false);
  const [editingCliente, setEditingCliente] = useState<Cliente | null>(null);
  const [formData, setFormData] = useState<Partial<Cliente>>({});
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [socioFiltro, setSocioFiltro] = useState<string>('');
  const [sociosOptions, setSociosOptions] = useState<string[]>([]);
  const [socioSearchInput, setSocioSearchInput] = useState<string>('');
  const [showSocioDropdown, setShowSocioDropdown] = useState(false);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [total, setTotal] = useState<number | null>(null);
  const [totalPages, setTotalPages] = useState<number | null>(null);
  // Aba Participação
  const [clientesParticipacao, setClientesParticipacao] = useState<Cliente[]>([]);
  // Aba Faturamento SCI
  const [clientesFaturamento, setClientesFaturamento] = useState<Cliente[]>([]);
  const [faturamentoData, setFaturamentoData] = useState<Map<string, { faturamento: FaturamentoAnual[]; empresas?: FaturamentoPorEmpresa[]; loading: boolean; carregado: boolean; error?: string; ultimaAtualizacao?: string | null }>>(new Map());
  const [loadingFaturamento, setLoadingFaturamento] = useState(false);
  const [searchFaturamento, setSearchFaturamento] = useState('');
  // Filtro por porte da empresa (ME, EPP, Demais...). As opções são montadas a
  // partir dos valores realmente presentes no banco — nada é fixado no código.
  const [filtroPorteFaturamento, setFiltroPorteFaturamento] = useState<string>('todos');

  // Chave usada para agrupar clientes sem porte preenchido no cadastro.
  const SEM_PORTE = '__sem_porte__';

  const normalizarPorte = (valor: any): string =>
    String(valor || '').replace(/\s+/g, ' ').trim().toUpperCase();

  /** Abreviação usual do porte; valores desconhecidos aparecem como vieram. */
  const rotularPorte = (porteNormalizado: string): string => {
    switch (porteNormalizado) {
      case 'MICRO EMPRESA':
      case 'MICROEMPRESA':
        return 'ME — Micro Empresa';
      case 'EMPRESA DE PEQUENO PORTE':
        return 'EPP — Empresa de Pequeno Porte';
      case 'DEMAIS':
        return 'Demais';
      default:
        return porteNormalizado;
    }
  };

  /**
   * Opções do filtro: só os portes que existem de fato entre os clientes
   * carregados, cada um com a contagem. Se amanhã a Receita trouxer um porte
   * novo, ele aparece sozinho aqui.
   */
  const portesDisponiveisFaturamento = useMemo(() => {
    const mapa = new Map<string, { rotulo: string; quantidade: number }>();
    for (const c of clientesFaturamento) {
      const porte = normalizarPorte((c as any).porte);
      const chave = porte || SEM_PORTE;
      const existente = mapa.get(chave);
      if (existente) {
        existente.quantidade += 1;
      } else {
        mapa.set(chave, {
          rotulo: porte ? rotularPorte(porte) : 'Sem porte informado',
          quantidade: 1,
        });
      }
    }
    return Array.from(mapa.entries())
      .map(([valor, dados]) => ({ valor, ...dados }))
      .sort((a, b) => {
        // "Sem porte informado" sempre por último
        if (a.valor === SEM_PORTE) return 1;
        if (b.valor === SEM_PORTE) return -1;
        return a.rotulo.localeCompare(b.rotulo, 'pt-BR');
      });
  }, [clientesFaturamento]);

  /** Lista da aba Faturamento SCI após busca por texto e filtro de porte. */
  const clientesFaturamentoFiltrados = useMemo(() => {
    return clientesFaturamento.filter((c) => {
      if (searchFaturamento) {
        const termLimpo = searchFaturamento.replace(/\D/g, '').toLowerCase();
        const termOriginal = searchFaturamento.toLowerCase();
        const cnpjLimpo = (c.cnpj_limpo || (c.cnpj ? c.cnpj.replace(/\D/g, '') : '')).toLowerCase();
        const razao = (c.razao_social || (c as any).nome || '').toLowerCase();
        const casa = (termLimpo && cnpjLimpo.includes(termLimpo)) || razao.includes(termOriginal);
        if (!casa) return false;
      }

      if (filtroPorteFaturamento !== 'todos') {
        const porte = normalizarPorte((c as any).porte) || SEM_PORTE;
        if (porte !== filtroPorteFaturamento) return false;
      }

      return true;
    });
  }, [clientesFaturamento, searchFaturamento, filtroPorteFaturamento]);
  const carregandoFaturamentoRef = useRef(false);
  const activeTabFaturamentoAnteriorRef = useRef<string>('');
  const anoAtualFaturamento = new Date().getFullYear();
  const anosParaBuscarFaturamento = [anoAtualFaturamento - 2, anoAtualFaturamento - 1];
  
  // Aba CNAE
  const [cnae, setCnae] = useState('');
  const [cnaesSelecionados, setCnaesSelecionados] = useState<string[]>([]); // Tags de CNAEs
  const [modoBuscaCNAEs, setModoBuscaCNAEs] = useState<'OR' | 'AND'>('OR'); // Modo para CNAEs individuais
  const [clientesCNAE, setClientesCNAE] = useState<Cliente[]>([]);
  const [loadingCNAE, setLoadingCNAE] = useState(false);
  const [buscouCNAE, setBuscouCNAE] = useState(false);
  const [gruposCNAE, setGruposCNAE] = useState<Array<{ nome: string; palavrasChave: string[]; cnaes: Array<{ codigo: string; descricao: string }> }>>([]);
  const [gruposSelecionados, setGruposSelecionados] = useState<string[]>([]);
  const [modoBuscaGrupos, setModoBuscaGrupos] = useState<'OR' | 'AND'>('OR'); // OR = qualquer um | AND = todos
  const [loadingGrupos, setLoadingGrupos] = useState(false);
  const [cnaesExpandidos, setCnaesExpandidos] = useState(false);
  const [clienteModalCNAE, setClienteModalCNAE] = useState<Cliente | null>(null);
  const [exportandoCNAE, setExportandoCNAE] = useState(false);
  const [grupoDropdownAberto, setGrupoDropdownAberto] = useState(false);

  // Modal de CNAEs e Atividades
  const [showModalCNAEAtividades, setShowModalCNAEAtividades] = useState(false);
  const [clienteModalCNAEAtividades, setClienteModalCNAEAtividades] = useState<Cliente | null>(null);
  const [filtroCNAEModal, setFiltroCNAEModal] = useState<string>('');

  // Modal Consulta Personalizada
  const [showModalConsultaPersonalizada, setShowModalConsultaPersonalizada] = useState(false);
  const [tipoConsulta, setTipoConsulta] = useState<'anual' | 'mensal' | 'personalizado'>('anual');
  const [consultaPersonalizada, setConsultaPersonalizada] = useState({
    busca: '',
    dataInicial: '',
    dataFinal: '',
    tipoFaturamento: 'detalhado' as 'detalhado' | 'consolidado',
    somarMatrizFilial: false,
    // Campos específicos para consulta anual e mensal
    anoSelecionado: '',
    mesSelecionado: '',
    anoMesSelecionado: '',
  });

  // Modal Detalhes Faturamento
  const [showModalDetalhesFaturamento, setShowModalDetalhesFaturamento] = useState(false);
  const [detalhesFaturamento, setDetalhesFaturamento] = useState<{
    cliente: Cliente | null;
    ano: number;
    dados: any[];
    loading: boolean;
  }>({
    cliente: null,
    ano: 0,
    dados: [],
    loading: false,
  });
  const [loadingConsultaPersonalizada, setLoadingConsultaPersonalizada] = useState(false);
  const [resultadoConsultaPersonalizada, setResultadoConsultaPersonalizada] = useState<any>(null);
  const [showModalResultado, setShowModalResultado] = useState(false);
  const [loadingParticipacao, setLoadingParticipacao] = useState(false);
  const [searchParticipacao, setSearchParticipacao] = useState('');
  const [conferenciaSitfAberta, setConferenciaSitfAberta] = useState(false);
  const [ordenacaoParticipacao, setOrdenacaoParticipacao] = useState<'a-z' | 'codigo-sci' | 'faltantes' | 'saida-a-confirmar' | 'sem-registro' | 'capital-zerado' | 'divergente' | 'socios-sem-doc'>('a-z');
  const [ordenacaoClientes, setOrdenacaoClientes] = useState<'a-z' | 'cnpj' | 'codigo-sci' | 'sem-cod-sci' | 'beneficio-fiscal' | 'sem-reg-trib' | 'itens-faltantes'>('a-z');
  // Filtro secundário por tipo de benefício (só na aba "Benefício Fiscal"). 'todos' = sem filtro.
  const [filtroTipoBeneficio, setFiltroTipoBeneficio] = useState<string>('todos');
  // Texto do input de "adicionar benefício" no painel de detalhes do cliente.
  const [novoBeneficioInput, setNovoBeneficioInput] = useState('');
  const [showScrollToTop, setShowScrollToTop] = useState(false);

  // Lista mestra de tipos de benefício fiscal (MAIÚSCULO, ordenado), carregada do backend.
  // Usada no dropdown de filtro por tipo e nas sugestões (datalist) ao adicionar benefício.
  const [tiposBeneficioDistintos, setTiposBeneficioDistintos] = useState<string[]>([]);
  useEffect(() => {
    (async () => {
      try {
        const tipos = await beneficiosService.listarTipos();
        const nomes = tipos
          .map((d) => String(d.nome ?? '').toUpperCase())
          .filter(Boolean)
          .sort((a, b) => a.localeCompare(b, 'pt-BR'));
        setTiposBeneficioDistintos(nomes);
      } catch (err: any) {
        toast.error(err?.response?.data?.error ?? err?.message ?? 'Erro ao carregar tipos de benefício.');
      }
    })();
  }, []);
  // const [clienteParticipacao, setClienteParticipacao] = useState<Cliente | null>(null); // Removido - usando clientesParticipacao
  // const [paymentsFilter, setPaymentsFilter] = useState<'all' | 'with' | 'without'>('all'); // Não utilizado no momento
  const [successMessage, setSuccessMessage] = useState<string>('');
  const [showSuccess, setShowSuccess] = useState(false);
  const [showError, setShowError] = useState(false);
  const [customErrorMessage, setCustomErrorMessage] = useState<string>('');
  const [copiedCnpj, setCopiedCnpj] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ cliente: Cliente | null; countdown: number }>({ cliente: null, countdown: 0 });
  const [deleteTimer, setDeleteTimer] = useState<ReturnType<typeof setTimeout> | null>(null);
  const [activeTab, setActiveTab] = useState<'clientes' | 'participacao' | 'faturamento-sci' | 'lancamentos' | 'e-bef' | 'cnae' | 'cfop' | 'cota-aprendizagem'>(() => {
    // Inicializar pela URL/localStorage para evitar 1º render na aba errada (que dispara várias requisições/toasts)
    const params = new URLSearchParams(window.location.search);
    const tabFromQuery = params.get('tab');
    const tabFromStorage = window.localStorage.getItem('clientes_active_tab');
    const tab = (tabFromQuery as any) || tabFromStorage || 'clientes';

    if (tab === 'lancamentos') return 'lancamentos';
    if (tab === 'e-bef') return 'e-bef';
    if (tab === 'participacao') return 'participacao';
    if (tab === 'cnae') return 'cnae';
    if (tab === 'cfop') return 'cfop';
    if (tab === 'cota-aprendizagem') return 'cota-aprendizagem';
    return 'clientes';
  });
  const [hostLancamentos, setHostLancamentos] = useState<any[]>([]);
  const [hostLoading, setHostLoading] = useState(false);
  const [hostError, setHostError] = useState<string | null>(null);
  const [showManualFilters, setShowManualFilters] = useState(false);
  const [manualDataIni, setManualDataIni] = useState<string>('');
  const [manualDataFim, setManualDataFim] = useState<string>('');
  const [importandoReceita, setImportandoReceita] = useState(false);
  // Filtro Ativo/Inativo da carteira. Default 'ativos': cliente que saiu não
  // polui o dia a dia, mas continua na base (inativar nunca exclui nada).
  const [filtroAtivo, setFiltroAtivo] = useState<'ativos' | 'inativos' | 'todos'>('ativos');
  // Filtro por regime tributário (checkboxes). Nenhum marcado = sem filtro.
  const [filtroRegime, setFiltroRegime] = useState<Array<'simples' | 'presumido' | 'real'>>([]);
  const filtroRegimeParam = filtroRegime.length > 0 ? filtroRegime.join(',') : undefined;
  const [filtroRegimeAberto, setFiltroRegimeAberto] = useState(false);
  const filtroRegimeRef = useRef<HTMLDivElement>(null);
  // Fecha o painel do filtro de regime ao clicar fora ou apertar Esc.
  useEffect(() => {
    if (!filtroRegimeAberto) return;
    const aoClicarFora = (e: MouseEvent) => {
      if (filtroRegimeRef.current && !filtroRegimeRef.current.contains(e.target as Node)) {
        setFiltroRegimeAberto(false);
      }
    };
    const aoApertarTecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFiltroRegimeAberto(false);
    };
    document.addEventListener('mousedown', aoClicarFora);
    document.addEventListener('keydown', aoApertarTecla);
    return () => {
      document.removeEventListener('mousedown', aoClicarFora);
      document.removeEventListener('keydown', aoApertarTecla);
    };
  }, [filtroRegimeAberto]);
  const [alterandoAtivoId, setAlterandoAtivoId] = useState<string | null>(null);
  // Sincronização de status com o OneClick (leitura lá, gravação só aqui)
  const [showStatusOneClickModal, setShowStatusOneClickModal] = useState(false);
  const [statusOneClickPreview, setStatusOneClickPreview] = useState<any>(null);
  const [statusOneClickLoading, setStatusOneClickLoading] = useState(false);
  const [statusOneClickAplicando, setStatusOneClickAplicando] = useState(false);
  const [statusOneClickSelecionados, setStatusOneClickSelecionados] = useState<Set<string>>(new Set());
  const [sincronizandoOneClick, setSincronizandoOneClick] = useState(false);
  const [showOneClickModal, setShowOneClickModal] = useState(false);
  const [oneClickPreview, setOneClickPreview] = useState<any[]>([]);
  const [oneClickSelected, setOneClickSelected] = useState<Set<number>>(new Set());
  const [oneClickLoading, setOneClickLoading] = useState(false);
  const [oneClickConfirm, setOneClickConfirm] = useState(false);
  const [oneClickSearch, setOneClickSearch] = useState('');
  const [oneClickFiltro, setOneClickFiltro] = useState<'todos' | 'novos' | 'cadastrados'>('novos');
  // Status do túnel SSH do OneClick (null = ainda não verificado)
  const [oneClickTunnelAtivo, setOneClickTunnelAtivo] = useState<boolean | null>(null);

  // Consulta o status do túnel do OneClick (para o indicador ao lado do botão).
  const refreshOneClickTunnel = async () => {
    try {
      const res = await clientesService.oneClickStatus();
      setOneClickTunnelAtivo(res?.success ? !!res.data?.active : false);
    } catch {
      setOneClickTunnelAtivo(false);
    }
  };

  // Verifica o túnel ao montar e a cada 30s.
  useEffect(() => {
    refreshOneClickTunnel();
    const id = setInterval(refreshOneClickTunnel, 30_000);
    return () => clearInterval(id);
  }, []);

  /**
   * As duas ações do OneClick moram no mesmo botão.
   *
   * Eram dois botões lado a lado — "OneClick" e "Status OneClick" — e o segundo
   * parecia uma integração à parte, quando é a mesma fonte: um traz quem entrou
   * na carteira, o outro espelha quem saiu. Agora o botão principal mantém a
   * importação (o caminho mais usado, sem clique a mais) e o menu ao lado reúne
   * as duas, deixando a relação explícita.
   */
  const [oneClickMenuAberto, setOneClickMenuAberto] = useState(false);

  // Mesmo padrão do dropdown de grupos: marcador de classe + closest.
  useEffect(() => {
    if (!oneClickMenuAberto) return;
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (!target.closest('.oneclick-menu-container')) setOneClickMenuAberto(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [oneClickMenuAberto]);

  /** Importar da carteira: preview do OneClick → seleção → gravação aqui. */
  const abrirImportacaoOneClick = async () => {
    setOneClickMenuAberto(false);
    try {
      setOneClickLoading(true);
      setShowOneClickModal(true);
      setOneClickSearch('');
      setOneClickFiltro('novos');
      const res = await clientesService.previewOneClick();
      if (res.success) {
        setOneClickPreview(res.data || []);
        // Pré-selecionar apenas os que NÃO existem ainda
        const novos = (res.data || []).filter((c: any) => !c.ja_existe);
        setOneClickSelected(new Set(novos.map((c: any) => c.id)));
      } else {
        toast.error(res.error || 'Erro ao buscar clientes do OneClick');
        setShowOneClickModal(false);
      }
    } catch (err: any) {
      toast.error(err.message || 'Erro ao conectar com OneClick');
      setShowOneClickModal(false);
    } finally {
      setOneClickLoading(false);
      refreshOneClickTunnel(); // o preview pode ter subido o túnel
    }
  };

  /**
   * Status Ativo/Inativo: lê o OneClick e inativa AQUI quem saiu de lá.
   * Só leitura no OneClick; nada é excluído no DCTF.
   */
  const abrirStatusOneClick = async () => {
    setOneClickMenuAberto(false);
    try {
      setStatusOneClickLoading(true);
      setShowStatusOneClickModal(true);
      setStatusOneClickPreview(null);
      const res = await clientesService.previewStatusOneClick();
      if (res?.success) {
        setStatusOneClickPreview(res.data);
        // Pré-selecionar tudo: o padrão é espelhar o OneClick.
        const ids = [
          ...(res.data?.inativar || []).map((c: any) => c.id),
          ...(res.data?.reativar || []).map((c: any) => c.id),
        ];
        setStatusOneClickSelecionados(new Set(ids));
      } else {
        toast.error(res?.error || 'Erro ao comparar status com o OneClick');
        setShowStatusOneClickModal(false);
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.error || err?.message || 'Erro ao conectar com OneClick');
      setShowStatusOneClickModal(false);
    } finally {
      setStatusOneClickLoading(false);
      refreshOneClickTunnel();
    }
  };

  // ── Acessórias (mesmo fluxo do OneClick: preview → seleção → importar) ──
  const [sincronizandoAcessorias, setSincronizandoAcessorias] = useState(false);
  const [showAcessoriasModal, setShowAcessoriasModal] = useState(false);
  const [acessoriasPreview, setAcessoriasPreview] = useState<any[]>([]);
  const [acessoriasSelected, setAcessoriasSelected] = useState<Set<string>>(new Set());
  const [acessoriasLoading, setAcessoriasLoading] = useState(false);
  const [acessoriasConfirm, setAcessoriasConfirm] = useState(false);
  const [acessoriasSearch, setAcessoriasSearch] = useState('');
  const [acessoriasFiltro, setAcessoriasFiltro] = useState<'todos' | 'novos' | 'cadastrados'>('novos');
  // Status da API (null = ainda não verificado). Sem túnel aqui: é REST com token.
  const [acessoriasAtiva, setAcessoriasAtiva] = useState<boolean | null>(null);

  const refreshAcessoriasStatus = async () => {
    try {
      const res = await clientesService.acessoriasStatus();
      setAcessoriasAtiva(res?.success ? !!res.data?.ativa : false);
    } catch {
      setAcessoriasAtiva(false);
    }
  };

  // Verifica a API ao montar e a cada 5min (a sondagem gasta 1 req do limite de 100/min).
  useEffect(() => {
    refreshAcessoriasStatus();
    const id = setInterval(refreshAcessoriasStatus, 300_000);
    return () => clearInterval(id);
  }, []);

  // Lista visível do modal da Acessórias (filtro + busca + ordenação), reaproveitada
  // pelo botão "marcar/desmarcar visíveis" e pela tabela.
  const acessoriasVisiveis = acessoriasPreview
    .filter(c => {
      if (acessoriasFiltro === 'novos') return !c.ja_existe;
      if (acessoriasFiltro === 'cadastrados') return c.ja_existe;
      return true;
    })
    .filter(c => {
      const t = acessoriasSearch.toLowerCase();
      if (!t) return true;
      return (c.razao_social || '').toLowerCase().includes(t)
        || (c.fantasia || '').toLowerCase().includes(t)
        || (c.cnpj || '').includes(t);
    })
    .sort((a, b) => {
      if (a.ja_existe !== b.ja_existe) return a.ja_existe ? 1 : -1;
      return (a.razao_social || '').localeCompare(b.razao_social || '');
    });

  const abrirModalAcessorias = async () => {
    try {
      setAcessoriasLoading(true);
      setShowAcessoriasModal(true);
      setAcessoriasSearch('');
      setAcessoriasFiltro('novos');
      const res = await clientesService.previewAcessorias();
      if (res.success) {
        setAcessoriasPreview(res.data || []);
        // Pré-selecionar apenas as que ainda não existem no DCTF
        const novas = (res.data || []).filter((c: any) => !c.ja_existe);
        setAcessoriasSelected(new Set(novas.map((c: any) => String(c.id))));
      } else {
        toast.error(res.error || 'Erro ao buscar empresas da Acessórias');
        setShowAcessoriasModal(false);
      }
    } catch (err: any) {
      toast.error(err.message || 'Erro ao conectar com a Acessórias');
      setShowAcessoriasModal(false);
    } finally {
      setAcessoriasLoading(false);
      refreshAcessoriasStatus();
    }
  };
  const [mostrarCadastroCompleto, setMostrarCadastroCompleto] = useState(false);
  const [mostrarAtividadesSecundarias, setMostrarAtividadesSecundarias] = useState(false);
  // const [ultimaImportacaoMeta, setUltimaImportacaoMeta] = useState<any>(null); // Não utilizado no momento
  const [visualizandoCliente, setVisualizandoCliente] = useState<Cliente | null>(null);
  const [atualizandoCliente, setAtualizandoCliente] = useState(false);
  const [sociosRefreshKey, setSociosRefreshKey] = useState(0);
  const [atualizandoSocios, setAtualizandoSocios] = useState<string | null>(null); // ID do cliente sendo atualizado
  const [confirmandoSaidaSocioId, setConfirmandoSaidaSocioId] = useState<string | null>(null);

  // Exclui um sócio que não consta mais no cartão CNPJ, depois de o usuário confirmar.
  const confirmarSaidaSocio = async (cliente: Cliente, socio: any) => {
    if (!cliente.id || !socio?.id) return;
    const ok = window.confirm(
      `Confirmar a saída de ${socio.nome || 'este sócio'} do quadro societário de ` +
      `${cliente.razao_social || cliente.nome || 'esta empresa'}?\n\n` +
      'O registro do sócio (CPF, participação e valor) será excluído e não dá para desfazer.'
    );
    if (!ok) return;
    setConfirmandoSaidaSocioId(socio.id);
    try {
      const resp = await clientesService.confirmarSaidaSocio(cliente.id, socio.id);
      if (!resp?.success) throw new Error(resp?.error || 'Falha ao excluir o sócio');
      const semOSocio = (c: Cliente) =>
        c.id === cliente.id ? { ...c, socios: (c.socios || []).filter((s: any) => s.id !== socio.id) } : c;
      setClientesParticipacao(prev => prev.map(semOSocio));
      toast.success(`${socio.nome || 'Sócio'} excluído do quadro societário.`);
    } catch (error: any) {
      toast.error(error?.response?.data?.error || error?.message || 'Erro ao confirmar saída do sócio');
    } finally {
      setConfirmandoSaidaSocioId(null);
    }
  };
  const [atualizandoCodigoSCI, setAtualizandoCodigoSCI] = useState(false);
 // ID do cliente sendo recalculado
  const [uploadingPdf, setUploadingPdf] = useState(false); // Estado para upload de PDF
  // Estados para modal de regime tributário
  const [showRegimeModal, setShowRegimeModal] = useState(false);
  const [regimeSelecionado, setRegimeSelecionado] = useState<string>('');
  const [clienteParaRegime, setClienteParaRegime] = useState<Cliente | null>(null);
  const [salvandoRegime, setSalvandoRegime] = useState(false);
  // Estados para modal de exportação
  const [showExportModal, setShowExportModal] = useState(false);
  // Estados para modal de edição manual de participação
  // Última consulta da Situação Fiscal por cliente (vem do painel da participação, ao vivo).
  const [consultaSitfPorCliente, setConsultaSitfPorCliente] = useState<Record<string, string | null>>({});
  // Depois de gravar a participação pela Situação Fiscal: recarrega só os clientes alterados.
  const recarregarClientesParticipacao = async (ids: string[]) => {
    for (const id of ids) {
      try {
        const atualizado = await clientesService.getById(id);
        if (atualizado?.id) setClientesParticipacao((prev) => prev.map((c) => (c.id === id ? atualizado : c)));
      } catch (e) {
        console.warn('[Clientes] Não foi possível recarregar o cliente', id, e);
      }
    }
  };

  const [showModalEdicaoParticipacao, setShowModalEdicaoParticipacao] = useState(false);
  const [clienteEditandoParticipacao, setClienteEditandoParticipacao] = useState<Cliente | null>(null);
  const [editandoParticipacao, setEditandoParticipacao] = useState(false);
  // Formulário controlado do modal de participação (auto-cálculo % <-> valor e remoção de sócios)
  const [formCapitalSocial, setFormCapitalSocial] = useState<string>('');
  const [formSocios, setFormSocios] = useState<SocioForm[]>([]);
  const navigate = useNavigate();
  const location = useLocation();
  
  // Refs para evitar múltiplas execuções simultâneas
  const carregandoParticipacaoRef = useRef(false);
  const toastInfoRef = useRef<string | null>(null);
  const toastRateLimitParticipacaoRef = useRef(false);
  const cancelarCarregamentoRef = useRef(false);
  const jaTentouCarregarRef = useRef(false); // Rastrear se já tentou carregar nesta sessão
  const activeTabAnteriorRef = useRef<string>(''); // Rastrear aba anterior
  const atualizandoSociosIdRef = useRef<string | null>(null); // Ref para rastrear qual cliente está sendo atualizado
  const fileInputRef = useRef<HTMLInputElement>(null); // Ref para input de arquivo

  // ─── Modal de Participação: carregar o cliente no formulário ao abrir ───
  useEffect(() => {
    if (!showModalEdicaoParticipacao || !clienteEditandoParticipacao) {
      setFormCapitalSocial('');
      setFormSocios([]);
      return;
    }

    setFormCapitalSocial(String(clienteEditandoParticipacao.capital_social ?? 0));
    setFormSocios(
      ((clienteEditandoParticipacao as any).socios || []).map((socio: any) => ({
        id: socio.id,
        nome: socio.nome || 'Sem nome',
        cpf: socio.cpf || '',
        percentual:
          socio.participacao_percentual !== null && socio.participacao_percentual !== undefined
            ? paraTextoInput(parseFloat(String(socio.participacao_percentual)))
            : '0',
        valor:
          socio.participacao_valor !== null && socio.participacao_valor !== undefined
            ? paraTextoInput(parseFloat(String(socio.participacao_valor)))
            : '0',
        removido: false,
      }))
    );
  }, [showModalEdicaoParticipacao, clienteEditandoParticipacao]);

  // Capital Social atual do formulário (base dos cálculos)
  const capitalSocialForm = paraNumero(formCapitalSocial);

  // Digitou a porcentagem → recalcula o valor
  const handleParticipacaoPercentualChange = (socioId: any, texto: string) => {
    setFormSocios(prev =>
      prev.map(s =>
        s.id !== socioId
          ? s
          : {
              ...s,
              percentual: texto,
              valor:
                capitalSocialForm > 0
                  ? paraTextoInput((capitalSocialForm * paraNumero(texto)) / 100)
                  : s.valor,
            }
      )
    );
  };

  // Digitou o valor → recalcula a porcentagem
  const handleParticipacaoValorChange = (socioId: any, texto: string) => {
    setFormSocios(prev =>
      prev.map(s =>
        s.id !== socioId
          ? s
          : {
              ...s,
              valor: texto,
              percentual:
                capitalSocialForm > 0
                  ? paraTextoInput((paraNumero(texto) / capitalSocialForm) * 100)
                  : s.percentual,
            }
      )
    );
  };

  // Reaplica valor = capital × % / 100 em todos os sócios ativos
  const recalcularTodosValores = () => {
    if (capitalSocialForm <= 0) {
      toast.error('Informe o Capital Social antes de recalcular');
      return;
    }
    setFormSocios(prev =>
      prev.map(s =>
        s.removido
          ? s
          : { ...s, valor: paraTextoInput((capitalSocialForm * paraNumero(s.percentual)) / 100) }
      )
    );
    toast.success('Valores recalculados a partir do Capital Social');
  };

  // Marca/desmarca um sócio para remoção (efetivada só ao Concluir)
  const alternarRemocaoSocio = (socioId: any) => {
    setFormSocios(prev => prev.map(s => (s.id === socioId ? { ...s, removido: !s.removido } : s)));
  };

  // Totais dos sócios que permanecem
  const sociosAtivosForm = formSocios.filter(s => !s.removido);
  const totalPercentualForm = round2(
    sociosAtivosForm.reduce((soma, s) => soma + paraNumero(s.percentual), 0)
  );
  const totalValorForm = round2(sociosAtivosForm.reduce((soma, s) => soma + paraNumero(s.valor), 0));
  const totalPercentualOk = Math.abs(totalPercentualForm - 100) < 0.01;
  const qtdSociosRemovidos = formSocios.length - sociosAtivosForm.length;

  // Função para formatar CPF ou CNPJ
  const formatarCpfCnpj = (valor: string | null | undefined): string => {
    if (!valor) return '-';
    
    // Remover formatação existente (pontos, traços, barras)
    const limpo = valor.replace(/\D/g, '');
    
    // CPF: 11 dígitos → 000.000.000-00
    if (limpo.length === 11) {
      return limpo.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
    }
    
    // CNPJ: 14 dígitos → 00.000.000/0000-00
    if (limpo.length === 14) {
      return limpo.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
    }
    
    // Se não for CPF nem CNPJ, retornar o valor original
    return valor;
  };

  // Funções para CNAE
  const aplicarMascaraCNAE = (valor: string): string => {
    const numeros = valor.replace(/\D/g, '');
    if (numeros.length <= 4) {
      return numeros;
    } else if (numeros.length <= 5) {
      return `${numeros.slice(0, 4)}-${numeros.slice(4)}`;
    } else {
      return `${numeros.slice(0, 4)}-${numeros.slice(4, 5)}/${numeros.slice(5, 7)}`;
    }
  };

  const limparCNAE = (valor: string): string => {
    return valor.replace(/\D/g, '');
  };

  const formatarCNAE = (cnae: string | undefined): string => {
    if (!cnae) return '';
    const limpo = String(cnae).replace(/\D/g, '');
    if (limpo.length < 5) return cnae;
    return limpo.replace(/^(\d{4})(\d{1})(\d{2})$/, '$1-$2/$3');
  };

  const handleBuscarCNAE = async () => {
    // Adicionar CNAE do input às tags se houver
    if (cnae.trim()) {
      adicionarCNAETag();
      // Aguardar um tick para o estado atualizar
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    
    // Pegar CNAEs após possível adição
    const cnaesParaBuscar = cnae.trim() && !cnaesSelecionados.includes(cnae.trim()) 
      ? [...cnaesSelecionados, cnae.trim()] 
      : cnaesSelecionados;
    
    if (cnaesParaBuscar.length === 0) {
      toast.error('Por favor, adicione pelo menos um código CNAE');
      return;
    }

    setLoadingCNAE(true);
    setBuscouCNAE(true);

    try {
      // Usar API combinada com CNAEs e modo OR/AND
      const response = await clientesService.buscarPorMultiplosCNAEsEGrupos({
        cnaes: cnaesParaBuscar.map(c => c.replace(/[.\-\/]/g, '')),
        grupos: [],
        mode: modoBuscaCNAEs
      });
      
      if (response.success && response.data) {
        setClientesCNAE(Array.isArray(response.data) ? response.data : []);
        if (response.total === 0) {
          const modoTexto = modoBuscaCNAEs === 'OR' ? 'qualquer um dos' : 'todos os';
          toast.info(`Nenhum cliente encontrado com ${modoTexto} CNAEs selecionados`);
        } else {
          const cnaesText = cnaesParaBuscar.length > 1 
            ? `${cnaesParaBuscar.length} CNAEs` 
            : `CNAE ${cnaesParaBuscar[0]}`;
          const modoTexto = modoBuscaCNAEs === 'OR' ? 'com qualquer um dos' : 'com todos os';
          toast.success(`${response.total} cliente(s) encontrado(s) ${modoTexto} ${cnaesText}`);
        }
      } else {
        setClientesCNAE([]);
        toast.error(response.error || 'Erro ao buscar clientes');
      }
    } catch (error: any) {
      console.error('Erro ao buscar por CNAEs:', error);
      setClientesCNAE([]);
      toast.error('Erro ao buscar clientes por CNAE');
    } finally {
      setLoadingCNAE(false);
    }
  };

  const handleCnaeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const valor = e.target.value;
    const cnaeFormatado = aplicarMascaraCNAE(valor);
    setCnae(cnaeFormatado);
  };

  // Adicionar CNAE como tag
  const adicionarCNAETag = () => {
    if (!cnae.trim()) return;
    
    const cnaeLimpo = cnae.replace(/[.\-\/]/g, '');
    if (cnaeLimpo.length < 2) {
      toast.error('CNAE deve ter pelo menos 2 dígitos');
      return;
    }
    
    // Evitar duplicatas
    if (cnaesSelecionados.includes(cnae.trim())) {
      toast.info('Este CNAE já foi adicionado');
      setCnae('');
      return;
    }
    
    setCnaesSelecionados(prev => [...prev, cnae.trim()]);
    setCnae('');
    setGruposSelecionados([]); // Limpar grupos quando adicionar CNAE
  };

  // Remover CNAE tag
  const removerCNAETag = (cnaeParaRemover: string) => {
    setCnaesSelecionados(prev => prev.filter(c => c !== cnaeParaRemover));
  };

  // Handler para teclas no input de CNAE
  const handleCnaeKeyPress = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === 'Tab' || e.key === ',') {
      e.preventDefault();
      adicionarCNAETag();
    }
  };

  const handleBuscarPorGrupo = async () => {
    if (gruposSelecionados.length === 0) {
      toast.error('Por favor, selecione pelo menos um grupo');
      return;
    }

    // Fechar o dropdown ao buscar
    setGrupoDropdownAberto(false);

    setLoadingCNAE(true);
    setBuscouCNAE(true);
    setCnae(''); // Limpar campo CNAE quando buscar por grupo

    try {
      const response = await clientesService.buscarPorMultiplosCNAEsEGrupos({
        cnaes: [],
        grupos: gruposSelecionados,
        mode: modoBuscaGrupos
      });
      
      if (response.success && response.data) {
        setClientesCNAE(Array.isArray(response.data) ? response.data : []);
        if (response.total === 0) {
          const modoTexto = modoBuscaGrupos === 'OR' ? 'qualquer um dos' : 'todos os';
          toast.info(`Nenhum cliente encontrado com CNAEs de ${modoTexto} grupos selecionados`);
        } else {
          const gruposText = gruposSelecionados.length > 1 
            ? `${gruposSelecionados.length} grupos` 
            : `grupo "${gruposSelecionados[0]}"`;
          const modoTexto = modoBuscaGrupos === 'OR' ? 'em qualquer um dos' : 'em todos os';
          toast.success(`${response.total} cliente(s) encontrado(s) ${modoTexto} ${gruposText}`);
        }
      } else {
        setClientesCNAE([]);
        toast.error(response.error || 'Erro ao buscar clientes');
      }
    } catch (error: any) {
      console.error('Erro ao buscar por grupos CNAE:', error);
      setClientesCNAE([]);
      toast.error('Erro ao buscar clientes por grupos CNAE');
    } finally {
      setLoadingCNAE(false);
    }
  };

  const handleGrupoChange = (grupo: string) => {
    setGruposSelecionados(prev => {
      if (prev.includes(grupo)) {
        return prev.filter(g => g !== grupo);
      } else {
        return [...prev, grupo];
      }
    });
    // Não limpar resultados nem fechar dropdown - permite seleção múltipla
  };

  // Carregar grupos quando abrir a aba CNAE
  useEffect(() => {
    if (activeTab === 'cnae' && gruposCNAE.length === 0 && !loadingGrupos) {
      const carregarGrupos = async () => {
        setLoadingGrupos(true);
        try {
          const response = await clientesService.buscarGruposCNAE();
          if (response.success && response.data) {
            setGruposCNAE(Array.isArray(response.data) ? response.data : []);
          }
        } catch (error) {
          console.error('Erro ao carregar grupos CNAE:', error);
          toast.error('Erro ao carregar grupos de CNAE');
        } finally {
          setLoadingGrupos(false);
        }
      };
      carregarGrupos();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // Fechar dropdown ao clicar fora ou no botão "Buscar"
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (grupoDropdownAberto && !target.closest('.grupo-dropdown-container')) {
        setGrupoDropdownAberto(false);
      }
    };

    if (grupoDropdownAberto) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => {
        document.removeEventListener('mousedown', handleClickOutside);
      };
    }
  }, [grupoDropdownAberto]);

  // Função para exportar resultados da busca CNAE
  const handleExportarCNAE = async () => {
    if (exportandoCNAE || clientesCNAE.length === 0) return;
    
    setExportandoCNAE(true);
    try {
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Clientes CNAE', {
        views: [{ 
          state: 'frozen', 
          ySplit: 1,
          showGridLines: false
        }],
      });

      // Calcular número máximo de atividades secundárias
      let maxAtividadesSecundarias = 0;
      clientesCNAE.forEach((cliente) => {
        let atividadesSecundarias: any[] = [];
        try {
          const valor = (cliente as any).atividades_secundarias;
          if (typeof valor === 'string') {
            atividadesSecundarias = JSON.parse(valor);
          } else if (Array.isArray(valor)) {
            atividadesSecundarias = valor;
          }
        } catch {
          // Ignorar erros de parsing
        }
        if (atividadesSecundarias.length > maxAtividadesSecundarias) {
          maxAtividadesSecundarias = atividadesSecundarias.length;
        }
      });

      // Cabeçalhos - CÓDIGO SCI como primeira coluna
      const headers = [
        'CÓDIGO SCI',
        'CNPJ',
        'RAZÃO SOCIAL',
        'NOME FANTASIA',
        'E-MAIL',
        'TELEFONE',
        'ENDEREÇO',
        'REGIME TRIBUTÁRIO',
        'BENEFÍCIOS FISCAIS',
        'CNAE PRINCIPAL',
        'DESCRIÇÃO CNAE PRINCIPAL',
        'QUANTIDADE ATIVIDADES SECUNDÁRIAS',
      ];

      // Adicionar colunas dinâmicas para cada atividade secundária
      for (let i = 1; i <= maxAtividadesSecundarias; i++) {
        headers.push(`ATIVIDADE SECUNDÁRIA ${i}`);
      }

      // Adicionar cabeçalhos na linha 1
      const headerRow = sheet.addRow(headers);
      headerRow.height = 30;
      headerRow.eachCell((cell) => {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FF9333EA' }, // Roxo
        };
        cell.font = {
          bold: true,
          color: { argb: 'FFFFFFFF' },
          size: 12,
        };
        cell.alignment = {
          vertical: 'middle',
          horizontal: 'center',
          wrapText: false,
        };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFD1D5DB' } },
          left: { style: 'thin', color: { argb: 'FFD1D5DB' } },
          bottom: { style: 'thin', color: { argb: 'FFD1D5DB' } },
          right: { style: 'thin', color: { argb: 'FFD1D5DB' } },
        };
      });

      // Processar dados
      const dataRows: any[][] = [];
      
      clientesCNAE.forEach((cliente) => {
        // Processar atividades secundárias
        let atividadesSecundarias: any[] = [];
        try {
          const valor = (cliente as any).atividades_secundarias;
          if (typeof valor === 'string') {
            atividadesSecundarias = JSON.parse(valor);
          } else if (Array.isArray(valor)) {
            atividadesSecundarias = valor;
          }
        } catch {
          // Ignorar erros de parsing
        }

        // Formatar cada atividade secundária individualmente
        const atividadesFormatadas: string[] = [];
        atividadesSecundarias.forEach((atividade: any) => {
          const codigo = formatarCNAE(atividade.code || atividade.codigo || '');
          const descricao = atividade.text || atividade.descricao || atividade.texto || '';
          atividadesFormatadas.push(`${codigo} - ${descricao}`);
        });

        const cnaePrincipal = formatarCNAE((cliente as any).atividade_principal_code);
        const cnaePrincipalText = (cliente as any).atividade_principal_text || '';

        // Construir linha: CÓDIGO SCI como primeira coluna
        const row: any[] = [
          (cliente as any).codigo_sci || '-',
          formatarCpfCnpj(cliente.cnpj_limpo || (cliente as any).cnpj),
          displayUppercase(cliente.razao_social || cliente.nome, 'N/A'),
          displayUppercase((cliente as any).fantasia, '-'),
          displayUppercase((cliente as any).email, '-'),
          displayUppercase((cliente as any).telefone, '-'),
          displayUppercase((cliente as any).endereco, '-'),
          displayUppercase((cliente as any).regime_tributario, '-'),
          displayUppercase(exibirBeneficios((cliente as any).beneficios_fiscais), '-'),
          cnaePrincipal || '-',
          cnaePrincipalText || '-',
          atividadesSecundarias.length || 0,
        ];

        // Adicionar cada atividade secundária em uma coluna separada
        for (let i = 0; i < maxAtividadesSecundarias; i++) {
          row.push(atividadesFormatadas[i] || '-');
        }

        dataRows.push(row);
      });

      // Adicionar dados
      dataRows.forEach((row) => {
        const dataRow = sheet.addRow(row);
        dataRow.height = 20;
        dataRow.eachCell((cell, colNumber) => {
          // Colunas centralizadas:
          // - CÓDIGO SCI = coluna 1
          // - REGIME TRIBUTÁRIO = coluna 8
          // - QUANTIDADE ATIVIDADES SECUNDÁRIAS = coluna 12
          const isCentralizado = colNumber === 1 || colNumber === 8 || colNumber === 12;
          // Colunas de atividades secundárias começam após QUANTIDADE ATIVIDADES SECUNDÁRIAS (coluna 13)
          const isAtividadeSecundaria = colNumber > 12;
          
          cell.alignment = {
            vertical: 'middle',
            horizontal: isCentralizado ? 'center' : 'left',
            wrapText: false,
          };
          cell.border = {
            top: { style: 'thin', color: { argb: 'FFE5E7EB' } },
            left: { style: 'thin', color: { argb: 'FFE5E7EB' } },
            bottom: { style: 'thin', color: { argb: 'FFE5E7EB' } },
            right: { style: 'thin', color: { argb: 'FFE5E7EB' } },
          };
        });
      });

      // Ajustar largura das colunas
      const columnWidths: { width: number }[] = [
        { width: 15 }, // CÓDIGO SCI (primeira coluna, centralizado)
        { width: 18 }, // CNPJ
        { width: 40 }, // RAZÃO SOCIAL
        { width: 30 }, // NOME FANTASIA
        { width: 30 }, // E-MAIL
        { width: 18 }, // TELEFONE
        { width: 50 }, // ENDEREÇO
        { width: 20 }, // REGIME TRIBUTÁRIO (centralizado)
        { width: 30 }, // BENEFÍCIOS FISCAIS
        { width: 15 }, // CNAE PRINCIPAL
        { width: 50 }, // DESCRIÇÃO CNAE PRINCIPAL
        { width: 20 }, // QUANTIDADE ATIVIDADES SECUNDÁRIAS (centralizado)
      ];

      // Adicionar largura para cada coluna de atividade secundária
      for (let i = 0; i < maxAtividadesSecundarias; i++) {
        columnWidths.push({ width: 50 }); // ATIVIDADE SECUNDÁRIA N
      }

      sheet.columns = columnWidths;

      // Gerar arquivo
      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const dataExportacao = new Date().toISOString().split('T')[0];
      const nomeArquivo = gruposSelecionados.length > 0
        ? `cnae_${gruposSelecionados.join('_').replace(/\s+/g, '_').toLowerCase()}_${dataExportacao}.xlsx`
        : cnae
          ? `cnae_${cnae.replace(/\D/g, '')}_${dataExportacao}.xlsx`
          : `cnae_busca_${dataExportacao}.xlsx`;
      link.download = nomeArquivo;
      document.body.appendChild(link);
      link.click();
      // Aguardar um pouco antes de remover para garantir que o download iniciou
      setTimeout(() => {
        if (link && link.parentNode) {
          link.parentNode.removeChild(link);
        }
        window.URL.revokeObjectURL(url);
      }, 100);
      
      toast.success(`Planilha exportada com sucesso! ${clientesCNAE.length} cliente(s) exportado(s).`);
    } catch (error: any) {
      console.error('Erro ao exportar CNAE:', error);
      toast.error('Erro ao exportar dados: ' + (error.message || 'Erro desconhecido'));
    } finally {
      setExportandoCNAE(false);
    }
  };

  // Função para mudar de aba e atualizar URL (preserva cnpj/contexto ao trocar de aba)
  const handleTabChange = (tab: 'clientes' | 'participacao' | 'faturamento-sci' | 'lancamentos' | 'e-bef' | 'cnae' | 'cfop' | 'cota-aprendizagem') => {
    setActiveTab(tab);
    const params = new URLSearchParams(location.search);
    if (tab === 'clientes') {
      params.delete('tab');
    } else {
      params.set('tab', tab);
    }
    // Preservar CNPJ do campo Buscar Cliente na URL ao ir para CFOP (e outras abas que usam contexto)
    const campoBusca = tab === 'faturamento-sci' ? searchFaturamento : search;
    const cnpjLimpo = (campoBusca || '').replace(/\D/g, '');
    if (cnpjLimpo.length === 14) {
      params.set('cnpj', cnpjLimpo);
    }
    navigate({ search: params.toString() }, { replace: true });
    localStorage.setItem('clientes_active_tab', tab);
  };

  const limparForm = () => {
    setShowForm(false);
    setEditingCliente(null);
    setFormData({});
    setMostrarCadastroCompleto(false);
    // setUltimaImportacaoMeta(null); // Não utilizado no momento
  };

  // Funções para upload de PDF da Situação Fiscal
  const handleUploadClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validar tipo de arquivo
    if (file.type !== 'application/pdf') {
      toast.error('Apenas arquivos PDF são permitidos');
      return;
    }

    // Validar tamanho (10MB)
    if (file.size > 10 * 1024 * 1024) {
      toast.error('O arquivo deve ter no máximo 10MB');
      return;
    }

    setUploadingPdf(true);

    try {
      const formData = new FormData();
      formData.append('pdf', file);
      // CNPJ será extraído automaticamente do PDF

      toast.info('Enviando PDF e processando com Python...', 5000);

      const res = await fetch('/api/situacao-fiscal/upload-pdf', {
        method: 'POST',
        body: formData,
      });

      const body = await res.json();

      if (!res.ok) {
        throw new Error(body.error || `Erro HTTP ${res.status}`);
      }

      toast.success(body.message || `PDF processado com sucesso. ${body.data?.sociosExtraidos || 0} sócio(s) extraído(s).`, 5000);

      // Recarregar lista de clientes para Participação após sucesso
      if (activeTab === 'participacao') {
        setTimeout(() => {
          loadClientes();
        }, 1000);
      }

      // Limpar campos
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    } catch (error: any) {
      console.error('[Upload PDF] Erro:', error);
      toast.error(error.message || 'Erro ao processar PDF. Verifique se Python e pdfplumber estão instalados.');
    } finally {
      setUploadingPdf(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  // Detectar tab na query string ao entrar/alterar URL.
  // Sem tab na URL (ex.: clicar em "Clientes" no menu) → sempre Cadastro por padrão.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const tabFromQuery = params.get('tab');

    const tab = (tabFromQuery as any) || 'clientes';
    if (tab === 'lancamentos') setActiveTab('lancamentos');
    else if (tab === 'e-bef') setActiveTab('e-bef');
    else if (tab === 'participacao') setActiveTab('participacao');
    else if (tab === 'faturamento-sci') setActiveTab('faturamento-sci');
    else if (tab === 'cnae') setActiveTab('cnae');
    else if (tab === 'cfop') setActiveTab('cfop');
    else if (tab === 'cota-aprendizagem') setActiveTab('cota-aprendizagem');
    else setActiveTab('clientes');

    // Detectar CNPJ na query string para lançamentos, clientes, faturamento-sci e cfop
    const cnpjFromQuery = params.get('cnpj');
    if (cnpjFromQuery) {
      const cnpjLimpo = cnpjFromQuery.replace(/\D/g, '');
      if (cnpjLimpo.length === 14) {
        if (tab === 'lancamentos' || tab === 'clientes' || tab === 'faturamento-sci' || tab === 'cfop') {
          // Preencher o campo de busca (contexto) com o CNPJ formatado
          const cnpjFormatado = cnpjLimpo
            .replace(/(\d{2})(\d)/, '$1.$2')
            .replace(/(\d{3})(\d)/, '$1.$2')
            .replace(/(\d{3})(\d)/, '$1/$2')
            .replace(/(\d{4})(\d)/, '$1-$2');
          setSearch(cnpjFormatado);
          if (tab === 'faturamento-sci') {
            setSearchFaturamento(cnpjFormatado);
          }
        }
      }
    }
  }, [location.search]);

  // Na aba CFOP, persistir CNPJ do campo de busca na URL para não perder o contexto ao usar filtros (ano/mês, Mensal/Soma anual, Atualizar, etc.)
  useEffect(() => {
    if (activeTab !== 'cfop') return;
    const cnpjLimpo = (search || '').replace(/\D/g, '');
    if (cnpjLimpo.length !== 14) return;
    const params = new URLSearchParams(location.search);
    const cnpjNaUrl = params.get('cnpj')?.replace(/\D/g, '');
    if (cnpjNaUrl === cnpjLimpo) return;
    params.set('tab', 'cfop');
    params.set('cnpj', cnpjLimpo);
    navigate({ search: params.toString() }, { replace: true });
  }, [activeTab, search, navigate]);

  // Detectar scroll para mostrar botão "voltar ao topo" na aba Participação
  useEffect(() => {
    if (activeTab !== 'participacao') {
      setShowScrollToTop(false);
      // Notificar Layout para mostrar o menu novamente
      window.dispatchEvent(new CustomEvent('hideScrollToTopButton'));
      return;
    }

    const handleScroll = () => {
      const scrollY = window.scrollY || document.documentElement.scrollTop;
      const shouldShow = scrollY > 300;
      setShowScrollToTop(shouldShow);
      
      // Notificar Layout para esconder/mostrar o menu lateral
      if (shouldShow) {
        window.dispatchEvent(new CustomEvent('showScrollToTopButton'));
      } else {
        window.dispatchEvent(new CustomEvent('hideScrollToTopButton'));
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [activeTab]);

  // Função para voltar ao topo
  const scrollToTop = () => {
    window.scrollTo({
      top: 0,
      behavior: 'smooth'
    });
  };

  // Função para compartilhar link com âncora
  const compartilharCliente = async (clienteId: string) => {
    try {
      const baseUrl = window.location.origin;
      const linkCompleto = `${baseUrl}/clientes?tab=participacao&anchor=${clienteId}`;
      
      // Copiar para área de transferência
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(linkCompleto);
      } else {
        // Fallback para contextos não-seguros
        const textArea = document.createElement('textarea');
        textArea.value = linkCompleto;
        textArea.style.position = 'fixed';
        textArea.style.left = '-999999px';
        textArea.style.top = '-999999px';
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        document.execCommand('copy');
        // Verificar se o elemento ainda existe antes de remover
        if (textArea && textArea.parentNode) {
          textArea.parentNode.removeChild(textArea);
        }
      }
      
      setCopiedLink(clienteId);
      toast.success('Link copiado para a área de transferência!', 3000);
      
      setTimeout(() => {
        setCopiedLink(null);
      }, 3000);
    } catch (err) {
      console.error('Erro ao copiar link:', err);
      toast.error('Erro ao copiar link');
    }
  };

  // Calcular total de registros filtrados na aba Participação
  const totalRegistrosFiltrados = React.useMemo(() => {
    if (activeTab !== 'participacao' || loadingParticipacao || clientesParticipacao.length === 0) {
      return 0;
    }
    
    return clientesParticipacao
      // 1. Aplicar busca por texto
      .filter(c => {
        if (!searchParticipacao || !searchParticipacao.trim()) return true;
        
        const search = searchParticipacao.toLowerCase().trim();
        if (!search) return true;
        
        const normalize = (str: string) => str.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        const cnpjLimpo = search.replace(/\D/g, '');
        const cnpjMatch = cnpjLimpo.length > 0 && (
          c.cnpj?.includes(searchParticipacao) ||
          c.cnpj_limpo?.includes(cnpjLimpo) ||
          c.cnpj?.replace(/\D/g, '').includes(cnpjLimpo)
        );
        const razaoSocial = c.razao_social || c.nome || '';
        const razaoSocialNormalizada = normalize(razaoSocial);
        const searchNormalizada = normalize(search);
        const palavrasBusca = searchNormalizada.split(/\s+/).filter(p => p.length > 0);
        const nomeMatch = razaoSocialNormalizada.includes(searchNormalizada);
        const palavrasMatch = palavrasBusca.length > 0 && palavrasBusca.every(palavra => 
          razaoSocialNormalizada.includes(palavra)
        );
        const inicioPalavraMatch = palavrasBusca.some(palavra => 
          razaoSocialNormalizada.split(/\s+/).some(palavraRazao => palavraRazao.startsWith(palavra))
        );
        return cnpjMatch || nomeMatch || palavrasMatch || inicioPalavraMatch;
      })
      // 2. Aplicar filtros especiais
      .filter(c => {
        if (ordenacaoParticipacao === 'faltantes') {
          return temParticipacaoIncompleta(c);
        } else if (ordenacaoParticipacao === 'sem-registro') {
          return !c.socios || c.socios.length === 0;
        } else if (ordenacaoParticipacao === 'capital-zerado') {
          if (capitalZeradoEnquadrado(c)) return false; // zerado, mas enquadrado pela natureza jurídica
          const capital = c.capital_social;
          if (capital === null || capital === undefined || capital === '') return true;
          const capitalNum = typeof capital === 'number'
            ? capital
            : parseFloat(String(capital).replace(/[^\d,.-]/g, '').replace(',', '.'));
          return isNaN(capitalNum) || capitalNum === 0;
        } else if (ordenacaoParticipacao === 'divergente') {
          // Exceção: CONSORCIO CONSERVA-VITORIA (CNPJ: 48.401.933/0001-17) - é esperado que seja zerado
          const cnpjLimpo = c.cnpj_limpo || (c.cnpj ? c.cnpj.replace(/\D/g, '') : '');
          if (cnpjLimpo === '48401933000117') {
            return false; // Não é divergente, é esperado que seja zerado
          }
          if (capitalZeradoEnquadrado(c)) return false; // natureza jurídica permite capital zerado
          
          const sociosComQualificacao = c.socios?.filter(s => s.qual && s.qual.trim() !== '') || [];
          if (sociosComQualificacao.length === 0) return false;
          const somaPercentuais = sociosComQualificacao.reduce((acc, s) => {
            const percentual = s.participacao_percentual !== null && s.participacao_percentual !== undefined
              ? parseFloat(String(s.participacao_percentual))
              : 0;
            return acc + (isNaN(percentual) ? 0 : percentual);
          }, 0);
          const somaValores = sociosComQualificacao.reduce((acc, s) => {
            const valor = s.participacao_valor !== null && s.participacao_valor !== undefined
              ? parseFloat(String(s.participacao_valor))
              : 0;
            return acc + (isNaN(valor) ? 0 : valor);
          }, 0);
          const capitalSocial = c.capital_social 
            ? (typeof c.capital_social === 'number' 
                ? c.capital_social 
                : parseFloat(String(c.capital_social).replace(/[^\d,.-]/g, '').replace(',', '.')))
            : 0;
          const capitalSocialNum = isNaN(capitalSocial) ? 0 : capitalSocial;
          const percentuaisOk = Math.abs(somaPercentuais - 100) < 0.01;
          // Tolerância de R$ 0.10 para arredondamentos em múltiplos cálculos
          const valoresOk = capitalSocialNum > 0 && Math.abs(somaValores - capitalSocialNum) < 0.10;
          return !percentuaisOk || !valoresOk;
        } else if (ordenacaoParticipacao === 'saida-a-confirmar') {
          // Sócio que não consta mais no cartão CNPJ esperando alguém confirmar a saída
          return temSaidaDeSocioAConfirmar(c);
        } else if (ordenacaoParticipacao === 'socios-sem-doc') {
          // Empresas com ao menos um sócio SEM CPF/CNPJ preenchido
          // (para gerar a Situação Fiscal e atualizar o documento do sócio)
          const socios = c.socios || [];
          if (socios.length === 0) return false;
          return socios.some(s => {
            const doc = (s.cpf || '').replace(/\D/g, '');
            return doc.length !== 11 && doc.length !== 14; // nem CPF nem CNPJ
          });
        }
        return true;
      }).length;
  }, [activeTab, loadingParticipacao, clientesParticipacao, searchParticipacao, ordenacaoParticipacao]);

  // Scroll até a âncora quando a página carregar
  useEffect(() => {
    if (activeTab === 'participacao') {
      const params = new URLSearchParams(location.search);
      const anchor = params.get('anchor');
      
      if (anchor) {
        // Aguardar um pouco para garantir que os elementos foram renderizados
        setTimeout(() => {
          const element = document.getElementById(`cliente-${anchor}`);
          if (element) {
            element.scrollIntoView({ behavior: 'smooth', block: 'start' });
            // Destacar o elemento brevemente
            element.classList.add('ring-4', 'ring-amber-400', 'ring-opacity-75', 'rounded-lg');
            setTimeout(() => {
              element.classList.remove('ring-4', 'ring-amber-400', 'ring-opacity-75');
            }, 2000);
          }
        }, 500);
      }
    }
  }, [activeTab, location.search, clientesParticipacao.length]);

  // Detectar clienteId na query string para visualizar cliente (separado para garantir execução)
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const clienteIdFromQuery = params.get('clienteId');
    
    if (clienteIdFromQuery) {
      // Verificar se já está visualizando este cliente para evitar chamadas desnecessárias
      const clienteIdAtual = visualizandoCliente?.id ? String(visualizandoCliente.id) : null;
      if (clienteIdAtual === clienteIdFromQuery) {
        return; // Já está visualizando este cliente
      }
      
      // Buscar e visualizar o cliente
      const buscarEVisualizarCliente = async () => {
        try {
          console.log('[Clientes] Buscando cliente por ID:', clienteIdFromQuery);
          const resp = await clientesService.obterCliente(clienteIdFromQuery);
          console.log('[Clientes] Resposta do obterCliente:', resp);
          
          // O backend retorna { success, data: Cliente }
          if (resp && typeof resp === 'object') {
            if ((resp as any).success && (resp as any).data) {
              setVisualizandoCliente((resp as any).data);
              // Scroll para o topo
              setTimeout(() => window.scrollTo({ top: 0, behavior: 'smooth' }), 100);
            } else if ((resp as any).id) {
              // Se retornar diretamente o Cliente (sem wrapper)
              setVisualizandoCliente(resp as Cliente);
              setTimeout(() => window.scrollTo({ top: 0, behavior: 'smooth' }), 100);
            }
          }
        } catch (error) {
          console.error('[Clientes] Erro ao buscar cliente:', error);
        }
      };
      void buscarEVisualizarCliente();
    } else {
      // Se não há clienteId na URL e está visualizando um cliente, limpar a visualização
      if (visualizandoCliente) {
        setVisualizandoCliente(null);
      }
    }
  }, [location.search]);

  // Debounce do search
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1); // Reset page when searching
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  // Carregar lista de sócios (para select box) ao entrar na aba Clientes
  useEffect(() => {
    if (activeTab !== 'clientes') return;
    let cancelled = false;
    (async () => {
      try {
        const resp = await clientesService.listarSociosDistinct();
        if (cancelled) return;
        const nomes = Array.isArray(resp?.data) ? resp.data.map((x: any) => String(x?.nome || '').trim()).filter(Boolean) : [];
        setSociosOptions(nomes);
      } catch {
        // silencioso
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeTab]);

  // Load clientes when filters/pagination change (server-side for payments filter)
  // Não carregar se estiver na aba Participação (ela tem seu próprio carregamento)
  useEffect(() => {
    if (activeTab === 'participacao') {
      return; // Não fazer requisições na aba principal quando estiver em Participação
    }
    
    // Não aplicar filtro de sócio fora da aba participação
    // Quando filtro "Sem Cod SCI" ativo, buscar todos para filtrar no frontend
    const paramLimit = ordenacaoClientes === 'sem-cod-sci' || ordenacaoClientes === 'beneficio-fiscal' || ordenacaoClientes === 'sem-reg-trib' || ordenacaoClientes === 'itens-faltantes' ? 500 : limit;
    loadClientes({ page: ordenacaoClientes === 'sem-cod-sci' || ordenacaoClientes === 'beneficio-fiscal' || ordenacaoClientes === 'sem-reg-trib' || ordenacaoClientes === 'itens-faltantes' ? 1 : page, limit: paramLimit, search: debouncedSearch, socio: undefined , ativo: filtroAtivo, regime: filtroRegimeParam }).then(({ pagination }) => {
      setTotal(pagination?.total ?? null);
      setTotalPages(pagination?.totalPages ?? null);
    }).catch(() => {});
  }, [page, limit, debouncedSearch, activeTab, ordenacaoClientes, filtroAtivo, filtroRegimeParam]);

  // Carregar todos os clientes para a aba Participação
  useEffect(() => {
    // Só executar se a aba mudou para 'participacao' (não se já estava nela)
    const abaMudouParaParticipacao = activeTab === 'participacao' && activeTabAnteriorRef.current !== 'participacao';
    
    if (activeTab === 'participacao') {
      // Atualizar ref da aba anterior
      activeTabAnteriorRef.current = activeTab;
      
      // Se não mudou para participacao agora, não fazer nada (já estava nela)
      if (!abaMudouParaParticipacao) {
        // Se já está carregando, NÃO fazer nada (evitar múltiplas execuções)
        if (carregandoParticipacaoRef.current) {
          console.log('[Clientes] Já está carregando. Ignorando nova execução do useEffect.');
          return;
        }
        // Se já tem dados, não fazer nada
        if (clientesParticipacao.length > 0) {
          return;
        }
        // Se não está carregando e não tem dados, pode ser que houve erro - permitir nova tentativa
        if (!jaTentouCarregarRef.current) {
          // Primeira vez nesta sessão, permitir carregar
        } else {
          // Já tentou antes, não tentar novamente automaticamente
          return;
        }
      }
      
      // Evitar múltiplas execuções simultâneas
      if (carregandoParticipacaoRef.current) {
        console.log('[Clientes] Já está carregando clientes para Participação. Ignorando nova execução.');
        return;
      }
      
      jaTentouCarregarRef.current = true;
      carregandoParticipacaoRef.current = true;
      cancelarCarregamentoRef.current = false;
      setLoadingParticipacao(true);
      
      // Carregar todos os clientes fazendo múltiplas requisições (backend limita a 100 por página)
      const carregarTodosClientes = async () => {
        try {
          const aguardarComCancelamento = async (ms: number) => {
            const inicio = Date.now();
            while (!cancelarCarregamentoRef.current && Date.now() - inicio < ms) {
              // checar a cada 1s para permitir cancelamento ao trocar de aba
              await new Promise((resolve) => setTimeout(resolve, 1000));
            }
          };

          // Mostrar toast apenas uma vez por sessão de carregamento
          if (!toastInfoRef.current) {
            toastInfoRef.current = 'loading';
            toast.info('Carregando empresas... Isso pode levar alguns segundos.', 5000);
          }
          const todosClientes: Cliente[] = [];
          let pagina = 1;
          let temMais = true;
          
          while (temMais && !cancelarCarregamentoRef.current) {
            console.log(`[Clientes Participação] 🔄 Iniciando iteração do loop. pagina=${pagina}, temMais=${temMais}, cancelarCarregamento=${cancelarCarregamentoRef.current}`);
            
            let tentativas = 0;
            let sucesso = false;
            let items: Cliente[] = [];
            let pagination: any = null;
            
            // Retry com backoff exponencial em caso de 429
            while (!sucesso && tentativas < 5 && !cancelarCarregamentoRef.current) {
              try {
                const resultado = await loadClientes({ 
                  page: pagina, 
                  limit: 100, // Máximo permitido pelo backend
                  search: '', 
                  socio: undefined 
                });
                
                items = resultado.items;
                pagination = resultado.pagination;
                sucesso = true;
                toastRateLimitParticipacaoRef.current = false; // resetar ao voltar a funcionar
              } catch (error: any) {
                tentativas++;
                if (cancelarCarregamentoRef.current) {
                  break;
                }
                const status = (error as any)?.status
                  ?? error?.response?.status
                  ?? (String(error?.message || '').includes('429') ? 429 : undefined);
                if (status === 429 && tentativas < 5) {
                  // Para evitar "spam" e respeitar o rate limit do backend, aguardar ~30s entre tentativas (com jitter)
                  const jitter = Math.floor(Math.random() * 5000); // 0-5s
                  const delay = 30000 + jitter;
                  console.warn(`[Clientes] Rate limit (429) na página ${pagina}. Aguardando ${delay}ms antes de tentar novamente... (tentativa ${tentativas}/5)`);
                  if (!toastRateLimitParticipacaoRef.current) {
                    toastRateLimitParticipacaoRef.current = true;
                    toast.warning(`Muitas requisições ao servidor. Aguardando ~${Math.round(delay / 1000)}s e tentando novamente...`, 8000);
                  }
                  await aguardarComCancelamento(delay);
                } else {
                  throw error; // Re-lançar se não for 429 ou se esgotou tentativas
                }
              }
            }
            
            if (!sucesso) {
              throw new Error(`Falha ao carregar página ${pagina} após ${tentativas} tentativas`);
            }
            
            todosClientes.push(...items);
            
            console.log(`[Clientes Participação] Página ${pagina}:`, {
              itemsRecebidos: items.length,
              totalAcumulado: todosClientes.length,
              pagination: pagination ? {
                page: pagination.page,
                limit: pagination.limit,
                total: pagination.total,
                totalPages: pagination.totalPages
              } : null
            });
            
            // Verificar se há mais páginas ANTES de incrementar
            // IMPORTANTE: O backend retorna pagination.totalPages baseado no total de clientes após filtros
            // Precisamos continuar carregando até que não haja mais páginas
            let temMaisProxima = false;
            if (pagination && pagination.totalPages) {
              // Verificar se ainda há páginas para carregar
              // Se pagina = 1 e totalPages = 3, ainda precisa carregar páginas 2 e 3
              // Se pagina = 2 e totalPages = 3, ainda precisa carregar página 3
              // Se pagina = 3 e totalPages = 3, não precisa mais (já carregou todas)
              // Verificar a PRÓXIMA página (pagina + 1) para saber se deve continuar
              temMaisProxima = (pagina + 1) <= pagination.totalPages;
              console.log(`[Clientes Participação] Verificando paginação: página atual ${pagina}, próxima será ${pagina + 1}, total de páginas ${pagination.totalPages}, temMaisProxima: ${temMaisProxima}`);
            } else {
              // Se não retornou paginação, verificar se retornou menos que o limite
              // Se retornou exatamente 100 itens, provavelmente há mais páginas
              temMaisProxima = items.length === 100;
              console.log(`[Clientes Participação] Sem paginação do backend: items.length=${items.length}, temMaisProxima: ${temMaisProxima}`);
            }
            
            // Atualizar temMais para a próxima iteração
            temMais = temMaisProxima;
            
            // Incrementar página DEPOIS de verificar, para que na próxima iteração já esteja correto
            pagina++;
            
            // Aguardar 1 segundo entre cada requisição para evitar rate limit (429)
            // Delay maior para garantir que o backend não bloqueie
            if (temMais) {
              console.log(`[Clientes Participação] ⏳ Aguardando 1s antes de carregar página ${pagina}...`);
              await new Promise(resolve => setTimeout(resolve, 1000));
              console.log(`[Clientes Participação] ✅ Aguardamento concluído. Verificando se deve continuar: temMais=${temMais}, cancelarCarregamento=${cancelarCarregamentoRef.current}`);
            } else {
              console.log(`[Clientes Participação] ✅ Todas as páginas foram carregadas. Total acumulado: ${todosClientes.length}`);
            }
            
            // Verificar novamente se deve continuar (pode ter sido cancelado durante o await)
            if (cancelarCarregamentoRef.current) {
              console.log(`[Clientes Participação] ⚠️ Carregamento cancelado durante o loop. Parando.`);
              break;
            }
            
            // Verificar novamente temMais antes de continuar o loop
            if (!temMais) {
              console.log(`[Clientes Participação] ✅ Não há mais páginas. Finalizando loop.`);
              break;
            }
          }
          
          console.log(`[Clientes Participação] 🏁 Loop finalizado. Motivo: temMais=${temMais}, cancelarCarregamento=${cancelarCarregamentoRef.current}, totalClientes=${todosClientes.length}`);
          
          // Filtrar apenas matrizes usando o campo tipo_empresa do cadastro
          // Filiais não têm sócios, então não devem aparecer na aba Participação
          // IMPORTANTE: Usar o campo tipo_empresa, não o sufixo do CNPJ, pois existem matrizes com 0002, 0003, etc.
          const apenasMatrizes = todosClientes.filter(cliente => {
            const tipoEmpresa = cliente.tipo_empresa;
            // Considerar como matriz se tipo_empresa === 'Matriz'
            // Também considerar null/undefined como potencial matriz (para compatibilidade com dados antigos)
            return tipoEmpresa === 'Matriz';
          });
          
          console.log(`[Clientes] ✅ Carregamento concluído:`);
          console.log(`   - Total de clientes carregados: ${todosClientes.length}`);
          console.log(`   - Total de matrizes encontradas: ${apenasMatrizes.length}`);
          console.log(`   - Páginas processadas: ${pagina - 1}`);
          
          // Verificar se há clientes duplicados
          const idsUnicos = new Set(todosClientes.map(c => c.id));
          if (idsUnicos.size !== todosClientes.length) {
            console.warn(`[Clientes] ⚠️ ATENÇÃO: ${todosClientes.length - idsUnicos.size} clientes duplicados detectados!`);
          }
          
          // Verificar distribuição de tipos de empresa
          const tiposEmpresa = todosClientes.reduce((acc, c) => {
            const tipo = c.tipo_empresa || 'NULL';
            acc[tipo] = (acc[tipo] || 0) + 1;
            return acc;
          }, {} as Record<string, number>);
          console.log(`[Clientes] Distribuição de tipos de empresa:`, tiposEmpresa);
          
          // Verificar se há clientes sem CNPJ válido
          const clientesSemCnpjValido = todosClientes.filter(cliente => {
            const cnpj = cliente.cnpj_limpo || cliente.cnpj?.replace(/\D/g, '') || '';
            return cnpj.length !== 14;
          });
          if (clientesSemCnpjValido.length > 0) {
            console.warn(`[Clientes] ⚠️  ${clientesSemCnpjValido.length} cliente(s) sem CNPJ válido (14 dígitos) foram ignorados`);
          }
          
          setClientesParticipacao(apenasMatrizes);
          setLoadingParticipacao(false);
          carregandoParticipacaoRef.current = false;
          toastInfoRef.current = null;
          toastRateLimitParticipacaoRef.current = false;
        } catch (error: any) {
          console.error('[Clientes] Erro ao carregar todos os clientes para Participação:', error);
          const status = (error as any)?.status
            ?? error?.response?.status
            ?? (String(error?.message || '').includes('429') ? 429 : undefined);
          if (status === 429) {
            toast.error('Muitas requisições ao servidor. Aguarde 30 segundos e recarregue a página (F5).', 5000);
          } else {
            toast.error(`Erro ao carregar clientes: ${error?.message || 'Erro desconhecido'}`);
          }
          setLoadingParticipacao(false);
          carregandoParticipacaoRef.current = false;
          toastInfoRef.current = null;
          toastRateLimitParticipacaoRef.current = false;
        }
      };
      
      void carregarTodosClientes().catch(() => {
        if (!cancelarCarregamentoRef.current) {
          carregandoParticipacaoRef.current = false;
          toastInfoRef.current = null;
        }
      });
      
      // Cleanup: NÃO cancelar automaticamente no cleanup
      // O cancelamento só deve acontecer quando realmente sairmos da aba Participação
      // Isso é feito no bloco else abaixo, não no cleanup
      // O cleanup aqui não faz nada para evitar cancelar durante re-renders
      return () => {
        // Não fazer nada no cleanup - deixar o carregamento continuar
        // O cancelamento será feito no else abaixo quando realmente sairmos da aba
        console.log('[Clientes] Cleanup do useEffect executado, mas não cancelando (pode ser apenas re-render)');
      };
    } else {
      // Atualizar ref da aba anterior
      activeTabAnteriorRef.current = activeTab;
      
      // Limpar clientes da participação quando sair da aba
      // IMPORTANTE: Só cancelar se realmente saiu da aba Participação
      if (activeTabAnteriorRef.current === 'participacao') {
        cancelarCarregamentoRef.current = true;
        setClientesParticipacao([]);
        setSearchParticipacao(''); // Limpar busca ao sair da aba
        carregandoParticipacaoRef.current = false;
        toastInfoRef.current = null;
        toastRateLimitParticipacaoRef.current = false;
        jaTentouCarregarRef.current = false; // Resetar para permitir recarregar quando voltar
      }
    }
  }, [activeTab]); // Apenas activeTab como dependência

  // Carregar todos os clientes para a aba Faturamento SCI
  useEffect(() => {
    const abaMudouParaFaturamento = activeTab === 'faturamento-sci' && activeTabFaturamentoAnteriorRef.current !== 'faturamento-sci';
    
    if (activeTab === 'faturamento-sci') {
      activeTabFaturamentoAnteriorRef.current = activeTab;
      
      if (!abaMudouParaFaturamento) {
        if (carregandoFaturamentoRef.current) {
          return;
        }
        if (clientesFaturamento.length > 0) {
          return;
        }
      }
      
      if (carregandoFaturamentoRef.current) {
        return;
      }
      
      carregandoFaturamentoRef.current = true;
      setLoadingFaturamento(true);
      
      const carregarTodosClientes = async () => {
        try {
          toast.info('Carregando empresas para Faturamento SCI...', 3000);
          const todosClientes: Cliente[] = [];
          let pagina = 1;
          let temMais = true;
          
          while (temMais) {
            const resultado = await loadClientes({ 
              page: pagina, 
              limit: 100,
              search: '', 
              socio: undefined 
            });
            
            todosClientes.push(...resultado.items);
            
            if (resultado.pagination) {
              temMais = pagina < resultado.pagination.totalPages;
              pagina++;
            } else {
              temMais = resultado.items.length === 100;
              pagina++;
            }
            
            if (temMais) {
              await new Promise((resolve) => setTimeout(resolve, 30));
            }
          }
          
          // Listar todos os clientes com código SCI (matrizes e filiais)
          const clientesComSCI = todosClientes.filter(cliente => {
            return cliente.codigo_sci && !isNaN(Number(cliente.codigo_sci));
          });
          
          setClientesFaturamento(clientesComSCI);
          
          // Carregar dados do cache automaticamente para todos os clientes
          try {
            const promises = clientesComSCI.map(async (cliente) => {
              try {
                const resultado = await irpfService.buscarApenasCache(cliente.id, anosParaBuscarFaturamento);
                const faturamento = resultado.data;
                const empresas = resultado.empresas;

                // Garantir que sempre temos os 2 anos, preenchendo com zeros se necessário
                const faturamentoCompleto = anosParaBuscarFaturamento.map((ano) => {
                  const encontrado = faturamento.find((f) => f.ano === ano);
                  return encontrado || {
                    ano,
                    valorTotal: 0,
                    mediaMensal: 0,
                    meses: [],
                  };
                });

                setFaturamentoData((prev) => {
                  const novo = new Map(prev);
                  novo.set(cliente.id, {
                    faturamento: faturamentoCompleto,
                    empresas: empresas,
                    loading: false,
                    carregado: true,
                    ultimaAtualizacao: resultado.ultimaAtualizacao || null,
                  });
                  return novo;
                });
              } catch (error: any) {
                // Se não encontrar no cache, não é erro - apenas não marca como carregado
                console.log(`[Faturamento SCI] Cache não encontrado para cliente ${cliente.id}:`, error.message);
                // Deixar como não carregado para o usuário poder atualizar manualmente
              }
            });
            
            // Aguardar todas as requisições, mas não bloquear se algumas falharem
            await Promise.allSettled(promises);
          } catch (error: any) {
            console.error('[Faturamento SCI] Erro ao carregar cache inicial:', error);
          }
          
          setLoadingFaturamento(false);
          carregandoFaturamentoRef.current = false;
        } catch (error: any) {
          console.error('[Clientes] Erro ao carregar clientes para Faturamento SCI:', error);
          toast.error(`Erro ao carregar clientes: ${error?.message || 'Erro desconhecido'}`);
          setLoadingFaturamento(false);
          carregandoFaturamentoRef.current = false;
        }
      };
      
      void carregarTodosClientes();
    } else {
      activeTabFaturamentoAnteriorRef.current = activeTab;
      if (activeTabFaturamentoAnteriorRef.current === 'faturamento-sci') {
        setClientesFaturamento([]);
        setSearchFaturamento('');
        setFaturamentoData(new Map());
        carregandoFaturamentoRef.current = false;
      }
    }
  }, [activeTab]);

  // Função para atualizar faturamento de um cliente
  const atualizarFaturamentoCliente = async (clienteId: string) => {
    const cliente = clientesFaturamento.find(c => c.id === clienteId);
    if (!cliente) return;
    
    setFaturamentoData((prev) => {
      const novo = new Map(prev);
      const atual = novo.get(clienteId) || { faturamento: [], loading: false, carregado: false };
      // Manter os dados antigos durante o loading para não zerar os campos
      novo.set(clienteId, { 
        faturamento: atual.faturamento || [], // Manter dados antigos
        loading: true,
        carregado: atual.carregado // Manter estado de carregado
      });
      return novo;
    });
    
    try {
      const faturamento = await irpfService.atualizarCache(clienteId, anosParaBuscarFaturamento);
      const faturamentoCompleto = anosParaBuscarFaturamento.map((ano) => {
        const encontrado = faturamento.find((f) => f.ano === ano);
        return encontrado || { ano, valorTotal: 0, mediaMensal: 0, meses: [] };
      });
      
      // Buscar a última atualização após atualizar (retorna também empresas desagrupadas)
      try {
        const resultadoCache = await irpfService.buscarApenasCache(clienteId, anosParaBuscarFaturamento);
        const faturamentoAtualizado = resultadoCache.empresas
          ? resultadoCache.data
          : faturamentoCompleto;
        const faturamentoCompletoPosAtualizar = anosParaBuscarFaturamento.map((ano) => {
          const encontrado = faturamentoAtualizado.find((f: FaturamentoAnual) => f.ano === ano);
          return encontrado || { ano, valorTotal: 0, mediaMensal: 0, meses: [] };
        });
        setFaturamentoData((prev) => {
          const novo = new Map(prev);
          novo.set(clienteId, {
            faturamento: faturamentoCompletoPosAtualizar,
            empresas: resultadoCache.empresas,
            loading: false,
            carregado: true,
            ultimaAtualizacao: resultadoCache.ultimaAtualizacao || new Date().toISOString(),
          });
          return novo;
        });
      } catch {
        // Se falhar ao buscar última atualização, usar data atual
        setFaturamentoData((prev) => {
          const novo = new Map(prev);
          novo.set(clienteId, {
            faturamento: faturamentoCompleto,
            loading: false,
            carregado: true,
            ultimaAtualizacao: new Date().toISOString(),
          });
          return novo;
        });
      }
      
      toast.success(`Faturamento atualizado para ${displayUppercase(cliente.razao_social || cliente.nome)}`, 3000);
    } catch (error: any) {
      console.error(`Erro ao atualizar faturamento para ${clienteId}:`, error);
      setFaturamentoData((prev) => {
        const novo = new Map(prev);
        const atual = novo.get(clienteId) || { faturamento: [], loading: false, carregado: false };
        // Manter os dados antigos mesmo em caso de erro para não zerar os campos
        novo.set(clienteId, { 
          faturamento: atual.faturamento || [], // Manter dados antigos
          loading: false, 
          carregado: atual.carregado, // Manter estado anterior
          error: error.message || 'Erro ao atualizar faturamento'
        });
        return novo;
      });
      toast.error(`Erro ao atualizar faturamento: ${error?.message || 'Erro desconhecido'}`);
    }
  };

  // Função para exibir detalhes do faturamento
  const exibirDetalhesFaturamento = async (clienteId: string, ano: number) => {
    console.log(`[Faturamento] === INÍCIO exibirDetalhesFaturamento ===`);
    console.log(`[Faturamento] clienteId: ${clienteId}, ano: ${ano}`);
    console.log(`[Faturamento] clientesFaturamento.length: ${clientesFaturamento.length}`);
    
    const cliente = clientesFaturamento.find(c => c.id === clienteId);
    if (!cliente) {
      console.error(`[Faturamento] Cliente não encontrado: ${clienteId}`);
      toast.error('Cliente não encontrado');
      return;
    }

    console.log(`[Faturamento] Cliente encontrado: ${cliente.razao_social || cliente.nome}`);
    console.log(`[Faturamento] Abrindo modal...`);
    
    // Abrir modal imediatamente
    setShowModalDetalhesFaturamento(true);
    setDetalhesFaturamento({
      cliente,
      ano,
      dados: [],
      loading: true,
    });

    try {
      console.log(`[Faturamento] Buscando dados detalhados do cache...`);
      const dados = await irpfService.buscarFaturamentoPorTipo(clienteId, 'detalhado', [ano]);
      console.log(`[Faturamento] Dados recebidos do serviço:`, dados);
      console.log(`[Faturamento] Tipo dos dados:`, typeof dados, Array.isArray(dados));
      
      let dadosAno = null;
      if (Array.isArray(dados)) {
        dadosAno = dados.find((d: any) => d.ano === ano);
        console.log(`[Faturamento] Dados do ano ${ano}:`, dadosAno);
      } else if (dados && typeof dados === 'object') {
        // Se não for array, pode ser um objeto direto
        dadosAno = dados;
        console.log(`[Faturamento] Dados recebidos como objeto:`, dadosAno);
      }
      
      if (dadosAno && dadosAno.meses && Array.isArray(dadosAno.meses) && dadosAno.meses.length > 0) {
        console.log(`[Faturamento] ✅ Encontrados ${dadosAno.meses.length} meses de dados`);
        console.log(`[Faturamento] Primeiro mês:`, dadosAno.meses[0]);
        setDetalhesFaturamento({
          cliente,
          ano,
          dados: dadosAno.meses,
          loading: false,
        });
      } else {
        console.warn(`[Faturamento] ⚠️ Nenhum dado encontrado para o ano ${ano}`);
        console.warn(`[Faturamento] dadosAno:`, dadosAno);
        setDetalhesFaturamento({
          cliente,
          ano,
          dados: [],
          loading: false,
        });
        toast.warning('Nenhum dado detalhado encontrado para este período. Os dados podem ainda não ter sido atualizados pelo scheduler. Tente clicar em "Atualizar" primeiro.', 5000);
      }
    } catch (error: any) {
      console.error(`[Faturamento] ❌ Erro ao buscar detalhes:`, error);
      console.error(`[Faturamento] Stack:`, error.stack);
      setDetalhesFaturamento({
        cliente,
        ano,
        dados: [],
        loading: false,
      });
      toast.error(`Erro ao buscar detalhes: ${error?.message || 'Erro desconhecido'}`);
    }
    
    console.log(`[Faturamento] === FIM exibirDetalhesFaturamento ===`);
  };

  // Função para atualizar todos os faturamentos
  const atualizarTodosFaturamentos = async () => {
    const clientesParaAtualizar = clientesFaturamento.filter(c => {
      const data = faturamentoData.get(c.id);
      return !data?.loading;
    });
    
    if (clientesParaAtualizar.length === 0) return;
    
    setLoadingFaturamento(true);
    toast.info(`Atualizando faturamento de ${clientesParaAtualizar.length} clientes...`, 5000);
    
    const batchSize = 3;
    for (let i = 0; i < clientesParaAtualizar.length; i += batchSize) {
      const batch = clientesParaAtualizar.slice(i, i + batchSize);
      await Promise.all(batch.map(c => atualizarFaturamentoCliente(c.id)));
      if (i + batchSize < clientesParaAtualizar.length) {
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    
    setLoadingFaturamento(false);
    toast.success('Atualização concluída!', 3000);
  };

  // Função para formatar moeda
  const formatarMoedaFaturamento = (valor: number | string | null | undefined) => {
    if (valor === null || valor === undefined || valor === '') return 'R$ 0,00';
    const num = typeof valor === 'string' ? parseFloat(valor.replace(/\s/g, '').replace(/\./g, '').replace(',', '.')) : valor;
    if (isNaN(num) || num === 0) return 'R$ 0,00';
    return new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: 'BRL',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(num);
  };

  // Função para gerar PDF do faturamento
  const gerarPDFFaturamento = () => {
    if (!detalhesFaturamento.cliente || detalhesFaturamento.dados.length === 0) {
      toast.error('Não há dados para gerar o PDF');
      return;
    }

    try {
      const doc = new jsPDF('landscape', 'mm', 'a4');
      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      const margin = 12;
      let yPos = margin;

      // Paleta de cores moderna e harmoniosa
      const corPrimaria: [number, number, number] = [139, 92, 246]; // Roxo moderno
      const corSecundaria: [number, number, number] = [59, 130, 246]; // Azul moderno
      const corFundoClaro: [number, number, number] = [249, 250, 251]; // Cinza muito claro
      const corFundoCard: [number, number, number] = [255, 255, 255]; // Branco
      const corTextoEscuro: [number, number, number] = [17, 24, 39]; // Cinza escuro
      const corTextoMedio: [number, number, number] = [107, 114, 128]; // Cinza médio
      const corBorda: [number, number, number] = [229, 231, 235]; // Cinza claro para bordas

      // Header sem gradiente
      doc.setFillColor(corPrimaria[0], corPrimaria[1], corPrimaria[2]);
      doc.rect(0, 0, pageWidth, 32, 'F');
      
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(20);
      doc.setFont('helvetica', 'bold');
      doc.text('Faturamento Detalhado', margin, 18);
      
      doc.setFontSize(10);
      doc.setFont('helvetica', 'normal');
      doc.text(`Ano ${detalhesFaturamento.ano}`, pageWidth - margin, 18, { align: 'right' });
      
      // Linha decorativa abaixo do header
      doc.setDrawColor(255, 255, 255);
      doc.setLineWidth(0.3);
      doc.line(margin, 24, pageWidth - margin, 24);

      yPos = 42;

      // Card de Informações do Cliente com background suave
      const cardInfoY = yPos;
      doc.setFillColor(corFundoCard[0], corFundoCard[1], corFundoCard[2]);
      doc.setDrawColor(corBorda[0], corBorda[1], corBorda[2]);
      doc.setLineWidth(0.3);
      doc.rect(margin, cardInfoY - 2, pageWidth - (margin * 2), 30, 'FD');
      
      // Título do card
      doc.setTextColor(corPrimaria[0], corPrimaria[1], corPrimaria[2]);
      doc.setFontSize(12);
      doc.setFont('helvetica', 'bold');
      doc.text('Informações do Cliente', margin + 3, cardInfoY + 4);
      
      // Linha separadora abaixo do título
      doc.setDrawColor(corBorda[0], corBorda[1], corBorda[2]);
      doc.setLineWidth(0.2);
      doc.line(margin + 3, cardInfoY + 6.5, pageWidth - margin - 3, cardInfoY + 6.5);
      
      doc.setFontSize(8.5);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(corTextoEscuro[0], corTextoEscuro[1], corTextoEscuro[2]);
      
      const cliente = detalhesFaturamento.cliente;
      const infoYStart = cardInfoY + 11;
      let infoY = infoYStart;
      
      // Razão Social - linha completa
      doc.text(`Razão Social:`, margin + 3, infoY);
      doc.setFont('helvetica', 'bold');
      const razaoSocial = displayUppercase(cliente.razao_social || cliente.nome, '-');
      doc.text(razaoSocial, margin + 30, infoY, { maxWidth: pageWidth - margin - 33 });
      doc.setFont('helvetica', 'normal');
      infoY += 7;
      
      // CNPJ e Código SCI - mesma linha
      doc.text(`CNPJ:`, margin + 3, infoY);
      doc.setFont('helvetica', 'bold');
      doc.text(formatCNPJ(cliente.cnpj_limpo || cliente.cnpj || ''), margin + 20, infoY);
      doc.setFont('helvetica', 'normal');
      
      doc.text(`Código SCI:`, pageWidth / 2 + 5, infoY);
      doc.setFont('helvetica', 'bold');
      doc.text(String(cliente.codigo_sci || '-'), pageWidth / 2 + 30, infoY);
      doc.setFont('helvetica', 'normal');
      infoY += 7;
      
      // Período - linha completa
      doc.text(`Período:`, margin + 3, infoY);
      doc.setFont('helvetica', 'bold');
      doc.text(`01/01/${detalhesFaturamento.ano} a 31/12/${detalhesFaturamento.ano}`, margin + 22, infoY);
      doc.setFont('helvetica', 'normal');

      yPos = cardInfoY + 30 + 6;

      // Card de Total do Período com destaque
      const totalPeriodo = detalhesFaturamento.dados.reduce((sum, d) => sum + (Number(d.faturamento_total) || 0), 0);
      const totalCardY = yPos;
      
      // Background sólido sem gradiente - aumentado para 22mm de altura
      doc.setFillColor(corPrimaria[0], corPrimaria[1], corPrimaria[2]);
      doc.setDrawColor(corBorda[0], corBorda[1], corBorda[2]);
      doc.setLineWidth(0.3);
      doc.rect(margin, totalCardY, pageWidth - (margin * 2), 22, 'FD');
      
      // Label "Total do Período" - alinhado à esquerda com mais espaço
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(10);
      doc.setFont('helvetica', 'normal');
      doc.text('Total do Período', margin + 4, totalCardY + 7);
      
      // Valor do total - alinhado à esquerda, abaixo do label com mais espaço
      doc.setFontSize(20);
      doc.setFont('helvetica', 'bold');
      doc.text(formatarMoedaFaturamento(totalPeriodo), margin + 4, totalCardY + 16.5);
      
      yPos = totalCardY + 25;

      // Tabela com design moderno
      const tableY = yPos + 2;
      
      // Cabeçalho da tabela com estilo moderno
      doc.setFillColor(corFundoClaro[0], corFundoClaro[1], corFundoClaro[2]);
      doc.setDrawColor(corBorda[0], corBorda[1], corBorda[2]);
      doc.setLineWidth(0.3);
      doc.rect(margin, tableY - 5, pageWidth - (margin * 2), 9, 'FD');
      
      doc.setTextColor(corTextoEscuro[0], corTextoEscuro[1], corTextoEscuro[2]);
      doc.setFontSize(8.5);
      doc.setFont('helvetica', 'bold');
      
      const colWidths = [28, 24, 24, 24, 24, 24, 24, 32];
      const headers = ['Período', 'Vendas Brutas', 'Devoluções', 'Vendas Liquidadas', 'Serviços', 'Outras Receitas', 'Oper. Imob.', 'Faturamento Total'];
      let xPos = margin + 2;
      
      headers.forEach((header, index) => {
        // Usar maxWidth para permitir quebra de linha automática nos cabeçalhos
        doc.text(header, xPos, tableY + 1, { maxWidth: colWidths[index] - 2 });
        xPos += colWidths[index];
      });

      yPos = tableY + 9;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(corTextoEscuro[0], corTextoEscuro[1], corTextoEscuro[2]);

      // Linha separadora
      doc.setDrawColor(corBorda[0], corBorda[1], corBorda[2]);
      doc.setLineWidth(0.2);
      doc.line(margin, yPos, pageWidth - margin, yPos);
      yPos += 4;

      // Dados da tabela com linhas alternadas
      let rowIndex = 0;
      detalhesFaturamento.dados.forEach((mes: any) => {
        if (yPos > pageHeight - 25) {
          doc.addPage();
          yPos = margin + 10;
          rowIndex = 0;
        }

        // Background alternado para linhas
        if (rowIndex % 2 === 0) {
          doc.setFillColor(corFundoCard[0], corFundoCard[1], corFundoCard[2]);
        } else {
          doc.setFillColor(corFundoClaro[0], corFundoClaro[1], corFundoClaro[2]);
        }
        doc.rect(margin, yPos - 3.5, pageWidth - (margin * 2), 5.5, 'F');

        xPos = margin + 2;
        const rowData = [
          mes.mes_ano || `${mes.mes}/${detalhesFaturamento.ano}`,
          formatarMoedaFaturamento(Number(mes.vendas_brutas) || 0),
          formatarMoedaFaturamento(Number(mes.devolucoes_deducoes) || 0),
          formatarMoedaFaturamento(Number(mes.vendas_liquidadas) || 0),
          formatarMoedaFaturamento(Number(mes.servicos) || 0),
          formatarMoedaFaturamento(Number(mes.outras_receitas) || 0),
          formatarMoedaFaturamento(Number(mes.operacoes_imobiliarias) || 0),
          formatarMoedaFaturamento(Number(mes.faturamento_total) || 0),
        ];

        rowData.forEach((data, index) => {
          if (index === 0) {
            // Primeira coluna (Período) em negrito
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(corTextoEscuro[0], corTextoEscuro[1], corTextoEscuro[2]);
          } else if (index === rowData.length - 1) {
            // Última coluna (Faturamento Total) em negrito e cor destacada
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(corPrimaria[0], corPrimaria[1], corPrimaria[2]);
          } else {
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(corTextoMedio[0], corTextoMedio[1], corTextoMedio[2]);
          }
          
          doc.text(data, xPos, yPos, { maxWidth: colWidths[index] - 2 });
          xPos += colWidths[index];
        });

        // Linha separadora entre linhas
        doc.setDrawColor(corBorda[0], corBorda[1], corBorda[2]);
        doc.setLineWidth(0.1);
        doc.line(margin, yPos + 1.5, pageWidth - margin, yPos + 1.5);

        yPos += 6;
        rowIndex++;
      });

      // Rodapé elegante
      const footerY = pageHeight - 8;
      doc.setDrawColor(corBorda[0], corBorda[1], corBorda[2]);
      doc.setLineWidth(0.3);
      doc.line(margin, footerY - 2, pageWidth - margin, footerY - 2);
      
      doc.setFontSize(7);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(corTextoMedio[0], corTextoMedio[1], corTextoMedio[2]);
      doc.text(`Gerado em ${new Date().toLocaleString('pt-BR')}`, margin, footerY);
      
      doc.setFont('helvetica', 'bold');
      doc.text(`Página 1`, pageWidth - margin, footerY, { align: 'right' });

      // Nome do arquivo
      const nomeArquivo = `Faturamento_${cliente.razao_social?.replace(/[^a-zA-Z0-9]/g, '_') || 'Cliente'}_${detalhesFaturamento.ano}.pdf`;
      doc.save(nomeArquivo);
      
      toast.success('PDF gerado com sucesso!');
    } catch (error: any) {
      console.error('Erro ao gerar PDF:', error);
      toast.error(`Erro ao gerar PDF: ${error?.message || 'Erro desconhecido'}`);
    }
  };

  // Função para gerar PDF da consulta personalizada
  const gerarPDFConsultaPersonalizada = () => {
    if (!resultadoConsultaPersonalizada || !resultadoConsultaPersonalizada.cliente || resultadoConsultaPersonalizada.detalhes.length === 0) {
      toast.error('Não há dados para gerar o PDF');
      return;
    }

    try {
      const doc = new jsPDF('landscape', 'mm', 'a4');
      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      const margin = 12;
      let yPos = margin;

      // Paleta de cores moderna e harmoniosa
      const corPrimaria: [number, number, number] = [139, 92, 246]; // Roxo moderno
      const corSecundaria: [number, number, number] = [59, 130, 246]; // Azul moderno
      const corFundoClaro: [number, number, number] = [249, 250, 251]; // Cinza muito claro
      const corFundoCard: [number, number, number] = [255, 255, 255]; // Branco
      const corTextoEscuro: [number, number, number] = [17, 24, 39]; // Cinza escuro
      const corTextoMedio: [number, number, number] = [107, 114, 128]; // Cinza médio
      const corBorda: [number, number, number] = [229, 231, 235]; // Cinza claro para bordas

      // Header sem gradiente
      doc.setFillColor(corPrimaria[0], corPrimaria[1], corPrimaria[2]);
      doc.rect(0, 0, pageWidth, 32, 'F');
      
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(20);
      doc.setFont('helvetica', 'bold');
      doc.text('Faturamento Detalhado', margin, 18);
      
      doc.setFontSize(10);
      doc.setFont('helvetica', 'normal');
      const tipoTexto = resultadoConsultaPersonalizada.tipoFaturamento === 'detalhado' ? 'Detalhado' : 'Consolidado';
      doc.text(`Tipo: ${tipoTexto}`, pageWidth - margin, 18, { align: 'right' });
      
      // Linha decorativa abaixo do header
      doc.setDrawColor(255, 255, 255);
      doc.setLineWidth(0.3);
      doc.line(margin, 24, pageWidth - margin, 24);

      yPos = 42;

      // Card de Informações do Cliente com background suave
      const cardInfoY = yPos;
      doc.setFillColor(corFundoCard[0], corFundoCard[1], corFundoCard[2]);
      doc.setDrawColor(corBorda[0], corBorda[1], corBorda[2]);
      doc.setLineWidth(0.3);
      doc.rect(margin, cardInfoY - 2, pageWidth - (margin * 2), 30, 'FD');
      
      // Título do card
      doc.setTextColor(corPrimaria[0], corPrimaria[1], corPrimaria[2]);
      doc.setFontSize(12);
      doc.setFont('helvetica', 'bold');
      doc.text('Informações do Cliente', margin + 3, cardInfoY + 4);
      
      // Linha separadora abaixo do título
      doc.setDrawColor(corBorda[0], corBorda[1], corBorda[2]);
      doc.setLineWidth(0.2);
      doc.line(margin + 3, cardInfoY + 6.5, pageWidth - margin - 3, cardInfoY + 6.5);
      
      doc.setFontSize(8.5);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(corTextoEscuro[0], corTextoEscuro[1], corTextoEscuro[2]);
      
      const cliente = resultadoConsultaPersonalizada.cliente;
      const infoYStart = cardInfoY + 11;
      let infoY = infoYStart;
      
      // Razão Social - linha completa
      doc.text(`Razão Social:`, margin + 3, infoY);
      doc.setFont('helvetica', 'bold');
      const razaoSocial = displayUppercase(cliente.razao_social || cliente.nome, '-');
      doc.text(razaoSocial, margin + 30, infoY, { maxWidth: pageWidth - margin - 33 });
      doc.setFont('helvetica', 'normal');
      infoY += 7;
      
      // CNPJ e Código SCI - mesma linha
      doc.text(`CNPJ:`, margin + 3, infoY);
      doc.setFont('helvetica', 'bold');
      doc.text(formatCNPJ(cliente.cnpj_limpo || cliente.cnpj || ''), margin + 20, infoY);
      doc.setFont('helvetica', 'normal');
      
      doc.text(`Código SCI:`, pageWidth / 2 + 5, infoY);
      doc.setFont('helvetica', 'bold');
      doc.text(String(cliente.codigo_sci || '-'), pageWidth / 2 + 30, infoY);
      doc.setFont('helvetica', 'normal');
      infoY += 7;
      
      // Período - linha completa
      doc.text(`Período:`, margin + 3, infoY);
      doc.setFont('helvetica', 'bold');
      doc.text(
        formatPeriodoComOffset(
          resultadoConsultaPersonalizada.periodo.dataInicial,
          resultadoConsultaPersonalizada.periodo.dataFinal
        ),
        margin + 22,
        infoY
      );
      doc.setFont('helvetica', 'normal');

      yPos = cardInfoY + 30 + 6;

      // Card de Total do Período com destaque
      const totalPeriodo = resultadoConsultaPersonalizada.total;
      const totalCardY = yPos;
      
      // Background sólido sem gradiente - aumentado para 22mm de altura
      doc.setFillColor(corPrimaria[0], corPrimaria[1], corPrimaria[2]);
      doc.setDrawColor(corBorda[0], corBorda[1], corBorda[2]);
      doc.setLineWidth(0.3);
      doc.rect(margin, totalCardY, pageWidth - (margin * 2), 22, 'FD');
      
      // Label "Total do Período" - alinhado à esquerda com mais espaço
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(10);
      doc.setFont('helvetica', 'normal');
      doc.text('Total do Período', margin + 4, totalCardY + 7);
      
      // Valor do total - alinhado à esquerda, abaixo do label com mais espaço
      doc.setFontSize(20);
      doc.setFont('helvetica', 'bold');
      doc.text(formatarMoedaFaturamento(totalPeriodo), margin + 4, totalCardY + 16.5);
      
      yPos = totalCardY + 25;

      // Tabela com design moderno
      const tableY = yPos + 2;
      
      // Cabeçalho da tabela com estilo moderno
      doc.setFillColor(corFundoClaro[0], corFundoClaro[1], corFundoClaro[2]);
      doc.setDrawColor(corBorda[0], corBorda[1], corBorda[2]);
      doc.setLineWidth(0.3);
      doc.rect(margin, tableY - 5, pageWidth - (margin * 2), 9, 'FD');
      
      doc.setTextColor(corTextoEscuro[0], corTextoEscuro[1], corTextoEscuro[2]);
      doc.setFontSize(8.5);
      doc.setFont('helvetica', 'bold');
      
      const isDetalhado = resultadoConsultaPersonalizada.tipoFaturamento === 'detalhado';
      const colWidths = isDetalhado 
        ? [28, 24, 24, 24, 24, 24, 24, 32]
        : [120, 153]; // Para modo consolidado, usar melhor o espaço disponível
      const headers = isDetalhado
        ? ['Período', 'Vendas Brutas', 'Devoluções', 'Vendas Liquidadas', 'Serviços', 'Outras Receitas', 'Oper. Imob.', 'Faturamento Total']
        : ['Período', 'Faturamento Total'];
      let xPos = margin + 2;
      
      headers.forEach((header, index) => {
        doc.text(header, xPos, tableY + 1, { maxWidth: colWidths[index] - 2 });
        xPos += colWidths[index];
      });

      yPos = tableY + 9;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(corTextoEscuro[0], corTextoEscuro[1], corTextoEscuro[2]);

      // Linha separadora
      doc.setDrawColor(corBorda[0], corBorda[1], corBorda[2]);
      doc.setLineWidth(0.2);
      doc.line(margin, yPos, pageWidth - margin, yPos);
      yPos += 4;

      // Dados da tabela com linhas alternadas
      let rowIndex = 0;
      resultadoConsultaPersonalizada.detalhes.forEach((detalhe: any) => {
        if (yPos > pageHeight - 25) {
          doc.addPage();
          yPos = margin + 10;
          rowIndex = 0;
        }

        // Background alternado para linhas
        if (rowIndex % 2 === 0) {
          doc.setFillColor(corFundoCard[0], corFundoCard[1], corFundoCard[2]);
        } else {
          doc.setFillColor(corFundoClaro[0], corFundoClaro[1], corFundoClaro[2]);
        }
        doc.rect(margin, yPos - 3.5, pageWidth - (margin * 2), 5.5, 'F');

        xPos = margin + 2;
        const rowData = isDetalhado
          ? [
              detalhe.descricao || '-',
              formatarMoedaFaturamento(Number(detalhe.vendasBrutas) || 0),
              formatarMoedaFaturamento(Number(detalhe.devolucoesDeducoes) || 0),
              formatarMoedaFaturamento(Number(detalhe.vendasLiquidadas) || 0),
              formatarMoedaFaturamento(Number(detalhe.servicos) || 0),
              formatarMoedaFaturamento(Number(detalhe.outrasReceitas) || 0),
              formatarMoedaFaturamento(Number(detalhe.operacoesImobiliarias) || 0),
              formatarMoedaFaturamento(Number(detalhe.faturamentoTotal) || 0),
            ]
          : [
              detalhe.descricao || '-',
              formatarMoedaFaturamento(Number(detalhe.faturamentoTotal) || 0),
            ];

        rowData.forEach((data, index) => {
          if (index === 0) {
            // Primeira coluna (Período) em negrito
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(corTextoEscuro[0], corTextoEscuro[1], corTextoEscuro[2]);
          } else if (index === rowData.length - 1) {
            // Última coluna (Faturamento Total) em negrito e cor destacada
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(corPrimaria[0], corPrimaria[1], corPrimaria[2]);
          } else {
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(corTextoMedio[0], corTextoMedio[1], corTextoMedio[2]);
          }
          
          doc.text(data, xPos, yPos, { maxWidth: colWidths[index] - 2 });
          xPos += colWidths[index];
        });

        // Linha separadora entre linhas
        doc.setDrawColor(corBorda[0], corBorda[1], corBorda[2]);
        doc.setLineWidth(0.1);
        doc.line(margin, yPos + 1.5, pageWidth - margin, yPos + 1.5);

        yPos += 6;
        rowIndex++;
      });

      // Rodapé elegante
      const footerY = pageHeight - 8;
      doc.setDrawColor(corBorda[0], corBorda[1], corBorda[2]);
      doc.setLineWidth(0.3);
      doc.line(margin, footerY - 2, pageWidth - margin, footerY - 2);
      
      doc.setFontSize(7);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(corTextoMedio[0], corTextoMedio[1], corTextoMedio[2]);
      doc.text(`Gerado em ${new Date().toLocaleString('pt-BR')}`, margin, footerY);
      
      doc.setFont('helvetica', 'bold');
      doc.text(`Página 1`, pageWidth - margin, footerY, { align: 'right' });

      // Nome do arquivo
      const nomeArquivo = `Faturamento_${cliente.razao_social?.replace(/[^a-zA-Z0-9]/g, '_') || 'Cliente'}_${resultadoConsultaPersonalizada.periodo.dataInicial}_${resultadoConsultaPersonalizada.periodo.dataFinal}.pdf`;
      doc.save(nomeArquivo);
      
      toast.success('PDF gerado com sucesso!');
    } catch (error: any) {
      console.error('Erro ao gerar PDF:', error);
      toast.error(`Erro ao gerar PDF: ${error?.message || 'Erro desconhecido'}`);
    }
  };

  // Função para executar consulta personalizada
  const handleConsultarPersonalizada = async () => {
    // Validações
    if (!consultaPersonalizada.busca.trim()) {
      toast.error('Por favor, preencha o campo de busca (CNPJ ou Razão Social)');
      return;
    }

    if (!consultaPersonalizada.dataInicial || !consultaPersonalizada.dataFinal) {
      toast.error('Por favor, preencha as datas inicial e final');
      return;
    }

    const dataIni = new Date(consultaPersonalizada.dataInicial);
    const dataFim = new Date(consultaPersonalizada.dataFinal);

    if (dataFim < dataIni) {
      toast.error('A data final deve ser maior ou igual à data inicial');
      return;
    }

    setLoadingConsultaPersonalizada(true);

    try {
      console.log('[Frontend] Enviando consulta personalizada:', {
        busca: consultaPersonalizada.busca,
        dataInicial: consultaPersonalizada.dataInicial,
        dataFinal: consultaPersonalizada.dataFinal,
        tipoFaturamento: consultaPersonalizada.tipoFaturamento,
        somarMatrizFilial: consultaPersonalizada.somarMatrizFilial,
      });

      const resultado = await irpfService.consultaPersonalizada({
        busca: consultaPersonalizada.busca,
        dataInicial: consultaPersonalizada.dataInicial,
        dataFinal: consultaPersonalizada.dataFinal,
        tipoFaturamento: consultaPersonalizada.tipoFaturamento,
        somarMatrizFilial: consultaPersonalizada.somarMatrizFilial,
      });

      console.log('[Frontend] Resultado recebido:', resultado);
      console.log('[Frontend] Total:', resultado?.total);
      console.log('[Frontend] Detalhes:', resultado?.detalhes?.length || 0);

      if (!resultado) {
        throw new Error('Nenhum resultado retornado');
      }

      // O resultado já vem no formato correto do serviço
      setResultadoConsultaPersonalizada(resultado);

      setShowModalConsultaPersonalizada(false);
      // Não usar modal, exibir diretamente na página
      toast.success('Consulta realizada com sucesso!', 3000);
    } catch (error: any) {
      console.error('[Frontend] Erro na consulta personalizada:', error);
      console.error('[Frontend] Erro completo:', {
        message: error?.message,
        response: error?.response?.data,
        status: error?.response?.status
      });
      const msg = error?.response?.data?.error || error?.message || 'Erro ao executar consulta personalizada';
      const isTimeout = error?.code === 'ECONNABORTED' || error?.response?.status === 504;
      toast.error(isTimeout ? 'A consulta demorou muito. Tente um período menor ou tente novamente.' : msg);
    } finally {
      setLoadingConsultaPersonalizada(false);
    }
  };

  // Fechar dropdown de sócios ao clicar fora
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (!target.closest('.socio-filter-container')) {
        setShowSocioDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Show error toast when error occurs
  useEffect(() => {
    if (error) {
      setCustomErrorMessage('');
      setShowSuccess(false); // Close success toast if error occurs
      setShowError(true);
      setTimeout(() => {
        setShowError(false);
        clearError();
      }, 5000);
    }
  }, [error, clearError]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Sempre garantir que cnpj_limpo seja fornecido (sem formatação)
    const cnpjLimpo = formData.cnpj_limpo || (formData.cnpj ? formData.cnpj.replace(/\D/g, '') : '');
    const razaoSocial = formData.razao_social || formData.nome;
    if (!editingCliente && (!razaoSocial || String(razaoSocial).trim().length === 0)) {
      setCustomErrorMessage('Para criar um novo cliente, importe os dados da Receita (Razão Social é obrigatória).');
      setShowError(true);
      setTimeout(() => setShowError(false), 5000);
      return;
    }
    // Enviar também campos adicionais do cadastro quando existirem
    // (sem enviar `cnpj` formatado e nem `socios`, que são gerenciados no backend).
    const payload = { 
      ...formData,
      razao_social: razaoSocial, 
      cnpj_limpo: cnpjLimpo,
    } as any as Partial<Cliente>;
    delete (payload as any).cnpj;
    delete (payload as any).socios;
    try {
      if (editingCliente) {
        await updateClienteById(editingCliente.id!, payload);
        setSuccessMessage('Cliente atualizado com sucesso!');
      } else {
        await createCliente(payload);
        setSuccessMessage('Cliente cadastrado com sucesso!');
      }
      limparForm();
      setSearch('');
      setSearchFaturamento('');
      setDebouncedSearch('');
      const params = new URLSearchParams(location.search);
      params.delete('cnpj');
      if (params.toString()) navigate({ search: params.toString() }, { replace: true });
      else navigate({ search: '' }, { replace: true });
      setShowSuccess(true);
      setTimeout(() => {
        setShowSuccess(false);
      }, 3000);
    } catch (err) {
      // Error is already handled by useClientes hook
    }
  };

  const handleViewCliente = async (cliente: Cliente, termoBusca?: string) => {
    try {
      console.log('[Clientes] handleViewCliente chamado para:', cliente.id, cliente.razao_social || cliente.nome);
      
      // Buscar dados completos do cliente com sócios
      const resp = await clientesService.obterCliente(cliente.id!);
      let clienteCompleto: Cliente;
      
      // O backend retorna { success, data: Cliente } ou diretamente Cliente
      if (resp && typeof resp === 'object') {
        if ((resp as any).success && (resp as any).data) {
          clienteCompleto = (resp as any).data;
        } else if ((resp as any).id) {
          // Se retornar diretamente o Cliente (sem wrapper)
          clienteCompleto = resp as Cliente;
        } else {
          // Fallback: usar os dados já carregados
          clienteCompleto = cliente;
        }
      } else {
        // Fallback: usar os dados já carregados
        clienteCompleto = cliente;
      }
      
      console.log('[Clientes] Cliente completo obtido:', clienteCompleto);
      console.log('[Clientes] Abrindo modal de CNAEs e Atividades');
      
      // Abrir modal de CNAEs e Atividades primeiro
      // Atualizar ambos os estados juntos
      setClienteModalCNAEAtividades(clienteCompleto);
      setShowModalCNAEAtividades(true);
      
      // Sempre deixar o campo de filtro vazio ao abrir o modal
      setFiltroCNAEModal('');
      
      console.log('[Clientes] Estados atualizados:', {
        showModalCNAEAtividades: true,
        clienteModalCNAEAtividades: clienteCompleto
      });
    } catch (error) {
      console.error('[Clientes] Erro ao buscar cliente completo:', error);
      // Fallback: usar os dados já carregados
      setClienteModalCNAEAtividades(cliente);
      setShowModalCNAEAtividades(true);
    }
  };

  const handleVerMaisCliente = async () => {
    if (!clienteModalCNAEAtividades?.id) return;
    
    try {
      // Salvar referência do cliente antes de limpar estados
      const clienteParaEditar = clienteModalCNAEAtividades;
      
      // Fechar modal de CNAEs primeiro
      setShowModalCNAEAtividades(false);
      setClienteModalCNAEAtividades(null);
      setFiltroCNAEModal('');
      
      // Mudar para a aba Cadastro se não estiver nela
      if (activeTab !== 'clientes') {
        setActiveTab('clientes');
        // Atualizar URL sem recarregar
        const params = new URLSearchParams(location.search);
        params.delete('tab');
        navigate({ search: params.toString() }, { replace: true });
        localStorage.setItem('clientes_active_tab', 'clientes');
        // Aguardar a mudança de aba antes de abrir o formulário
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      
      // Buscar cliente completo do banco
      const clienteCompleto = await clientesService.getById(clienteParaEditar.id);
      
      // Abrir o formulário de edição do cliente
      setEditingCliente(clienteCompleto);
      const cnpjLimpo = clienteCompleto.cnpj_limpo || (clienteCompleto.cnpj ? clienteCompleto.cnpj.replace(/\D/g, '') : '');
      setFormData({
        ...clienteCompleto,
        razao_social: clienteCompleto.razao_social || clienteCompleto.nome,
        cnpj_limpo: cnpjLimpo,
        cnpj: formatCNPJ(cnpjLimpo),
      });
      
      // Exibir dados cadastrais automaticamente se o cliente tiver dados da ReceitaWS
      const hasReceitaWSData = !!(clienteCompleto as any).fantasia || !!(clienteCompleto as any).situacao_cadastral || !!(clienteCompleto as any).receita_ws_status;
      setMostrarCadastroCompleto(hasReceitaWSData);
      setShowForm(true);
      
      // Scroll suave para o topo do formulário
      setTimeout(() => {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }, 100);
    } catch (error) {
      console.error('[Clientes] Erro ao abrir cadastro do cliente:', error);
      toast.error('Erro ao abrir cadastro do cliente');
    }
  };

  /**
   * Ativa/inativa um cliente. Inativar NÃO exclui: DCTFs, IRPF, cota, sócios e
   * todo o histórico continuam na base — o cliente só sai da listagem padrão.
   */
  const handleToggleAtivo = async (cliente: Cliente) => {
    const estaAtivo = cliente.ativo !== false;
    const nome = cliente.razao_social || cliente.nome || 'este cliente';

    if (estaAtivo) {
      const ok = window.confirm(
        `Inativar "${nome}"?

` +
        'O cliente sai das listagens do dia a dia, mas NADA é excluído: ' +
        'DCTFs, IRPF, cota e histórico continuam na base. Dá para reativar quando quiser.'
      );
      if (!ok) return;
    }

    try {
      setAlterandoAtivoId(cliente.id!);
      const res = await clientesService.definirAtivo(cliente.id!, !estaAtivo);
      if (res?.success) {
        toast.success(estaAtivo ? `${nome} inativado` : `${nome} reativado`);
        await loadClientes({
          page,
          limit,
          search: debouncedSearch,
          ativo: filtroAtivo, regime: filtroRegimeParam,
        }).catch(() => {});
      } else {
        toast.error(res?.error || 'Erro ao alterar status do cliente');
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.error || err?.message || 'Erro ao alterar status do cliente');
    } finally {
      setAlterandoAtivoId(null);
    }
  };

  const handleEdit = async (cliente: Cliente) => {
    if (!cliente?.id) {
      toast.error('Cliente sem ID. Não é possível editar.');
      return;
    }
    try {
      const full = await clientesService.getById(String(cliente.id));
      setEditingCliente(full);
      const cnpjLimpo = full.cnpj_limpo || (full.cnpj ? full.cnpj.replace(/\D/g, '') : '');
      setFormData({
        ...full,
        razao_social: full.razao_social || full.nome,
        cnpj_limpo: cnpjLimpo,
        cnpj: formatCNPJ(cnpjLimpo),
      });
      // Abrir a tela moderna (visualização) em vez do formulário antigo com fundo azulado
      setVisualizandoCliente(full);
      setShowForm(false);
      const params = new URLSearchParams(location.search);
      params.set('clienteId', String(full.id));
      navigate({ search: params.toString() }, { replace: true });
    } catch (e) {
      console.warn('[Clientes] getById falhou, usando dados da listagem:', e);
      const full = cliente;
      setEditingCliente(full);
      const cnpjLimpo = full.cnpj_limpo || (full.cnpj ? full.cnpj.replace(/\D/g, '') : '');
      setFormData({
        razao_social: full.razao_social || full.nome,
        cnpj_limpo: cnpjLimpo,
        cnpj: formatCNPJ(cnpjLimpo),
        ...full,
      });
      setVisualizandoCliente(full);
      setShowForm(false);
      const params = new URLSearchParams(location.search);
      params.set('clienteId', String(full.id));
      navigate({ search: params.toString() }, { replace: true });
    }
  };

  const handleImportarReceitaWS = async () => {
    const cnpjLimpo = (formData.cnpj_limpo || (formData.cnpj ? formData.cnpj.replace(/\D/g, '') : '') || '').replace(/\D/g, '');
    
    // Validação de CNPJ
    if (!cnpjLimpo || cnpjLimpo.trim() === '') {
      toast.error('Por favor, informe um CNPJ válido');
      return;
    }
    
    if (cnpjLimpo.length !== 14) {
      toast.error(`CNPJ inválido. Deve conter 14 dígitos. Você digitou ${cnpjLimpo.length} dígitos.`);
      return;
    }
    
    // Validação básica de CNPJ (apenas dígitos numéricos)
    if (!/^\d{14}$/.test(cnpjLimpo)) {
      toast.error('CNPJ inválido. Deve conter apenas números.');
      return;
    }
    
    try {
      setImportandoReceita(true);
      setCustomErrorMessage('');
      const resp = await clientesService.importarReceitaWS(cnpjLimpo, true);
      if (!resp?.success) {
        throw new Error(resp?.error || 'Falha ao importar dados da ReceitaWS');
      }
      const imported: Cliente = resp.data;
      // setUltimaImportacaoMeta(resp?.meta || null); // Não utilizado no momento
      setEditingCliente(imported);
      setFormData({
        ...imported,
        cnpj: formatCNPJ(imported.cnpj_limpo || cnpjLimpo),
      });
      // Exibir automaticamente os dados cadastrais quando houver dados importados
      setMostrarCadastroCompleto(true);
      setShowForm(true);

      // Atualizar listagem visível (mantendo pagina/filtro)
      await loadClientes({ page, limit, search: debouncedSearch }).catch(() => {});

      // Verificar se regime_tributario está vazio ou nulo
      const regimeTributario = (imported as any).regime_tributario;
      if (!regimeTributario || regimeTributario.trim() === '' || regimeTributario.trim().toUpperCase() === 'A DEFINIR') {
        // Abrir modal para selecionar regime tributário
        setClienteParaRegime(imported);
        setRegimeSelecionado('');
        setShowRegimeModal(true);
      } else {
        setSuccessMessage(resp?.message || '✅ Import concluído.');
        setShowSuccess(true);
        setTimeout(() => setShowSuccess(false), 4000);
      }
    } catch (e: any) {
      console.error('[Clientes] Erro ao importar ReceitaWS:', e);
      setShowSuccess(false);
      
      // Mensagens de erro mais específicas
      let errorMessage = 'Erro ao importar dados da ReceitaWS';
      
      if (e?.message?.toLowerCase().includes('cnpj')) {
        errorMessage = 'CNPJ inválido ou não encontrado na Receita Federal';
      } else if (e?.message?.toLowerCase().includes('não encontrado')) {
        errorMessage = 'Empresa não encontrada na base da Receita Federal';
      } else if (e?.message?.toLowerCase().includes('timeout') || e?.message?.toLowerCase().includes('network')) {
        errorMessage = 'Erro de conexão com a Receita Federal. Tente novamente.';
      } else if (e?.response?.status === 400) {
        errorMessage = e?.response?.data?.error || 'CNPJ inválido ou dados incorretos';
      } else if (e?.response?.status === 404) {
        errorMessage = 'Empresa não encontrada na Receita Federal';
      } else if (e?.response?.status === 500) {
        errorMessage = 'Erro no servidor. Verifique o CNPJ e tente novamente.';
      } else if (e?.message) {
        errorMessage = e.message;
      }
      
      // Exibir apenas o alerta visual (sem toast duplicado)
      setCustomErrorMessage(errorMessage);
      setShowError(true);
      setTimeout(() => setShowError(false), 6000);
    } finally {
      setImportandoReceita(false);
    }
  };



  const handleSalvarRegimeTributario = async () => {
    if (!regimeSelecionado || !clienteParaRegime?.id) {
      toast.error('Por favor, selecione um regime tributário');
      return;
    }

    try {
      setSalvandoRegime(true);
      
      // Criar payload limpo, removendo campos undefined
      const payload: Partial<Cliente> = {
        regime_tributario: regimeSelecionado,
      };
      
      // Remover qualquer campo undefined do payload
      Object.keys(payload).forEach(key => {
        if (payload[key as keyof Cliente] === undefined) {
          delete payload[key as keyof Cliente];
        }
      });
      
      await updateClienteById(clienteParaRegime.id, payload);
      
      // Atualizar o formData se estiver editando
      if (editingCliente?.id === clienteParaRegime.id) {
        setFormData(prev => ({ ...prev, regime_tributario: regimeSelecionado } as any));
      }
      
      // Atualizar visualizandoCliente se estiver visualizando
      if (visualizandoCliente?.id === clienteParaRegime.id) {
        setVisualizandoCliente(prev => prev ? { ...prev, regime_tributario: regimeSelecionado } as Cliente : null);
      }

      // Fechar modal e mostrar sucesso
      setShowRegimeModal(false);
      setClienteParaRegime(null);
      setRegimeSelecionado('');
      
      // Mostrar alert moderno de sucesso
      toast.success('Regime tributário salvo com sucesso!', 3000);
      
      // Atualizar listagem
      await loadClientes({ page, limit, search: debouncedSearch }).catch(() => {});
    } catch (error: any) {
      console.error('[Clientes] Erro ao salvar regime tributário:', error);
      toast.error(error?.message || 'Erro ao salvar regime tributário');
    } finally {
      setSalvandoRegime(false);
    }
  };

  /**
   * Relatório da Participação Societária: todos os clientes da aba (sem filtro), um sócio por
   * linha, no mesmo modelo das outras planilhas (exportToExcel, duas linhas em branco por CNPJ).
   * A coluna "Verificação" usa as mesmas regras do card (100% e soma = Capital Social).
   */
  const [exportandoParticipacao, setExportandoParticipacao] = useState(false);
  const handleRelatorioParticipacao = async () => {
    setExportandoParticipacao(true);
    try {
      // Busca tudo de novo no servidor: a lista da tela é a da abertura da aba e fica velha
      // depois das atualizações pela Situação Fiscal.
      const frescos: Cliente[] = [];
      for (let pagina = 1; pagina <= 100; pagina++) {
        const { items, pagination } = await loadClientes({ page: pagina, limit: 100, search: '', socio: undefined });
        frescos.push(...items);
        const temMais = pagination?.totalPages ? pagina < pagination.totalPages : items.length === 100;
        if (!temMais) break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      const matrizes = frescos.filter((c) => c.tipo_empresa === 'Matriz');
      if (matrizes.length === 0) {
        toast.warning('Nenhuma empresa encontrada para o relatório.');
        return;
      }
      setClientesParticipacao(matrizes); // a tela também fica em dia

      const num = (v: any): number | null => {
        if (v === null || v === undefined || v === '') return null;
        const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[^\d,.-]/g, '').replace(',', '.'));
        return Number.isNaN(n) ? null : n;
      };
      const moeda = (v: number | null) => (v === null ? '' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
      const pctTxt = (v: number | null) =>
        v === null ? '' : `${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
      const docFmt = (v: any) => {
        const d = String(v ?? '').replace(/\D/g, '');
        if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
        if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
        return String(v ?? '');
      };
      const ehAusente = (s: any) => s?.ausente_no_cartao === true || s?.ausente_no_cartao === 1;

      const atualizadoEm = (c: Cliente): string => {
        const receita = c.receita_ws_ultima_atualizacao ? new Date(c.receita_ws_ultima_atualizacao) : null;
        const sitfIso = c.id ? consultaSitfPorCliente[c.id] : null;
        const sitf = sitfIso ? new Date(sitfIso) : null;
        const data = receita && sitf ? (sitf > receita ? sitf : receita) : receita || sitf;
        return data && !isNaN(data.getTime()) ? data.toLocaleDateString('pt-BR') : '';
      };

      const ordenados = [...matrizes].sort((a, b) =>
        String(a.razao_social || '').localeCompare(String(b.razao_social || ''), 'pt-BR'),
      );
      const linhas: string[][] = [];
      for (const c of ordenados) {
        const capital = num(c.capital_social) ?? 0;
        const ativos = (c.socios || []).filter((s: any) => !ehAusente(s));
        const ausentes = (c.socios || []).filter((s: any) => ehAusente(s));
        const comQual = ativos.filter((s: any) => s.qual && String(s.qual).trim() !== '');
        const somaPct = comQual.reduce((t: number, s: any) => t + (num(s.participacao_percentual) ?? 0), 0);
        const somaValor = comQual.reduce((t: number, s: any) => t + (num(s.participacao_valor) ?? 0), 0);
        let verificacao: string;
        if (capitalZeradoEnquadrado(c)) verificacao = 'Capital zerado permitido pela natureza jurídica';
        else if (ativos.length === 0) verificacao = 'Sem sócios cadastrados';
        else {
          const problemas: string[] = [];
          if (Math.abs(somaPct - 100) >= 0.01) problemas.push(`Percentual ${pctTxt(somaPct)} (esperado 100%)`);
          if (capital > 0 && Math.abs(somaValor - capital) >= 0.1) problemas.push('Soma de valores ≠ Capital Social');
          if (capital <= 0) problemas.push('Capital Social zerado');
          verificacao = problemas.length ? problemas.join(' • ') : 'Dados verificados';
        }
        const base = [
          String(c.razao_social || ''),
          docFmt(c.cnpj_limpo || c.cnpj),
          String((c as any).natureza_juridica || ''),
          moeda(num(c.capital_social)),
          atualizadoEm(c),
          verificacao,
        ];
        if (ativos.length === 0 && ausentes.length === 0) {
          linhas.push([...base, '', '', '', '', '', '']);
          continue;
        }
        for (const s of [...ativos, ...ausentes]) {
          linhas.push([
            ...base,
            String(s.nome || ''),
            docFmt(s.cpf),
            String(s.qual || ''),
            pctTxt(num(s.participacao_percentual)),
            moeda(num(s.participacao_valor)),
            ehAusente(s) ? 'Fora do quadro (não conta na soma)' : 'Ativo',
          ]);
        }
      }

      await exportToExcel({
        filename: `participacao-societaria-${new Date().toISOString().slice(0, 10)}.xlsx`,
        sheetName: 'Participação Societária',
        headers: [
          'Razão Social',
          'CNPJ',
          'Natureza Jurídica',
          'Capital Social',
          'Atualizado em',
          'Verificação',
          'Sócio',
          'CPF/CNPJ',
          'Qualificação',
          'Participação',
          'Valor',
          'Situação do Sócio',
        ],
        data: linhas,
        groupByColumn: 1, // CNPJ
        groupSpacing: 2,
        wrapText: false,
      });
      toast.success(`Relatório gerado: ${ordenados.length} empresa(s), ${linhas.length} linha(s).`, 3000);
    } catch (error: any) {
      console.error('[Clientes] Erro ao gerar o relatório de participação:', error);
      toast.error(error?.message || 'Erro ao gerar o relatório de participação');
    } finally {
      setExportandoParticipacao(false);
    }
  };

  const handleExportarClientes = async (campos: string[]) => {
    try {
      // Só aplicar filtro de sócio se estiver na aba participação
      const socioFiltroParaExport = activeTab === 'participacao' ? (socioFiltro || undefined) : undefined;
      const response = await api.post(
        '/clientes/exportar-personalizado',
        { 
          campos,
          filtros: {
            search: debouncedSearch || undefined,
            socio: socioFiltroParaExport,
          }
        },
        { responseType: 'blob' }
      );

      // Download do arquivo
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement('a');
      link.href = url;
      const filename = `clientes_${new Date().toISOString().slice(0, 10)}.xlsx`;
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      // Aguardar um pouco antes de remover para garantir que o download iniciou
      setTimeout(() => {
        if (link && link.parentNode) {
          link.parentNode.removeChild(link);
        }
        window.URL.revokeObjectURL(url);
      }, 100);

      toast.success('Relatório exportado com sucesso!', 3000);
      setShowExportModal(false);
    } catch (error: any) {
      console.error('[Clientes] Erro ao exportar:', error);
      toast.error(error?.response?.data?.error || error?.message || 'Erro ao exportar relatório');
    }
  };

  const handleDeleteClick = (cliente: Cliente) => {
    if (!cliente.id) return;
    
    // Limpar timer anterior se existir
    if (deleteTimer) {
      clearInterval(deleteTimer);
      setDeleteTimer(null);
    }
    
    // Iniciar contagem regressiva de 3 segundos
    setPendingDelete({ cliente, countdown: 3 });
    
    let countdown = 3;
    const timer = setInterval(() => {
      countdown -= 1;
      setPendingDelete(prev => ({ ...prev, countdown }));
      
      if (countdown <= 0) {
        clearInterval(timer);
        setDeleteTimer(null);
        // Executar exclusão automaticamente
        executeDelete(cliente);
      }
    }, 1000);
    
    setDeleteTimer(timer);
  };

  const cancelDelete = () => {
    if (deleteTimer) {
      clearInterval(deleteTimer);
      setDeleteTimer(null);
    }
    setPendingDelete({ cliente: null, countdown: 0 });
  };

  const executeDelete = async (cliente: Cliente) => {
    if (!cliente.id) return;
    
    const clienteNome = displayUppercase(cliente.razao_social || cliente.nome, 'Cliente');
    
    // Limpar estado de exclusão pendente
    setPendingDelete({ cliente: null, countdown: 0 });
    
    try {
      await deleteClienteById(cliente.id);
      
      // Mostrar mensagem de sucesso
      setSuccessMessage(`Cliente "${clienteNome}" excluído com sucesso!`);
      setShowSuccess(true);

      // Ocultar mensagem após 5 segundos
      setTimeout(() => {
        setShowSuccess(false);
      }, 5000);

      // Recarregar lista de clientes mantendo filtros ativos
      const paramLimit = ordenacaoClientes === 'sem-cod-sci' || ordenacaoClientes === 'beneficio-fiscal' || ordenacaoClientes === 'sem-reg-trib' || ordenacaoClientes === 'itens-faltantes' ? 500 : limit;
      loadClientes({ page: ordenacaoClientes === 'sem-cod-sci' || ordenacaoClientes === 'beneficio-fiscal' || ordenacaoClientes === 'sem-reg-trib' || ordenacaoClientes === 'itens-faltantes' ? 1 : page, limit: paramLimit, search: debouncedSearch , ativo: filtroAtivo, regime: filtroRegimeParam });
    } catch (error) {
      // Erro já é tratado pelo hook useClientes
      setShowError(true);
    }
  };

  // Limpar timer ao desmontar componente
  useEffect(() => {
    return () => {
      if (deleteTimer) {
        clearInterval(deleteTimer);
      }
    };
  }, [deleteTimer]);

  const copyToClipboard = async (text: string, cnpj: string) => {
    try {
      // Tenta usar a API moderna de clipboard
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        // Fallback para contextos não-seguros (HTTP)
        const textArea = document.createElement('textarea');
        textArea.value = text;
        textArea.style.position = 'fixed';
        textArea.style.left = '-999999px';
        textArea.style.top = '-999999px';
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        document.execCommand('copy');
        // Verificar se o elemento ainda existe antes de remover
        if (textArea && textArea.parentNode) {
          textArea.parentNode.removeChild(textArea);
        }
      }
      setCopiedCnpj(cnpj);
      setTimeout(() => {
        setCopiedCnpj(null);
      }, 2000);
    } catch (err) {
      console.error('Erro ao copiar para área de transferência:', err);
    }
  };

  const formatCNPJ = (value: string) => {
    const v = (value || '').replace(/\D/g, '').slice(0, 14);
    return v
      .replace(/(\d{2})(\d)/, '$1.$2')
      .replace(/(\d{3})(\d)/, '$1.$2')
      .replace(/(\d{3})(\d)/, '$1/$2')
      .replace(/(\d{4})(\d)/, '$1-$2');
  };

  const formatDateABNT = (value: any) => {
    if (!value) return '';
    try {
      const d = value instanceof Date ? value : new Date(String(value));
      if (Number.isNaN(d.getTime())) return String(value);
      return d.toLocaleDateString('pt-BR');
    } catch {
      return String(value);
    }
  };

  const formatDateTime = (value?: string | Date | null) => {
    if (!value) return '—';
    try {
      let date: Date;
      const valueStr = typeof value === 'string' ? value : '';
      
      if (value instanceof Date) {
        date = value;
      } else if (typeof value === 'string') {
        // Verificar se já tem timezone
        const hasTimezone = valueStr.includes('Z') || valueStr.includes('+') || (valueStr.includes('-') && valueStr.length > 19);
        
        if (!hasTimezone) {
          // MySQL TIMESTAMP sem timezone
          // Assumir que o servidor retorna no horário local (Brasil GMT-3)
          // Formato: 'YYYY-MM-DD HH:MM:SS' ou 'YYYY-MM-DDTHH:MM:SS'
          // Não adicionar 'Z' - tratar como horário local do servidor
          const normalizedValue = valueStr.includes('T') ? valueStr : valueStr.replace(' ', 'T');
          date = new Date(normalizedValue);
        } else {
          // Já tem timezone - se for UTC (Z), precisamos converter
          date = new Date(valueStr);
        }
      } else {
        date = new Date(value);
      }
      
      if (Number.isNaN(date.getTime())) return '—';
      
      // Se a string original tinha 'Z' (UTC), converter para Brasília
      // Caso contrário, assumir que já está no horário correto e apenas formatar
      if (valueStr.includes('Z')) {
        // Converter UTC para horário de Brasília
        return date.toLocaleString('pt-BR', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          timeZone: 'America/Sao_Paulo',
        });
      } else {
        // Já está no horário local do servidor (Brasil) - apenas formatar
        return date.toLocaleString('pt-BR', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        });
      }
    } catch {
      return '—';
    }
  };

  // Função para adicionar +1 dia à data e formatar período
  const formatPeriodoComOffset = (dataInicial: string, dataFinal: string) => {
    if (!dataInicial || !dataFinal) return '—';
    try {
      const dataIni = new Date(dataInicial);
      const dataFim = new Date(dataFinal);
      
      // Adicionar +1 dia a cada data
      dataIni.setDate(dataIni.getDate() + 1);
      dataFim.setDate(dataFim.getDate() + 1);
      
      return `${dataIni.toLocaleDateString('pt-BR')} a ${dataFim.toLocaleDateString('pt-BR')}`;
    } catch {
      return `${dataInicial} a ${dataFinal}`;
    }
  };

  const formatDateTimeABNT = (value: any) => {
    if (!value) return '';
    try {
      const d = value instanceof Date ? value : new Date(String(value));
      if (Number.isNaN(d.getTime())) return String(value);
      // dd/mm/aaaa HH:mm
      return d.toLocaleString('pt-BR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    } catch {
      return String(value);
    }
  };

  const displayCNPJ = (cnpj: string | undefined) => {
    if (!cnpj) return '-';
    return formatCNPJ(cnpj);
  };

  // const canGoNext = totalPages != null ? page < totalPages : lastPageCount === limit; // Não utilizado no momento

  const [syncing, setSyncing] = useState(false);
  const [syncingAuto, setSyncingAuto] = useState(false);
  const [ultimaSyncSci, setUltimaSyncSci] = useState<{
    concluidoEm: string;
    periodo: string;
    origem: 'manual' | 'agendado';
    linhas: number;
    sucesso: boolean;
    erro: string | null;
  } | null>(null);

  const carregarUltimaSyncSci = async () => {
    try {
      const response = await api.get('/host-dados/ultima-sincronizacao');
      setUltimaSyncSci(response.data?.data?.ultima ?? null);
    } catch {
      // Informativo: sem o dado, a linha simplesmente não aparece.
    }
  };

  const sincronizarAutomatico = async (): Promise<boolean> => {
    try {
      setSyncingAuto(true);
      setHostError(null);
      setShowSuccess(false);
      
      const response = await api.post('/host-dados/sincronizar-automatico');
      
      if (response.data?.success) {
        const data = response.data.data;
        const periodo = data.periodo || 'última competência';
        console.log(`[Clientes] Sincronização automática concluída`);
        
        setSuccessMessage(`✅ Sincronização automática concluída com sucesso! Período: ${periodo}`);
        setShowSuccess(true);
        setTimeout(() => {
          setShowSuccess(false);
        }, 5000);
        
        return true;
      }
      
      const errorMsg = response.data?.error || 'Erro desconhecido ao sincronizar automaticamente.';
      setHostError(typeof errorMsg === 'string' ? errorMsg : JSON.stringify(errorMsg));
      setShowSuccess(false); // Fechar toast de sucesso se houver erro
      return false;
    } catch (err) {
      const error = err as AxiosError<any>;
      console.error('[Clientes] Erro ao sincronizar automaticamente:', error);
      
      let errorMessage = 'Erro ao sincronizar automaticamente do Firebird para MySQL.';
      
      if (error.response?.data?.error) {
        const errorData = error.response.data.error;
        if (typeof errorData === 'string') {
          errorMessage = errorData;
        } else if (typeof errorData === 'object') {
          errorMessage = errorData.message || JSON.stringify(errorData);
        }
      } else if (error.message) {
        errorMessage = `${errorMessage} Detalhes: ${error.message}`;
      }
      
      if (error.code === 'ECONNREFUSED' || error.message?.includes('ERR_CONNECTION_REFUSED')) {
        errorMessage = 'Não foi possível conectar ao servidor. Verifique se o backend está rodando na porta 38572.';
      }
      
      setHostError(errorMessage);
      setShowSuccess(false); // Fechar toast de sucesso se houver erro
      return false;
    } finally {
      setSyncingAuto(false);
    }
  };

  const sincronizarPorDatas = async (dataIni: string, dataFim: string): Promise<boolean> => {
    try {
      setSyncing(true);
      setHostError(null);
      setShowSuccess(false);
      
      // Não enviar body, apenas query params
      const response = await api.post('/host-dados/sincronizar-datas', {}, {
        params: { data_ini: dataIni, data_fim: dataFim },
      });
      
      if (response.data?.success) {
        const data = response.data.data;
        const total = data.total || 0;
        const periodo = data.periodo || `${dataIni} a ${dataFim}`;
        console.log(`[Clientes] Sincronização por datas concluída: ${total} registros processados`);
        
        setSuccessMessage(`✅ Sincronização manual concluída com sucesso! Período: ${periodo}. Total de registros: ${total}`);
        setShowSuccess(true);
        setTimeout(() => {
          setShowSuccess(false);
        }, 5000);
        
        return true;
      }
      
      const errorMsg = response.data?.error || 'Erro desconhecido ao sincronizar por datas.';
      setHostError(typeof errorMsg === 'string' ? errorMsg : JSON.stringify(errorMsg));
      setShowSuccess(false); // Fechar toast de sucesso se houver erro
      return false;
    } catch (err) {
      const error = err as AxiosError<any>;
      console.error('[Clientes] Erro ao sincronizar por datas:', error);
      
      let errorMessage = 'Erro ao sincronizar período por datas do Firebird para MySQL.';
      
      if (error.response?.data?.error) {
        const errorData = error.response.data.error;
        if (typeof errorData === 'string') {
          errorMessage = errorData;
        } else if (typeof errorData === 'object') {
          errorMessage = errorData.message || JSON.stringify(errorData);
        }
      } else if (error.message) {
        errorMessage = `${errorMessage} Detalhes: ${error.message}`;
      }
      
      if (error.code === 'ECONNREFUSED' || error.message?.includes('ERR_CONNECTION_REFUSED')) {
        errorMessage = 'Não foi possível conectar ao servidor. Verifique se o backend está rodando na porta 38572.';
      }
      
      setHostError(errorMessage);
      setShowSuccess(false); // Fechar toast de sucesso se houver erro
      return false;
    } finally {
      setSyncing(false);
    }
  };

  // Função não utilizada no momento - mantida para referência futura
  // const sincronizarPeriodo = async (ano: number, mes: number): Promise<boolean> => {
  //   try {
  //     setSyncing(true);
  //     setHostError(null);
  //     
  //     // Não enviar body, apenas query params
  //     const response = await api.post('/host-dados/sincronizar', {}, {
  //       params: { ano, mes },
  //     });
  //     
  //     if (response.data?.success) {
  //       const data = response.data.data;
  //       console.log(`[Clientes] Sincronização concluída: ${data.total || 0} registros processados`);
  //       return true;
  //     }
  //     
  //     // Se não teve sucesso, extrair mensagem de erro
  //     const errorMsg = response.data?.error || 'Erro desconhecido ao sincronizar período.';
  //     setHostError(typeof errorMsg === 'string' ? errorMsg : JSON.stringify(errorMsg));
  //     return false;
  //   } catch (err) {
  //     const error = err as AxiosError<any>;
  //     console.error('[Clientes] Erro ao sincronizar período:', error);
  //     
  //     let errorMessage = 'Erro ao sincronizar período do Firebird para MySQL.';
  //     
  //     // Extrair mensagem de erro do response
  //     if (error.response?.data?.error) {
  //       const errorData = error.response.data.error;
  //       if (typeof errorData === 'string') {
  //         errorMessage = errorData;
  //       } else if (typeof errorData === 'object') {
  //         errorMessage = errorData.message || JSON.stringify(errorData);
  //       }
  //     } else if (error.message) {
  //       errorMessage = `${errorMessage} Detalhes: ${error.message}`;
  //     }
  //     
  //     if (error.code === 'ECONNREFUSED' || error.message?.includes('ERR_CONNECTION_REFUSED')) {
  //       errorMessage = 'Não foi possível conectar ao servidor. Verifique se o backend está rodando na porta 38572.';
  //     }
  //     
  //     setHostError(errorMessage);
  //     return false;
  //   } finally {
  //     setSyncing(false);
  //   }
  // };

  const handleAplicarPeriodo = async () => {
    if (!manualDataIni || !manualDataFim) {
      setHostError('Informe data inicial e data final para aplicar o período.');
      return;
    }

    // Validar formato das datas (YYYY-MM-DD)
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateRegex.test(manualDataIni) || !dateRegex.test(manualDataFim)) {
      setHostError('Datas devem estar no formato YYYY-MM-DD (ex: 2025-01-01)');
      return;
    }

    // Validar que data inicial não é maior que data final
    const dataIni = new Date(manualDataIni);
    const dataFim = new Date(manualDataFim);
    if (dataIni > dataFim) {
      setHostError('Data inicial não pode ser maior que data final.');
      return;
    }

    // 1. Sincronizar período do Firebird para MySQL usando datas
    const sincronizado = await sincronizarPorDatas(manualDataIni, manualDataFim);
    
    if (!sincronizado) {
      // Erro já foi setado em sincronizarPorDatas
      return;
    }

    // 2. Depois de sincronizar, buscar os lançamentos
    await loadHostLancamentos();
  };

  const loadHostLancamentos = async () => {
    try {
      setHostError(null);
      setHostLoading(true);
      // Usar o termo de busca atual (limpo) para CNPJ
      const cnpjSearch = debouncedSearch.replace(/\D/g, '');
      if (!cnpjSearch || cnpjSearch.length !== 14) {
        setHostLancamentos([]);
        setHostLoading(false);
        return;
      }
      // NÃO filtrar por ano/mês - mostrar TODOS os meses disponíveis para o CNPJ
      // Isso permite ver todos os períodos que existem na tabela MySQL para aquele CNPJ
      const response = await api.get(`/host-dados/cliente/${cnpjSearch}`);
      setHostLancamentos(response.data?.data || []);
    } catch (err) {
      const error = err as AxiosError<any>;
      setHostError(
        error.response?.data?.error ||
          'Erro ao carregar lançamentos do Banco SCI para este CNPJ.',
      );
    } finally {
      setHostLoading(false);
    }
  };

  const handleAtualizar = async () => {
    // Sincronização automática: busca mês anterior de TODOS os CNPJs
    const sincronizado = await sincronizarAutomatico();
    
    if (sincronizado) {
      // Depois de sincronizar, recarregar os lançamentos se houver CNPJ na busca
      await loadHostLancamentos();
    }
  };


  // Recarregar lançamentos quando aba "Lançamentos" estiver ativa e search mudar
  useEffect(() => {
    if (activeTab === 'lancamentos') {
      void loadHostLancamentos();
    }
  }, [activeTab, debouncedSearch]);

  useEffect(() => {
    if (activeTab === 'lancamentos') {
      void carregarUltimaSyncSci();
    }
  }, [activeTab, syncingAuto, syncing]);

  return (
    <div className="container mx-auto px-4 py-6 max-w-7xl">
      {/* Header */}
      <div className="mb-8">
        <div className="bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 rounded-2xl shadow-lg p-8 text-white relative overflow-hidden">
          <div className="absolute inset-0 bg-black opacity-10"></div>
          <div className="relative z-10">
            <h1 className="text-3xl font-bold mb-3">Clientes</h1>
            <p className="text-blue-100 text-lg">Gerencie o cadastro de clientes e suas informações de forma eficiente</p>
          </div>
          <div className="absolute top-0 right-0 -mt-4 -mr-4 w-64 h-64 bg-white opacity-5 rounded-full blur-3xl"></div>
          <div className="absolute bottom-0 left-0 -mb-4 -ml-4 w-48 h-48 bg-white opacity-5 rounded-full blur-3xl"></div>
        </div>
      </div>

      {/* Tabs de categoria — uma linha só. `whitespace-nowrap` + `flex-shrink-0`
          nos botões impedem a quebra do rótulo em duas linhas; o container rola
          na horizontal quando a tela for estreita demais para todas as abas. */}
      <div className="bg-white rounded-2xl shadow-md border border-gray-100 mb-6">
        <div className="px-6 pt-4 pb-2 overflow-x-auto overflow-y-hidden">
          <div className="flex space-x-1 min-w-max">
            <button
              type="button"
              onClick={() => handleTabChange('clientes')}
              className={`px-4 py-3 text-sm font-semibold rounded-xl transition-all duration-300 relative whitespace-nowrap flex-shrink-0 ${
                activeTab === 'clientes'
                  ? 'bg-gradient-to-r from-blue-500 to-indigo-600 text-white shadow-lg shadow-blue-500/30 transform scale-105'
                  : 'text-gray-600 hover:text-gray-900 hover:bg-white'
              }`}
            >
              Cadastro
              {activeTab === 'clientes' && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-white rounded-full"></span>
              )}
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('participacao')}
              className={`px-4 py-3 text-sm font-semibold rounded-xl transition-all duration-300 relative whitespace-nowrap flex-shrink-0 ${
                activeTab === 'participacao'
                  ? 'bg-gradient-to-r from-amber-500 to-orange-600 text-white shadow-lg shadow-amber-500/30 transform scale-105'
                  : 'text-gray-600 hover:text-gray-900 hover:bg-white'
              }`}
            >
              Participação
              {activeTab === 'participacao' && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-white rounded-full"></span>
              )}
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('faturamento-sci')}
              className={`px-4 py-3 text-sm font-semibold rounded-xl transition-all duration-300 relative whitespace-nowrap flex-shrink-0 ${
                activeTab === 'faturamento-sci'
                  ? 'bg-gradient-to-r from-blue-500 to-cyan-600 text-white shadow-lg shadow-blue-500/30 transform scale-105'
                  : 'text-gray-600 hover:text-gray-900 hover:bg-white'
              }`}
            >
              Faturamento SCI
              {activeTab === 'faturamento-sci' && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-white rounded-full"></span>
              )}
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('cfop')}
              className={`px-4 py-3 text-sm font-semibold rounded-xl transition-all duration-300 relative whitespace-nowrap flex-shrink-0 ${
                activeTab === 'cfop'
                  ? 'bg-gradient-to-r from-emerald-500 to-teal-600 text-white shadow-lg shadow-emerald-500/30 transform scale-105'
                  : 'text-gray-600 hover:text-gray-900 hover:bg-white'
              }`}
            >
              Faturamento CFOP
              {activeTab === 'cfop' && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-white rounded-full"></span>
              )}
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('lancamentos')}
              className={`px-4 py-3 text-sm font-semibold rounded-xl transition-all duration-300 relative whitespace-nowrap flex-shrink-0 ${
                activeTab === 'lancamentos'
                  ? 'bg-gradient-to-r from-emerald-500 to-teal-600 text-white shadow-lg shadow-emerald-500/30 transform scale-105'
                  : 'text-gray-600 hover:text-gray-900 hover:bg-white'
              }`}
            >
              Lançamentos (SCI)
              {activeTab === 'lancamentos' && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-white rounded-full"></span>
              )}
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('e-bef')}
              className={`px-4 py-3 text-sm font-semibold rounded-xl transition-all duration-300 relative whitespace-nowrap flex-shrink-0 ${
                activeTab === 'e-bef'
                  ? 'bg-gradient-to-r from-indigo-500 to-blue-600 text-white shadow-lg shadow-indigo-500/30 transform scale-105'
                  : 'text-gray-600 hover:text-gray-900 hover:bg-white'
              }`}
            >
              e-BEF
              {activeTab === 'e-bef' && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-white rounded-full"></span>
              )}
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('cnae')}
              className={`px-4 py-3 text-sm font-semibold rounded-xl transition-all duration-300 relative whitespace-nowrap flex-shrink-0 ${
                activeTab === 'cnae'
                  ? 'bg-gradient-to-r from-purple-500 to-pink-600 text-white shadow-lg shadow-purple-500/30 transform scale-105'
                  : 'text-gray-600 hover:text-gray-900 hover:bg-white'
              }`}
            >
              CNAE
              {activeTab === 'cnae' && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-white rounded-full"></span>
              )}
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('cota-aprendizagem')}
              className={`px-4 py-3 text-sm font-semibold rounded-xl transition-all duration-300 relative whitespace-nowrap flex-shrink-0 ${
                activeTab === 'cota-aprendizagem'
                  ? 'bg-gradient-to-r from-indigo-500 to-blue-600 text-white shadow-lg shadow-indigo-500/30 transform scale-105'
                  : 'text-gray-600 hover:text-gray-900 hover:bg-white'
              }`}
            >
              Enquadramento de Porte
              {activeTab === 'cota-aprendizagem' && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-white rounded-full"></span>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Modal de CNAEs e Atividades - Apenas na aba CNAE */}
      {activeTab === 'cnae' && showModalCNAEAtividades && clienteModalCNAEAtividades && (
        <div 
          className="fixed inset-0 flex items-center justify-center bg-black bg-opacity-50 p-4" 
          style={{ zIndex: 9999, position: 'fixed', top: 0, left: 0, right: 0, bottom: 0 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowModalCNAEAtividades(false);
              setClienteModalCNAEAtividades(null);
            }
          }}
        >
          <div 
            className="bg-white rounded-2xl shadow-2xl max-w-4xl w-full max-h-[90vh] overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-6 py-4 bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 border-b border-gray-200">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-xl font-bold text-white">
                    {displayUppercase(clienteModalCNAEAtividades.razao_social || clienteModalCNAEAtividades.nome, 'Cliente')}
                  </h2>
                  <p className="text-sm text-blue-100 mt-1">
                    CNPJ: {clienteModalCNAEAtividades.cnpj_limpo || clienteModalCNAEAtividades.cnpj || '—'}
                  </p>
                </div>
                <button
                  onClick={() => {
                    setShowModalCNAEAtividades(false);
                    setClienteModalCNAEAtividades(null);
                    setFiltroCNAEModal('');
                  }}
                  className="p-2 text-white hover:bg-white/20 rounded-lg transition-colors"
                >
                  <XMarkIcon className="h-6 w-6" />
                </button>
              </div>
            </div>

            {/* Content */}
            <div 
              className="flex-1 overflow-y-auto p-6 scrollbar-thin scrollbar-thumb-gray-400 scrollbar-track-gray-100" 
              style={{ 
                maxHeight: 'calc(90vh - 240px)',
                scrollbarWidth: 'thin',
                scrollbarColor: '#9CA3AF #F3F4F6'
              }}
            >
              {(() => {
                // Função para verificar se uma atividade corresponde ao filtro
                const correspondeAoFiltro = (codigo: string, descricao: string): boolean => {
                  if (!filtroCNAEModal.trim()) return true;
                  
                  let filtro = filtroCNAEModal.trim().toLowerCase();
                  
                  // Se o filtro contém espaços (nome composto), usar apenas a primeira palavra
                  if (filtro.includes(' ')) {
                    filtro = filtro.split(' ')[0];
                  }
                  
                  const codigoStr = String(codigo || '').replace(/[.\-\/]/g, '');
                  const descricaoStr = String(descricao || '').toLowerCase();
                  
                  // Verificar se o filtro corresponde aos 2 primeiros dígitos do código
                  if (filtro.length >= 2 && /^\d+$/.test(filtro)) {
                    const doisPrimeirosDigitos = codigoStr.substring(0, 2);
                    if (doisPrimeirosDigitos === filtro) {
                      return true;
                    }
                  }
                  
                  // Verificar se o filtro (primeira palavra) está na descrição
                  if (descricaoStr.includes(filtro)) {
                    return true;
                  }
                  
                  return false;
                };

                // Atividade principal sempre é exibida (não precisa de filtro)
                const atividadePrincipalFiltrada = clienteModalCNAEAtividades.atividade_principal_code;

                // Filtrar atividades secundárias
                let atividadesSecundariasFiltradas: any[] = [];
                if (clienteModalCNAEAtividades.atividades_secundarias) {
                  let atividadesSecundarias: any[] = [];
                  try {
                    const valor = clienteModalCNAEAtividades.atividades_secundarias;
                    if (typeof valor === 'string') {
                      atividadesSecundarias = JSON.parse(valor);
                    } else if (Array.isArray(valor)) {
                      atividadesSecundarias = valor;
                    }
                  } catch {
                    // Ignorar erros de parsing
                  }

                  atividadesSecundariasFiltradas = atividadesSecundarias.filter((atividade: any) => {
                    const codigo = atividade.code || atividade.codigo || '';
                    const descricao = atividade.text || atividade.descricao || atividade.texto || '';
                    return correspondeAoFiltro(codigo, descricao);
                  });
                }

                const temResultados = atividadePrincipalFiltrada || atividadesSecundariasFiltradas.length > 0;

                return (
                  <>
                    {/* Atividade Principal */}
                    {atividadePrincipalFiltrada && (
                <div className="mb-6">
                  <h3 className="text-lg font-semibold text-gray-900 mb-3 flex items-center gap-2">
                    <BuildingOfficeIcon className="h-5 w-5 text-blue-600" />
                    Atividade Principal
                  </h3>
                  <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                    <div className="flex items-start gap-3">
                      <div className="flex-shrink-0">
                        <span className="inline-flex items-center px-3 py-1 rounded-full text-sm font-semibold bg-blue-600 text-white">
                          {clienteModalCNAEAtividades.atividade_principal_code}
                        </span>
                      </div>
                      <div className="flex-1">
                        <p className="text-sm text-gray-700">
                          {clienteModalCNAEAtividades.atividade_principal_text || '—'}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
                    )}

                    {/* Atividades Secundárias */}
                    {clienteModalCNAEAtividades.atividades_secundarias && (
                      <div className="mb-6">
                        <div className="flex items-center justify-between mb-3">
                          <h3 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
                            <BuildingOfficeIcon className="h-5 w-5 text-purple-600" />
                            Atividades Secundárias
                            <span className="text-sm font-normal text-gray-500">
                              ({atividadesSecundariasFiltradas.length}
                              {filtroCNAEModal && clienteModalCNAEAtividades.atividades_secundarias && 
                               Array.isArray(clienteModalCNAEAtividades.atividades_secundarias) &&
                               ` de ${clienteModalCNAEAtividades.atividades_secundarias.length}`}
                              )
                            </span>
                          </h3>
                        </div>
                        
                        {/* Campo de busca dentro da seção de Atividades Secundárias */}
                        <div className="mb-3 flex items-center gap-2">
                          <div className="flex-1 flex items-center gap-2 px-3 py-2 border border-gray-300 rounded-lg bg-white">
                            <MagnifyingGlassIcon className="h-4 w-4 text-gray-400 flex-shrink-0" />
                            <input
                              type="text"
                              value={filtroCNAEModal}
                              onChange={(e) => setFiltroCNAEModal(e.target.value)}
                              placeholder="Buscar por nome ou 2 primeiros dígitos (ex: 77 ou Aluguel)"
                              className="flex-1 text-sm focus:outline-none"
                            />
                            {filtroCNAEModal && (
                              <button
                                onClick={() => setFiltroCNAEModal('')}
                                className="text-gray-400 hover:text-gray-600 transition-colors flex-shrink-0"
                                title="Limpar filtro"
                              >
                                <XMarkIcon className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        </div>
                        
                        {atividadesSecundariasFiltradas.length > 0 ? (
                          <div 
                            className="space-y-3 overflow-y-auto pr-2 scrollbar-thin scrollbar-thumb-purple-500 scrollbar-track-purple-100" 
                            style={{ 
                              maxHeight: '400px',
                              scrollbarWidth: 'thin',
                              scrollbarColor: '#9333EA #F3F4F6'
                            }}
                          >
                            {atividadesSecundariasFiltradas.map((atividade: any, index: number) => (
                              <div key={index} className="bg-purple-50 border border-purple-200 rounded-lg p-4">
                                <div className="flex items-start gap-3">
                                  <div className="flex-shrink-0">
                                    <span className="inline-flex items-center px-3 py-1 rounded-full text-sm font-semibold bg-purple-600 text-white">
                                      {atividade.code || atividade.codigo || '—'}
                                    </span>
                                  </div>
                                  <div className="flex-1">
                                    <p className="text-sm text-gray-700">
                                      {atividade.text || atividade.descricao || atividade.texto || '—'}
                                    </p>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : filtroCNAEModal ? (
                          <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4 text-center">
                            <p className="text-sm text-gray-600">
                              Nenhuma atividade secundária encontrada com o filtro "{filtroCNAEModal}"
                            </p>
                          </div>
                        ) : null}
                      </div>
                    )}

                    {/* Mensagem se não houver atividades */}
                    {!clienteModalCNAEAtividades.atividade_principal_code && 
                     !clienteModalCNAEAtividades.atividades_secundarias && (
                      <div className="bg-gray-50 border border-gray-200 rounded-lg p-8 text-center">
                        <BuildingOfficeIcon className="h-12 w-12 text-gray-400 mx-auto mb-3" />
                        <p className="text-gray-500">Nenhuma atividade cadastrada para este cliente</p>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>

            {/* Footer */}
            <div className="px-6 py-4 border-t border-gray-200 bg-gray-50 flex items-center justify-end gap-3">
              <button
                onClick={() => {
                  setShowModalCNAEAtividades(false);
                  setClienteModalCNAEAtividades(null);
                  setFiltroCNAEModal('');
                }}
                className="px-4 py-2 text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
              >
                Fechar
              </button>
              <button
                onClick={handleVerMaisCliente}
                className="px-6 py-2 bg-gradient-to-r from-blue-600 to-indigo-600 text-white rounded-lg hover:from-blue-700 hover:to-indigo-700 transition-all shadow-md hover:shadow-lg font-semibold"
              >
                Ver Mais
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Visualização Detalhada do Cliente */}
      {visualizandoCliente && (
        <>
          {/* Overlay transparente para detectar cliques fora do card */}
          <div
            className="fixed inset-0 z-40"
            onClick={() => {
              setVisualizandoCliente(null);
              setSearch('');
              setSearchFaturamento('');
              setDebouncedSearch('');
              const params = new URLSearchParams(location.search);
              params.delete('clienteId');
              params.delete('cnpj');
              navigate({ search: params.toString() }, { replace: true });
            }}
          />
          {/* Card do cliente - layout moderno */}
          <div 
            className="relative z-50 bg-white rounded-2xl shadow-xl border border-gray-200/80 overflow-hidden mb-6"
            onClick={(e) => e.stopPropagation()}
          >
          {/* Header moderno: fundo neutro, tipografia clara, botões em destaque */}
          <div className="px-6 sm:px-8 py-6 bg-slate-50 border-b border-slate-200/80">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="flex items-center gap-4 min-w-0">
                <div className="flex-shrink-0 w-12 h-12 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center shadow-lg shadow-indigo-500/25">
                  <BuildingOfficeIcon className="w-6 h-6 text-white" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-xl sm:text-2xl font-bold text-slate-800 truncate">
                    {displayUppercase(visualizandoCliente.razao_social || visualizandoCliente.nome, 'Cliente')}
                  </h2>
                  {(visualizandoCliente.cnpj_limpo || visualizandoCliente.cnpj) && (
                    <p className="text-sm text-slate-500 font-mono mt-0.5">
                      {displayCNPJ(visualizandoCliente.cnpj_limpo || visualizandoCliente.cnpj || '')}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 sm:gap-3 flex-shrink-0">
                <button
                  onClick={async () => {
                    if (!visualizandoCliente?.cnpj_limpo && !visualizandoCliente?.cnpj) {
                      toast.error('CNPJ não disponível para atualização');
                      return;
                    }
                    const cnpj = visualizandoCliente.cnpj_limpo || visualizandoCliente.cnpj?.replace(/\D/g, '') || '';
                    
                    // Validação detalhada de CNPJ
                    if (!cnpj || cnpj.trim() === '') {
                      toast.error('CNPJ não disponível para atualização');
                      return;
                    }
                    
                    if (cnpj.length !== 14) {
                      toast.error(`CNPJ inválido. Deve conter 14 dígitos. Encontrado: ${cnpj.length} dígitos.`);
                      return;
                    }
                    
                    if (!/^\d{14}$/.test(cnpj)) {
                      toast.error('CNPJ inválido. Deve conter apenas números.');
                      return;
                    }
                    
                    // Mostrar aviso informativo (sem confirmação)
                    toast.info('Atualizando dados do cliente com informações da Receita Federal...', 3000);
                    
                    try {
                      setAtualizandoCliente(true);
                      
                      // Importar dados da ReceitaWS
                      const resp = await clientesService.importarReceitaWS(cnpj, true);
                      
                      if (resp.success && resp.data) {
                        // Recarregar os dados do cliente atualizado
                        const clienteResp = await clientesService.obterCliente(visualizandoCliente.id!);
                        const clienteAtualizado = (clienteResp as any)?.data || clienteResp;
                        setVisualizandoCliente(clienteAtualizado as Cliente);
                        
                        // Verificar se regime_tributario está vazio ou nulo
                        const regimeTributario = (clienteAtualizado as any)?.regime_tributario;
                        if (!regimeTributario || regimeTributario.trim() === '' || regimeTributario.trim().toUpperCase() === 'A DEFINIR') {
                          // Abrir modal para selecionar regime tributário
                          setClienteParaRegime(clienteAtualizado as Cliente);
                          setRegimeSelecionado('');
                          setShowRegimeModal(true);
                        } else {
                          toast.success('Dados atualizados com sucesso!');
                        }
                      } else {
                        toast.error(resp.error || 'Erro ao atualizar dados da Receita');
                      }
                    } catch (error: any) {
                      console.error('Erro ao atualizar cliente:', error);
                      
                      // Mensagens de erro mais específicas
                      let errorMessage = 'Erro ao atualizar dados';
                      
                      if (error?.response?.data?.error) {
                        errorMessage = error.response.data.error;
                      } else if (error?.message?.toLowerCase().includes('cnpj')) {
                        errorMessage = 'CNPJ inválido ou não encontrado na Receita Federal';
                      } else if (error?.message?.toLowerCase().includes('timeout')) {
                        errorMessage = 'Erro de conexão com a Receita Federal. Tente novamente.';
                      } else if (error?.response?.status === 404) {
                        errorMessage = 'Empresa não encontrada na Receita Federal';
                      } else if (error?.message) {
                        errorMessage = error.message;
                      }
                      
                      toast.error(errorMessage, 6000);
                    } finally {
                      setAtualizandoCliente(false);
                    }
                  }}
                  disabled={atualizandoCliente}
                  className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded-xl font-medium text-sm transition-all duration-200 flex items-center gap-2 shadow-sm hover:shadow"
                >
                  <ArrowPathIcon className={`h-4 w-4 ${atualizandoCliente ? 'animate-spin' : ''}`} />
                  {atualizandoCliente ? 'Atualizando...' : 'Atualizar'}
                </button>
                <button
                  onClick={() => {
                    setVisualizandoCliente(null);
                    setSearch('');
                    setSearchFaturamento('');
                    setDebouncedSearch('');
                    const params = new URLSearchParams(location.search);
                    params.delete('clienteId');
                    params.delete('cnpj');
                    navigate({ search: params.toString() }, { replace: true });
                  }}
                  className="px-4 py-2.5 bg-white text-slate-700 hover:bg-slate-100 border border-slate-300 rounded-xl font-medium text-sm transition-all duration-200 flex items-center gap-2"
                >
                  <ArrowLeftIcon className="h-4 w-4" />
                  Voltar
                </button>
              </div>
            </div>
          </div>
          <div className="p-6 sm:p-8 bg-white">
            {/* Rede - card moderno (primeiro) */}
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden mb-6 border-l-4 border-l-sky-500">
              <div className="px-5 py-4 border-b border-slate-100 bg-slate-50/50">
                <h3 className="text-sm font-semibold text-slate-800">Rede</h3>
              </div>
              <div className="p-5">
                <label className="block text-xs font-medium text-slate-500 mb-2">Nome da pasta na Rede</label>
                <div className="flex flex-wrap items-stretch rounded-xl border border-slate-200 bg-slate-50/50 overflow-hidden focus-within:ring-2 focus-within:ring-indigo-500 focus-within:border-indigo-500">
                  <span className="inline-flex items-center px-3 py-2.5 text-sm text-slate-500 bg-slate-100 border-r border-slate-200 whitespace-nowrap">
                    {PREFIXO_PASTA_REDE}
                  </span>
                  <input
                    type="text"
                    placeholder="Nome da pasta"
                    value={suffixRede((visualizandoCliente as any).nome_pasta_rede)}
                    onChange={(e) => setVisualizandoCliente(prev => prev ? { ...prev, nome_pasta_rede: fullPathRede(e.target.value) || undefined } as Cliente : null)}
                    onBlur={async () => {
                      if (!visualizandoCliente?.id) return;
                      const valor = fullPathRede(suffixRede((visualizandoCliente as any).nome_pasta_rede));
                      try {
                        await updateClienteById(visualizandoCliente.id, { nome_pasta_rede: valor || null } as Partial<Cliente>);
                        toast.success('Rede atualizada.');
                      } catch (err: any) {
                        const msg = err?.response?.data?.error ?? err?.message ?? 'Erro ao salvar Rede.';
                        const isMigration = /não existe no banco|Nenhum campo para atualizar/i.test(msg);
                        toast.error(isMigration ? 'Não foi possível salvar a pasta na Rede. Execute a migration 019 no banco (coluna nome_pasta_rede).' : msg);
                      }
                    }}
                    className="flex-1 min-w-[140px] px-3 py-2.5 text-sm text-slate-800 bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => abrirPastaRede((visualizandoCliente as any).nome_pasta_rede, toast)}
                    className="inline-flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium text-indigo-600 bg-indigo-50 border-l border-slate-200 hover:bg-indigo-100 focus:outline-none"
                    title="Abrir pasta no Windows Explorer (ou copiar caminho)"
                  >
                    <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
                    </svg>
                    Abrir pasta
                  </button>
                </div>
              </div>
            </div>

            {/* Informações Básicas - card moderno */}
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden mb-6 border-l-4 border-l-indigo-500">
              <div className="px-5 py-4 border-b border-slate-100 bg-slate-50/50">
                <h3 className="text-sm font-semibold text-slate-800">Informações Básicas</h3>
              </div>
              <div className="p-5">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-5">
                  <div className="group">
                    <label className="block text-xs font-medium text-slate-500 mb-1">Razão Social</label>
                    <div className="px-3 py-2 rounded-lg bg-slate-50 text-slate-800 text-sm font-medium">
                      {displayUppercase(visualizandoCliente.razao_social || visualizandoCliente.nome, '—')}
                    </div>
                  </div>
                  <div className="group">
                    <label className="block text-xs font-medium text-slate-500 mb-1">CNPJ</label>
                    <div className="px-3 py-2 rounded-lg bg-slate-50 text-slate-800 text-sm font-mono">
                      {displayCNPJ(visualizandoCliente.cnpj_limpo || visualizandoCliente.cnpj || '')}
                    </div>
                  </div>
                  <div className="group md:col-span-2">
                    <label className="block text-xs font-medium text-slate-500 mb-1">Código SCI</label>
                    <div className="flex gap-2 flex-wrap items-center">
                      <div className={`flex-1 min-w-[120px] px-3 py-2 rounded-lg text-sm ${
                        visualizandoCliente.codigo_sci 
                          ? 'bg-indigo-50 text-indigo-700 font-semibold' 
                          : 'bg-slate-50 text-slate-400 italic'
                      }`}>
                        {visualizandoCliente.codigo_sci || 'Não cadastrado'}
                      </div>
                      {visualizandoCliente?.id && (
                        <button
                          type="button"
                          onClick={async () => {
                            if (!visualizandoCliente?.id) return;
                            setAtualizandoCodigoSCI(true);
                            try {
                              const result = await clientesService.atualizarCodigoSCI(visualizandoCliente.id);
                              if (result.success && result.data) {
                                setVisualizandoCliente({
                                  ...visualizandoCliente,
                                  codigo_sci: result.data.codigo_sci || result.data.cliente?.codigo_sci
                                });
                                loadClientes().catch(err => console.error('[Clientes] Erro ao recarregar lista:', err));
                                toast.success(result.message || 'Código SCI atualizado com sucesso');
                              } else {
                                toast.error(result.error || 'Erro ao atualizar código SCI');
                              }
                            } catch (error: any) {
                              console.error('[Clientes] Erro ao atualizar código SCI:', error);
                              toast.error(error.response?.data?.error || error.message || 'Erro ao atualizar código SCI');
                            } finally {
                              setAtualizandoCodigoSCI(false);
                            }
                          }}
                          disabled={atualizandoCodigoSCI}
                          className="px-3 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:bg-slate-300 disabled:cursor-not-allowed transition-colors flex items-center gap-2 text-sm font-medium"
                        >
                          <ArrowPathIcon className={`h-4 w-4 ${atualizandoCodigoSCI ? 'animate-spin' : ''}`} />
                          Atualizar
                        </button>
                      )}
                    </div>
                  </div>
                  {(visualizandoCliente as any).fantasia && (
                    <div className="group">
                      <label className="block text-xs font-medium text-slate-500 mb-1">Fantasia</label>
                      <div className="px-3 py-2 rounded-lg bg-slate-50 text-slate-800 text-sm">
                        {displayUppercase((visualizandoCliente as any).fantasia)}
                      </div>
                    </div>
                  )}
                  {(visualizandoCliente as any).tipo_empresa && (
                    <div className="group">
                      <label className="block text-xs font-medium text-slate-500 mb-1">Tipo de Empresa</label>
                      <div className="px-3 py-2 rounded-lg bg-slate-50 text-slate-800 text-sm">
                        {(visualizandoCliente as any).tipo_empresa}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Dados Cadastrais - card moderno */}
            {((visualizandoCliente as any).situacao_cadastral || (visualizandoCliente as any).porte || (visualizandoCliente as any).natureza_juridica) && (
              <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden mb-6 border-l-4 border-l-violet-500">
                <div className="px-5 py-4 border-b border-slate-100 bg-slate-50/50">
                  <h3 className="text-sm font-semibold text-slate-800">Dados Cadastrais</h3>
                </div>
                <div className="p-5">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-5">
                    {(visualizandoCliente as any).situacao_cadastral && (
                      <div className="group">
                        <label className="block text-xs font-medium text-slate-500 mb-1">Situação</label>
                        <div className="px-3 py-2 rounded-lg bg-slate-50 text-slate-800 text-sm">
                          {(visualizandoCliente as any).situacao_cadastral}
                        </div>
                      </div>
                    )}
                    {(visualizandoCliente as any).porte && (
                      <div className="group">
                        <label className="block text-xs font-medium text-slate-500 mb-1">Porte</label>
                        <div className="px-3 py-2 rounded-lg bg-slate-50 text-slate-800 text-sm">
                          {(visualizandoCliente as any).porte}
                        </div>
                      </div>
                    )}
                    {(visualizandoCliente as any).natureza_juridica && (
                      <div className="group md:col-span-2">
                        <label className="block text-xs font-medium text-slate-500 mb-1">Natureza Jurídica</label>
                        <div className="px-3 py-2 rounded-lg bg-slate-50 text-slate-800 text-sm">
                          {(visualizandoCliente as any).natureza_juridica}
                        </div>
                      </div>
                    )}
                    {(visualizandoCliente as any).atividade_principal_text && (
                      <div className="group md:col-span-2">
                        <label className="block text-xs font-medium text-slate-500 mb-1">Atividade Principal</label>
                        <div className="flex flex-wrap items-stretch gap-2">
                          <div className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-slate-50 text-slate-800 text-sm">
                            {(visualizandoCliente as any).atividade_principal_text}
                          </div>
                          {(visualizandoCliente as any).atividade_principal_code && (
                            <span className="px-3 py-2 text-xs font-mono text-slate-600 bg-slate-100 rounded-lg whitespace-nowrap">
                              {(visualizandoCliente as any).atividade_principal_code}
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Datas e Situação - card moderno */}
            {((visualizandoCliente as any).abertura || (visualizandoCliente as any).data_situacao || (visualizandoCliente as any).receita_ws_consulta_em) && (
              <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden mb-6 border-l-4 border-l-emerald-500">
                <div className="px-5 py-4 border-b border-slate-100 bg-slate-50/50">
                  <h3 className="text-sm font-semibold text-slate-800">Datas e Situação</h3>
                </div>
                <div className="p-5">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-5">
                    {(visualizandoCliente as any).abertura && (
                      <div className="group">
                        <label className="block text-xs font-medium text-slate-500 mb-1">Abertura</label>
                        <div className="px-3 py-2 rounded-lg bg-slate-50 text-slate-800 text-sm">
                          {formatDateABNT((visualizandoCliente as any).abertura)}
                        </div>
                      </div>
                    )}
                    {(visualizandoCliente as any).data_situacao && (
                      <div className="group">
                        <label className="block text-xs font-medium text-slate-500 mb-1">Data Situação</label>
                        <div className="px-3 py-2 rounded-lg bg-slate-50 text-slate-800 text-sm">
                          {formatDateABNT((visualizandoCliente as any).data_situacao)}
                        </div>
                      </div>
                    )}
                    {(visualizandoCliente as any).receita_ws_consulta_em && (
                      <div className="group md:col-span-2">
                        <label className="block text-xs font-medium text-slate-500 mb-1">Última consulta (Receita)</label>
                        <div className="px-3 py-2 rounded-lg bg-slate-50 text-slate-800 text-sm">
                          {formatDateTimeABNT((visualizandoCliente as any).receita_ws_consulta_em)}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Endereço - card moderno */}
            {((visualizandoCliente as any).logradouro || (visualizandoCliente as any).municipio || (visualizandoCliente as any).cep) && (
              <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden mb-6 border-l-4 border-l-amber-500">
                <div className="px-5 py-4 border-b border-slate-100 bg-slate-50/50">
                  <h3 className="text-sm font-semibold text-slate-800">Endereço</h3>
                </div>
                <div className="p-5">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-5">
                    {(visualizandoCliente as any).logradouro && (
                      <div className="group md:col-span-2">
                        <label className="block text-xs font-medium text-slate-500 mb-1">Logradouro</label>
                        <div className="px-3 py-2 rounded-lg bg-slate-50 text-slate-800 text-sm">
                          {(visualizandoCliente as any).logradouro}
                        </div>
                      </div>
                    )}
                    {(visualizandoCliente as any).numero && (
                      <div className="group">
                        <label className="block text-xs font-medium text-slate-500 mb-1">Número</label>
                        <div className="px-3 py-2 rounded-lg bg-slate-50 text-slate-800 text-sm">
                          {(visualizandoCliente as any).numero}
                        </div>
                      </div>
                    )}
                    {(visualizandoCliente as any).complemento && (
                      <div className="group">
                        <label className="block text-xs font-medium text-slate-500 mb-1">Complemento</label>
                        <div className="px-3 py-2 rounded-lg bg-slate-50 text-slate-800 text-sm">
                          {(visualizandoCliente as any).complemento}
                        </div>
                      </div>
                    )}
                    {(visualizandoCliente as any).bairro && (
                      <div className="group">
                        <label className="block text-xs font-medium text-slate-500 mb-1">Bairro</label>
                        <div className="px-3 py-2 rounded-lg bg-slate-50 text-slate-800 text-sm">
                          {(visualizandoCliente as any).bairro}
                        </div>
                      </div>
                    )}
                    {(visualizandoCliente as any).municipio && (
                      <div className="group">
                        <label className="block text-xs font-medium text-slate-500 mb-1">Município</label>
                        <div className="px-3 py-2 rounded-lg bg-slate-50 text-slate-800 text-sm">
                          {(visualizandoCliente as any).municipio}
                        </div>
                      </div>
                    )}
                    {(visualizandoCliente as any).uf && (
                      <div className="group">
                        <label className="block text-xs font-medium text-slate-500 mb-1">UF</label>
                        <div className="px-3 py-2 rounded-lg bg-slate-50 text-slate-800 text-sm">
                          {(visualizandoCliente as any).uf}
                        </div>
                      </div>
                    )}
                    {(visualizandoCliente as any).cep && (
                      <div className="group">
                        <label className="block text-xs font-medium text-slate-500 mb-1">CEP</label>
                        <div className="px-3 py-2 rounded-lg bg-slate-50 text-slate-800 text-sm font-mono">
                          {(visualizandoCliente as any).cep}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Contato - card moderno */}
            {((visualizandoCliente as any).receita_email || (visualizandoCliente as any).receita_telefone) && (
              <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden mb-6 border-l-4 border-l-rose-500">
                <div className="px-5 py-4 border-b border-slate-100 bg-slate-50/50">
                  <h3 className="text-sm font-semibold text-slate-800">Contato</h3>
                </div>
                <div className="p-5">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-5">
                    {(visualizandoCliente as any).receita_email && (
                      <div className="group">
                        <label className="block text-xs font-medium text-slate-500 mb-1">E-mail (Receita)</label>
                        <div className="px-3 py-2 rounded-lg bg-slate-50 text-slate-800 text-sm">
                          {displayUppercase((visualizandoCliente as any).receita_email)}
                        </div>
                      </div>
                    )}
                    {(visualizandoCliente as any).receita_telefone && (
                      <div className="group">
                        <label className="block text-xs font-medium text-slate-500 mb-1">Telefone (Receita)</label>
                        <div className="px-3 py-2 rounded-lg bg-slate-50 text-slate-800 text-sm">
                          {displayUppercase((visualizandoCliente as any).receita_telefone)}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Informações Financeiras e Tributárias - card moderno */}
            {visualizandoCliente && (
              <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden mb-6 border-l-4 border-l-teal-500">
                <div className="px-5 py-4 border-b border-slate-100 bg-slate-50/50">
                  <h3 className="text-sm font-semibold text-slate-800">Informações Financeiras e Tributárias</h3>
                </div>
                <div className="p-5">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-5">
                    {(visualizandoCliente as any).capital_social && (
                      <div className="group">
                        <label className="block text-xs font-medium text-slate-500 mb-1">Capital Social</label>
                        <div className="px-3 py-2 rounded-lg bg-slate-50 text-slate-800 text-sm">
                          {(visualizandoCliente as any).capital_social}
                        </div>
                      </div>
                    )}
                    <div className="group">
                      <label className="block text-xs font-medium text-slate-500 mb-1">Regime tributário</label>
                      {(() => {
                        const regime = (visualizandoCliente as any).regime_tributario || '';
                        const opcoes = ['SIMPLES NACIONAL', 'LUCRO PRESUMIDO', 'LUCRO REAL'];
                        const valorSelect = opcoes.includes(regime) ? regime : '';
                        return (
                          <select
                            value={valorSelect}
                            onChange={async (e) => {
                              const v = e.target.value;
                              if (!visualizandoCliente?.id) return;
                              const valorSalvar = v === '' ? 'A DEFINIR' : v;
                              const optanteDerivado = /simples/i.test(valorSalvar);
                              try {
                                await updateClienteById(visualizandoCliente.id, { regime_tributario: valorSalvar } as Partial<Cliente>);
                                setVisualizandoCliente(prev => prev ? { ...prev, regime_tributario: valorSalvar, simples_optante: optanteDerivado } as Cliente : null);
                                toast.success('Regime tributário atualizado.');
                              } catch (err: any) {
                                toast.error(err?.response?.data?.error ?? err?.message ?? 'Erro ao salvar.');
                              }
                            }}
                            className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-slate-800 text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 uppercase"
                          >
                            <option value="">SELECIONE</option>
                            <option value="SIMPLES NACIONAL">SIMPLES NACIONAL</option>
                            <option value="LUCRO PRESUMIDO">LUCRO PRESUMIDO</option>
                            <option value="LUCRO REAL">LUCRO REAL</option>
                          </select>
                        );
                      })()}
                    </div>
                    <div className="group md:col-span-2">
                      <label className="block text-xs font-medium text-slate-500 mb-1">Benefícios Fiscais</label>
                      {(() => {
                        const raw = String((visualizandoCliente as any).beneficios_fiscais ?? '').trim();
                        const lista = raw ? raw.split(',').map(b => b.trim()).filter(Boolean) : [];
                        const salvar = async (novaLista: string[]) => {
                          if (!visualizandoCliente?.id) return;
                          const valor = novaLista.length ? novaLista.join(', ') : null;
                          try {
                            await updateClienteById(visualizandoCliente.id, { beneficios_fiscais: valor } as Partial<Cliente>);
                            setVisualizandoCliente(prev => prev ? { ...prev, beneficios_fiscais: valor } as Cliente : null);
                            toast.success('Benefícios fiscais atualizados.');
                          } catch (err: any) {
                            toast.error(err?.response?.data?.error ?? err?.message ?? 'Erro ao salvar.');
                          }
                        };
                        // Adiciona um tipo já existente (clicado na lista) — sem risco de digitação errada.
                        const adicionarTipo = (tipo: string) => {
                          const novo = tipo.trim().toUpperCase();
                          if (!novo || lista.map(b => b.toUpperCase()).includes(novo)) return;
                          salvar([...lista, novo]);
                        };
                        // Adiciona um benefício digitado no input (para tipos novos que ainda não existem).
                        const adicionar = async () => {
                          const digitado = novoBeneficioInput.trim().toUpperCase();
                          // Quem digita o nome de exibição (ex.: COMPETE ATACADISTA) está escolhendo o tipo oficial.
                          const novo = tiposBeneficioDistintos.find(t => nomeExibicaoBeneficio(t).toUpperCase() === digitado) ?? digitado;
                          if (!novo) return;
                          if (lista.map(b => b.toUpperCase()).includes(novo)) {
                            toast.warning('Este benefício já está cadastrado.');
                            return;
                          }
                          setNovoBeneficioInput('');
                          // Persiste o tipo na tabela mestra (upsert). Se falhar, ainda salva no cliente.
                          try {
                            await beneficiosService.criarTipo(novo);
                          } catch (err: any) {
                            toast.error(err?.response?.data?.error ?? err?.message ?? 'Erro ao registrar o tipo de benefício.');
                          }
                          // Reflete na lista mestra local para aparecer imediatamente nas sugestões.
                          if (!tiposBeneficioDistintos.includes(novo)) {
                            setTiposBeneficioDistintos(prev => [...prev, novo].sort((a, b) => a.localeCompare(b, 'pt-BR')));
                          }
                          salvar([...lista, novo]);
                        };
                        const remover = (idx: number) => salvar(lista.filter((_, i) => i !== idx));
                        // Sugestões (autocomplete): tipos existentes que este cliente ainda não possui,
                        // filtrados pelo texto digitado no input. Input vazio → mostra todos os disponíveis.
                        const termo = novoBeneficioInput.trim().toUpperCase();
                        const jaTem = lista.map(b => b.toUpperCase());
                        const disponiveis = tiposBeneficioDistintos.filter(
                          t => !jaTem.includes(t) && (termo === '' || t.includes(termo) || nomeExibicaoBeneficio(t).toUpperCase().includes(termo))
                        );
                        // Se o texto digitado já corresponde exatamente a um tipo existente, não precisa do botão "criar novo".
                        const termoJaExiste = termo !== '' && tiposBeneficioDistintos.some(t => t === termo || nomeExibicaoBeneficio(t).toUpperCase() === termo);
                        return (
                          <div className="rounded-lg bg-slate-50 border border-slate-200 p-2 space-y-2">
                            <div className="flex flex-wrap gap-1 min-h-[24px] items-center">
                              {lista.length > 0 ? lista.map((b, i) => (
                                <span key={i} className="inline-flex items-center gap-1 px-2 py-0.5 bg-emerald-100 text-emerald-700 rounded text-xs font-medium uppercase" title={b}>
                                  {nomeExibicaoBeneficio(b)}
                                  <button
                                    type="button"
                                    onClick={() => remover(i)}
                                    className="text-emerald-600 hover:text-red-600 transition-colors"
                                    title="Remover benefício"
                                  >
                                    <XMarkIcon className="h-3 w-3" />
                                  </button>
                                </span>
                              )) : (
                                <span className="text-gray-400 text-xs">Nenhum benefício cadastrado</span>
                              )}
                            </div>

                            {/* Campo de busca/adição — digitar filtra as sugestões abaixo (autocomplete) */}
                            <div className="flex gap-1 pt-1 border-t border-slate-200">
                              <input
                                value={novoBeneficioInput}
                                onChange={(e) => setNovoBeneficioInput(e.target.value)}
                                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); adicionar(); } }}
                                placeholder="Digite para buscar ou cadastrar um benefício..."
                                className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-200 bg-white text-slate-800 text-xs uppercase focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                              />
                              <button
                                type="button"
                                onClick={adicionar}
                                disabled={termo === ''}
                                className="px-3 py-1 bg-emerald-600 text-white rounded text-xs font-medium hover:bg-emerald-700 transition-colors whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
                              >
                                Adicionar
                              </button>
                            </div>

                            {/* Sugestões clicáveis (evita erro de digitação). Filtram conforme o texto digitado. */}
                            {disponiveis.length > 0 ? (
                              <div>
                                <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wide mb-1">
                                  {termo === '' ? 'Clique para adicionar' : 'Sugestões'}
                                </p>
                                <div className="flex flex-wrap gap-1">
                                  {disponiveis.map((t) => (
                                    <button
                                      key={t}
                                      type="button"
                                      onClick={() => { adicionarTipo(t); setNovoBeneficioInput(''); }}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 bg-white border border-emerald-300 text-emerald-700 rounded text-xs font-medium uppercase hover:bg-emerald-600 hover:text-white hover:border-emerald-600 transition-colors"
                                      title={`Adicionar ${nomeExibicaoBeneficio(t)}${nomeExibicaoBeneficio(t) !== t ? ` (${t})` : ''}`}
                                    >
                                      <PlusIcon className="h-3 w-3" />
                                      {nomeExibicaoBeneficio(t)}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            ) : (
                              termo !== '' && !termoJaExiste && (
                                <p className="text-[10px] text-slate-400">
                                  Nenhum benefício existente com "{termo}". Clique em <span className="font-semibold text-emerald-600">Adicionar</span> para cadastrar como novo.
                                </p>
                              )
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Sócios / QSA - card moderno */}
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden border-l-4 border-l-slate-500">
              <div className="px-5 py-4 border-b border-slate-100 bg-slate-50/50">
                <h3 className="text-sm font-semibold text-slate-800">Participação</h3>
              </div>
              <div className="p-5">
              {/* Aviso de mudança no quadro societário detectada pelo cartão CNPJ */}
              {(() => {
                const ausentes = ((visualizandoCliente as any).socios || []).filter(
                  (s: any) => s.ausente_no_cartao === true || s.ausente_no_cartao === 1
                );
                if (ausentes.length === 0) return null;
                return (
                  <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3">
                    <p className="text-sm font-semibold text-amber-900">
                      ⚠ Mudança no quadro societário detectada no cartão CNPJ
                    </p>
                    <p className="text-xs text-amber-800 mt-1">
                      {ausentes.length === 1 ? 'O sócio abaixo não consta' : `Os ${ausentes.length} sócios abaixo não constam`}{' '}
                      mais no cartão CNPJ da Receita Federal:{' '}
                      <strong>{ausentes.map((s: any) => s.nome).join(', ')}</strong>. O cadastro foi mantido
                      (com CPF e participação) para conferência — confirme a saída antes de excluir.
                    </p>
                  </div>
                );
              })()}

              {Array.isArray((visualizandoCliente as any).socios) && (visualizandoCliente as any).socios.length > 0 ? (
                <div
                  className="rounded-xl border border-slate-200 overflow-hidden bg-slate-50/30"
                  key={`socios-${visualizandoCliente.id}-${sociosRefreshKey}`}
                >
                  <table className="min-w-full divide-y divide-slate-200">
                    <thead className="bg-slate-100/80">
                      <tr>
                        <th className="px-4 py-3 text-left text-xs font-semibold text-slate-600 uppercase tracking-wider">Nome</th>
                        <th className="px-4 py-3 text-left text-xs font-semibold text-slate-600 uppercase tracking-wider">Porcentagem (%)</th>
                        <th className="px-4 py-3 text-left text-xs font-semibold text-slate-600 uppercase tracking-wider">Valor</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white">
                      {((visualizandoCliente as any).socios || []).map((s: any, idx: number) => {
                        const participacaoPercentual = s.participacao_percentual !== null && s.participacao_percentual !== undefined 
                          ? parseFloat(String(s.participacao_percentual)) 
                          : null;
                        const participacaoValor = s.participacao_valor !== null && s.participacao_valor !== undefined 
                          ? parseFloat(String(s.participacao_valor)) 
                          : null;
                        
                        const formatCurrency = (value: number | null) => {
                          if (value === null || isNaN(value)) return '—';
                          // Mostrar R$ 0,00 mesmo quando o valor for zero
                          return new Intl.NumberFormat('pt-BR', {
                            style: 'currency',
                            currency: 'BRL',
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          }).format(value);
                        };

                        const formatPercent = (value: number | null) => {
                          if (value === null || isNaN(value)) return '—';
                          return `${value.toFixed(2).replace('.', ',')}%`;
                        };

                        // Sócio que não consta mais no cartão CNPJ da ReceitaWS.
                        // Não é excluído do cadastro — fica sinalizado para conferência.
                        const ausenteNoCartao = s.ausente_no_cartao === true || s.ausente_no_cartao === 1;
                        const ausenteDesde = s.ausente_no_cartao_em
                          ? new Date(s.ausente_no_cartao_em).toLocaleDateString('pt-BR')
                          : null;

                        return (
                          <tr
                            key={s.id || idx}
                            className={
                              ausenteNoCartao
                                ? 'bg-amber-50 hover:bg-amber-100 transition-colors'
                                : 'hover:bg-slate-50 transition-colors'
                            }
                          >
                            <td className="px-4 py-3 text-sm font-medium text-slate-800">
                              {s.nome || s.Nome || s.name || '—'}
                              {ausenteNoCartao && (
                                <span
                                  title={
                                    ausenteDesde
                                      ? `Detectado em ${ausenteDesde}. O sócio foi mantido no cadastro para conferência.`
                                      : 'O sócio foi mantido no cadastro para conferência.'
                                  }
                                  className="ml-2 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 border border-amber-300 align-middle"
                                >
                                  ⚠ Não consta mais no cartão CNPJ
                                  {ausenteDesde ? ` (desde ${ausenteDesde})` : ''}
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-sm text-slate-600">{formatPercent(participacaoPercentual)}</td>
                            <td className="px-4 py-3 text-sm font-semibold text-slate-800">{formatCurrency(participacaoValor)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="px-4 py-6 text-sm text-slate-500 text-center bg-slate-50 rounded-xl border border-slate-200">
                  Nenhum sócio cadastrado
                </div>
              )}
            </div>
          </div>
          </div>
          </div>
        </>
      )}

      {/* Barra de Busca e Ações - Não exibir nas abas e-BEF, CNAE e Cota (que têm busca própria), nem quando o formulário estiver aberto, nem quando estiver visualizando cliente */}
      {activeTab !== 'e-bef' && activeTab !== 'cnae' && activeTab !== 'cota-aprendizagem' && !showForm && !visualizandoCliente && (
      <div className="bg-white rounded-2xl shadow-md border border-gray-100 p-6 mb-6 backdrop-blur-sm bg-opacity-95">
        <div className="flex flex-col md:flex-row md:flex-wrap gap-4 items-start md:items-center justify-between">
          <div className={`flex-1 ${activeTab === 'participacao' ? 'min-w-[200px]' : 'min-w-[260px]'} ${activeTab === 'faturamento-sci' ? 'max-w-2xl' : 'max-w-md'} w-full`}>
            <label className="flex items-center gap-2 text-sm font-semibold text-gray-700 mb-2 h-5">
              <MagnifyingGlassIcon className="h-4 w-4 text-blue-600" />
              Buscar Cliente
            </label>
            <div className="relative group">
              <MagnifyingGlassIcon className="absolute left-3 top-1/2 transform -translate-y-1/2 h-5 w-5 text-gray-400 group-focus-within:text-blue-500 transition-colors" />
              <input
                type="text"
                placeholder={
                  activeTab === 'clientes' 
                    ? 'Razão Social, Código SCI (até 3 dígitos) ou CNPJ' 
                    : activeTab === 'participacao'
                    ? 'Digite o CNPJ ou Razão Social para filtrar...'
                    : activeTab === 'faturamento-sci'
                    ? 'Buscar por CNPJ ou Razão Social...'
                    : 'Digite o CNPJ (14 dígitos)'
                }
                value={
                  activeTab === 'participacao' 
                    ? searchParticipacao 
                    : activeTab === 'faturamento-sci'
                    ? searchFaturamento
                    : search
                }
                onChange={(e) => {
                  if (activeTab === 'participacao') {
                    setSearchParticipacao(e.target.value);
                  } else if (activeTab === 'faturamento-sci') {
                    setSearchFaturamento(e.target.value);
                  } else {
                    setSearch(e.target.value);
                  }
                }}
                className="w-full h-12 pl-10 pr-10 border-2 border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all duration-200 bg-white focus:bg-white shadow-sm hover:shadow-md"
              />
              {((activeTab === 'participacao' ? searchParticipacao : activeTab === 'faturamento-sci' ? searchFaturamento : search)) && (
                <button
                  type="button"
                  onClick={() => {
                    if (activeTab === 'participacao') {
                      setSearchParticipacao('');
                    } else if (activeTab === 'faturamento-sci') {
                      setSearchFaturamento('');
                    } else {
                      setSearch('');
                    }
                  }}
                  className="absolute right-3 top-1/2 transform -translate-y-1/2 p-1 text-gray-400 hover:text-gray-600 rounded transition-colors"
                  title="Limpar busca"
                >
                  <XMarkIcon className="h-5 w-5" />
                </button>
              )}
            </div>
          </div>
          {activeTab === 'faturamento-sci' && portesDisponiveisFaturamento.length > 0 && (
            <div className="w-full md:w-72">
              <label className="flex items-center gap-2 text-sm font-semibold text-gray-700 mb-2 h-5">
                <FunnelIcon className="h-4 w-4 text-purple-600" />
                Porte da empresa
              </label>
              <div className="relative">
                <select
                  value={filtroPorteFaturamento}
                  onChange={(e) => setFiltroPorteFaturamento(e.target.value)}
                  className="w-full h-12 pl-10 pr-10 border-2 border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-purple-500 transition-all duration-200 bg-white shadow-sm hover:shadow-md appearance-none cursor-pointer font-medium text-gray-700 hover:border-purple-300"
                >
                  <option value="todos">Todos os portes ({clientesFaturamento.length})</option>
                  {portesDisponiveisFaturamento.map((p) => (
                    <option key={p.valor} value={p.valor}>
                      {p.rotulo} ({p.quantidade})
                    </option>
                  ))}
                </select>
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                  <FunnelIcon className="h-5 w-5 text-purple-500" />
                </div>
                <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none">
                  <ChevronDownIcon className="h-5 w-5 text-gray-400" />
                </div>
              </div>
            </div>
          )}
          {activeTab === 'faturamento-sci' && (
            // Espaçador com a mesma altura das labels: alinha a base do botão
            // com a base dos campos, em vez de centralizá-lo na linha.
            <div className="w-full md:w-auto">
              <span aria-hidden="true" className="hidden md:block h-5 mb-2" />
              <button
                onClick={() => {
                  // Preencher o campo de busca do modal com o valor do campo de busca principal
                  setTipoConsulta('anual');
                  setConsultaPersonalizada(prev => ({
                    ...prev,
                    busca: searchFaturamento,
                    dataInicial: '',
                    dataFinal: '',
                    anoSelecionado: '',
                    mesSelecionado: '',
                    anoMesSelecionado: '',
                  }));
                  setShowModalConsultaPersonalizada(true);
                }}
                className="w-full md:w-auto h-12 flex items-center justify-center gap-2 px-5 border-2 border-transparent bg-purple-600 text-white rounded-xl hover:bg-purple-700 text-sm font-semibold whitespace-nowrap shadow-sm hover:shadow-md transition-all"
              >
                <MagnifyingGlassIcon className="h-4 w-4" />
                Consulta Personalizada
              </button>
            </div>
          )}
          {activeTab === 'clientes' && (
            <div className="w-full md:w-64">
              <label className="flex items-center gap-2 text-sm font-semibold text-gray-700 mb-2 h-5">
                <FunnelIcon className="h-4 w-4 text-blue-600" />
                Ordenar
              </label>
              <div className="relative">
                <select
                  value={ordenacaoClientes}
                  onChange={(e) => {
                    const novaOrdenacao = e.target.value as 'a-z' | 'cnpj' | 'codigo-sci' | 'sem-cod-sci' | 'beneficio-fiscal' | 'sem-reg-trib' | 'itens-faltantes';
                    setOrdenacaoClientes(novaOrdenacao);
                    // Ao sair do modo "Benefício Fiscal", zera o filtro por tipo.
                    if (novaOrdenacao !== 'beneficio-fiscal') setFiltroTipoBeneficio('todos');
                  }}
                  className="w-full pl-10 pr-10 h-12 border-2 border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all duration-200 bg-white shadow-sm hover:shadow-md appearance-none cursor-pointer font-medium text-gray-700 hover:border-blue-300"
                >
                  <option value="a-z">A → Z</option>
                  <option value="cnpj">CNPJ ↑</option>
                  <option value="codigo-sci">Código SCI ↑</option>
                  <option value="sem-cod-sci">Sem Cód SCI</option>
                  <option value="beneficio-fiscal">Benefício Fiscal</option>
                  <option value="sem-reg-trib">Sem Reg. Trib.</option>
                  <option value="itens-faltantes">Itens Faltantes</option>
                </select>
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                  <FunnelIcon className="h-5 w-5 text-blue-500" />
                </div>
                <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none">
                  <ChevronDownIcon className="h-5 w-5 text-gray-400" />
                </div>
              </div>
            </div>
          )}
          {activeTab === 'clientes' && (
            <div className="w-full md:w-56">
              <label className="flex items-center gap-2 text-sm font-semibold text-gray-700 mb-2 h-5">
                <UserGroupIcon className="h-4 w-4 text-blue-600" />
                Cliente Ativo / Inativo
              </label>
              <div className="relative">
                <select
                  value={filtroAtivo}
                  onChange={(e) => {
                    setFiltroAtivo(e.target.value as 'ativos' | 'inativos' | 'todos');
                    setPage(1);
                  }}
                  className="w-full pl-10 pr-10 h-12 border-2 border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all duration-200 bg-white shadow-sm hover:shadow-md appearance-none cursor-pointer font-medium text-gray-700 hover:border-blue-300"
                >
                  <option value="ativos">Ativos</option>
                  <option value="inativos">Inativos</option>
                  <option value="todos">Todos</option>
                </select>
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                  <UserGroupIcon className="h-5 w-5 text-blue-500" />
                </div>
                <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none">
                  <ChevronDownIcon className="h-5 w-5 text-gray-400" />
                </div>
              </div>
            </div>
          )}
          {activeTab === 'clientes' && (
            <div className="w-full md:w-60 relative" ref={filtroRegimeRef}>
              <label className="flex items-center gap-2 text-sm font-semibold text-gray-700 mb-2 h-5">
                <FunnelIcon className="h-4 w-4 text-blue-600" />
                Regime Tributário
              </label>
              {(() => {
                const opcoesRegime = [
                  { valor: 'simples', label: 'Simples Nacional', curto: 'Simples', cor: 'bg-emerald-500' },
                  { valor: 'presumido', label: 'Lucro Presumido', curto: 'Presumido', cor: 'bg-blue-500' },
                  { valor: 'real', label: 'Lucro Real', curto: 'Real', cor: 'bg-purple-500' },
                ] as const;
                const resumo = filtroRegime.length === 0
                  ? 'Todos os regimes'
                  : opcoesRegime.filter((o) => filtroRegime.includes(o.valor)).map((o) => o.curto).join(', ');
                return (
                  <>
                    <button
                      type="button"
                      onClick={() => setFiltroRegimeAberto((v) => !v)}
                      aria-expanded={filtroRegimeAberto}
                      className={`w-full relative pl-10 pr-10 h-12 text-left border-2 rounded-xl bg-white shadow-sm hover:shadow-md transition-all duration-200 font-medium text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                        filtroRegimeAberto || filtroRegime.length > 0 ? 'border-blue-400' : 'border-gray-200 hover:border-blue-300'
                      }`}
                    >
                      <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                        <FunnelIcon className="h-5 w-5 text-blue-500" />
                      </span>
                      <span className="block truncate">{resumo}</span>
                      <span className="absolute inset-y-0 right-0 pr-3 flex items-center gap-1.5 pointer-events-none">
                        {filtroRegime.length > 0 && (
                          <span className="min-w-[1.25rem] h-5 px-1.5 rounded-full bg-blue-600 text-white text-xs font-bold flex items-center justify-center">
                            {filtroRegime.length}
                          </span>
                        )}
                        <ChevronDownIcon className={`h-5 w-5 text-gray-400 transition-transform duration-200 ${filtroRegimeAberto ? 'rotate-180' : ''}`} />
                      </span>
                    </button>
                    {filtroRegimeAberto && (
                      <div className="absolute z-30 mt-2 w-full min-w-[15rem] bg-white border border-gray-200 rounded-xl shadow-xl p-2">
                        {opcoesRegime.map(({ valor, label, cor }) => {
                          const marcado = filtroRegime.includes(valor);
                          return (
                            <label
                              key={valor}
                              className={`flex items-center gap-3 px-3 py-2.5 rounded-lg cursor-pointer select-none transition-colors ${
                                marcado ? 'bg-blue-50' : 'hover:bg-gray-50'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={marcado}
                                onChange={(e) => {
                                  setFiltroRegime((prev) =>
                                    e.target.checked ? [...prev, valor] : prev.filter((r) => r !== valor)
                                  );
                                  setPage(1);
                                }}
                                className="sr-only"
                              />
                              <span
                                className={`h-5 w-5 rounded-md border-2 flex items-center justify-center transition-colors ${
                                  marcado ? 'bg-blue-600 border-blue-600' : 'bg-white border-gray-300'
                                }`}
                              >
                                {marcado && <CheckIcon className="h-3.5 w-3.5 text-white" strokeWidth={3} />}
                              </span>
                              <span className={`h-2.5 w-2.5 rounded-full ${cor}`} />
                              <span className={`text-sm ${marcado ? 'font-semibold text-gray-900' : 'font-medium text-gray-700'}`}>
                                {label}
                              </span>
                            </label>
                          );
                        })}
                        <div className="flex items-center justify-between border-t border-gray-100 mt-2 pt-2 px-1">
                          <button
                            type="button"
                            onClick={() => {
                              setFiltroRegime([]);
                              setPage(1);
                            }}
                            disabled={filtroRegime.length === 0}
                            className="text-xs font-semibold text-gray-500 hover:text-red-600 disabled:opacity-40 disabled:hover:text-gray-500 px-2 py-1"
                          >
                            Limpar
                          </button>
                          <button
                            type="button"
                            onClick={() => setFiltroRegimeAberto(false)}
                            className="text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg px-3 py-1.5"
                          >
                            Fechar
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          )}
          {activeTab === 'clientes' && ordenacaoClientes === 'beneficio-fiscal' && (
            <div className="w-full md:w-64">
              <label className="flex items-center gap-2 text-sm font-semibold text-gray-700 mb-2 h-5">
                <FunnelIcon className="h-4 w-4 text-emerald-600" />
                Tipo de Benefício
              </label>
              <div className="relative">
                <select
                  value={filtroTipoBeneficio}
                  onChange={(e) => setFiltroTipoBeneficio(e.target.value)}
                  className="w-full pl-10 pr-10 h-12 border-2 border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 transition-all duration-200 bg-white shadow-sm hover:shadow-md appearance-none cursor-pointer font-medium text-gray-700 hover:border-emerald-300 uppercase"
                >
                  <option value="todos">TODOS</option>
                  {tiposBeneficioDistintos.map((t) => (
                    <option key={t} value={t}>{nomeExibicaoBeneficio(t)}</option>
                  ))}
                </select>
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                  <FunnelIcon className="h-5 w-5 text-emerald-500" />
                </div>
                <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none">
                  <ChevronDownIcon className="h-5 w-5 text-gray-400" />
                </div>
              </div>
            </div>
          )}
          {activeTab === 'participacao' && (
            <>
              <div className="w-full md:w-60">
                <label className="flex items-center gap-2 text-sm font-semibold text-gray-700 mb-2 h-5">
                  <FunnelIcon className="h-4 w-4 text-amber-600" />
                  Ordenar / Filtrar
                </label>
                <div className="relative">
                  <select
                    value={ordenacaoParticipacao}
                    onChange={(e) => setOrdenacaoParticipacao(e.target.value as any)}
                    className="w-full pl-10 pr-10 h-12 border-2 border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-amber-500 transition-all duration-200 bg-white shadow-sm hover:shadow-md appearance-none cursor-pointer font-medium text-gray-700 hover:border-amber-300"
                  >
                    <option value="a-z">A → Z</option>
                    <option value="codigo-sci">Código SCI ↑</option>
                    <option value="faltantes">Informações Faltantes</option>
                    <option value="saida-a-confirmar">Saída de Sócio a Confirmar</option>
                    <option value="sem-registro">Sem Registro</option>
                    <option value="capital-zerado">Capital Social Zerado</option>
                    <option value="divergente">Divergente</option>
                    <option value="socios-sem-doc">Sócios Sem CPF/CNPJ</option>
                  </select>
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                    <FunnelIcon className="h-5 w-5 text-amber-500" />
                  </div>
                  <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none">
                    <ChevronDownIcon className="h-5 w-5 text-gray-400" />
                  </div>
                </div>
              </div>
              <div className="w-full md:w-60 socio-filter-container">
                <label className="flex items-center gap-2 text-sm font-semibold text-gray-700 mb-2 h-5">
                  <MagnifyingGlassIcon className="h-4 w-4 text-blue-600" />
                  Sócio (filtro)
                </label>
                <div className="relative">
                  <div className="relative">
                    <MagnifyingGlassIcon className="absolute left-3 top-1/2 transform -translate-y-1/2 h-5 w-5 text-gray-400" />
                    <input
                      type="text"
                      value={socioSearchInput}
                      onChange={(e) => {
                        setSocioSearchInput(e.target.value);
                        setShowSocioDropdown(true);
                      }}
                      onFocus={() => setShowSocioDropdown(true)}
                      placeholder="Buscar sócio..."
                      className="w-full h-12 pl-10 pr-10 border-2 border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 bg-white shadow-sm hover:shadow-md transition-all duration-200"
                    />
                    {socioFiltro && (
                      <button
                        type="button"
                        onClick={() => {
                          setSocioFiltro('');
                          setSocioSearchInput('');
                          setShowSocioDropdown(false);
                        }}
                        className="absolute right-2 top-1/2 transform -translate-y-1/2 p-1 text-gray-400 hover:text-gray-600 rounded transition-colors"
                        title="Limpar filtro"
                      >
                        <XMarkIcon className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                  {showSocioDropdown && sociosOptions.length > 0 && (
                    <div className="absolute z-50 w-full mt-1 bg-white border-2 border-gray-200 rounded-lg shadow-lg max-h-60 overflow-auto">
                      <button
                        type="button"
                        onClick={() => {
                          setSocioFiltro('');
                          setSocioSearchInput('');
                          setShowSocioDropdown(false);
                        }}
                        className={`w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors ${
                          !socioFiltro ? 'bg-blue-100 text-blue-700 font-semibold' : 'text-gray-700'
                        }`}
                      >
                        Todos
                      </button>
                      {sociosOptions
                        .filter((nome) =>
                          nome.toLowerCase().includes(socioSearchInput.toLowerCase())
                        )
                        .map((nome) => (
                          <button
                            key={nome}
                            type="button"
                            onClick={() => {
                              setSocioFiltro(nome);
                              setSocioSearchInput(nome);
                              setShowSocioDropdown(false);
                            }}
                            className={`w-full px-4 py-2 text-left text-sm hover:bg-blue-50 transition-colors ${
                              socioFiltro === nome ? 'bg-blue-100 text-blue-700 font-semibold' : 'text-gray-700'
                            }`}
                          >
                            {nome}
                          </button>
                        ))}
                      {sociosOptions.filter((nome) =>
                        nome.toLowerCase().includes(socioSearchInput.toLowerCase())
                      ).length === 0 && (
                        <div className="px-4 py-2 text-sm text-gray-500 text-center">
                          Nenhum sócio encontrado
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex items-end gap-3 shrink-0 md:self-end">
                <button
                  type="button"
                  onClick={() => setConferenciaSitfAberta((v) => !v)}
                  aria-expanded={conferenciaSitfAberta}
                  title="Ver o que a Situação Fiscal do mês mudaria no quadro de cada empresa (só consulta)"
                  className={`h-12 px-4 rounded-xl font-semibold transition-all duration-300 flex items-center gap-2 border-2 ${
                    conferenciaSitfAberta
                      ? 'bg-amber-500 border-amber-500 text-white shadow-lg shadow-amber-500/30'
                      : 'bg-white border-amber-300 text-amber-800 hover:bg-amber-50'
                  }`}
                >
                  <ClipboardDocumentCheckIcon className="h-5 w-5" />
                  Conferir Situação Fiscal
                </button>
                <button
                  type="button"
                  onClick={handleRelatorioParticipacao}
                  disabled={exportandoParticipacao || loadingParticipacao}
                  title="Baixar planilha com todos os clientes e sócios da Participação"
                  className="h-12 px-4 bg-gradient-to-r from-green-600 to-emerald-600 text-white rounded-xl hover:from-green-700 hover:to-emerald-700 font-semibold transition-all duration-300 flex items-center gap-2 shadow-lg shadow-green-500/30 disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {exportandoParticipacao ? (
                    <ArrowPathIcon className="h-5 w-5 animate-spin" />
                  ) : (
                    <DocumentArrowDownIcon className="h-5 w-5" />
                  )}
                  {exportandoParticipacao ? 'Gerando...' : 'Relatório'}
                </button>
              </div>
            </>
          )}
          {activeTab === 'clientes' && (
            <div className="flex flex-wrap gap-3 items-end">
              <div className="flex flex-col">
                <label className="block text-sm font-semibold text-gray-700 mb-2 opacity-0 pointer-events-none">Ações</label>
                <div className="flex flex-wrap gap-3">
                  <button
                    onClick={() => setShowForm(true)}
                    className="px-6 py-3 bg-gradient-to-r from-blue-600 to-indigo-600 text-white rounded-xl hover:from-blue-700 hover:to-indigo-700 font-semibold transition-all duration-300 flex items-center gap-2 shadow-lg shadow-blue-500/30 hover:shadow-xl hover:shadow-blue-500/40 hover:scale-105 transform"
                  >
                    <PlusIcon className="h-5 w-5" />
                    Novo Cliente
                  </button>
                  <div className="relative oneclick-menu-container">
                    {/* Indicador do túnel SSH: verde=ativo, vermelho=inativo, cinza=verificando */}
                    <span
                      title={
                        oneClickTunnelAtivo === null
                          ? 'Verificando túnel do OneClick...'
                          : oneClickTunnelAtivo
                            ? 'Túnel do OneClick ATIVO'
                            : 'Túnel do OneClick INATIVO (será ativado ao clicar)'
                      }
                      className={`absolute -top-1 -right-1 z-10 h-3.5 w-3.5 rounded-full ring-2 ring-white ${
                        oneClickTunnelAtivo === null
                          ? 'bg-gray-400'
                          : oneClickTunnelAtivo
                            ? 'bg-green-500 shadow-[0_0_6px_1px] shadow-green-400'
                            : 'bg-red-500'
                      } ${oneClickTunnelAtivo ? 'animate-pulse' : ''}`}
                    />
                    {/* Botão dividido: a ação principal é importar; a seta abre as
                        duas ações do OneClick. O indicador do túnel vale para as
                        duas, porque as duas passam pelo mesmo túnel SSH. */}
                    <div className="flex rounded-xl shadow-lg shadow-amber-500/30 hover:shadow-xl hover:shadow-amber-500/40 transition-all duration-300 hover:scale-105 transform">
                      <button
                        onClick={abrirImportacaoOneClick}
                        disabled={sincronizandoOneClick || oneClickLoading || statusOneClickLoading}
                        title="Importa da carteira do OneClick os clientes que ainda não existem aqui"
                        className="px-6 py-3 bg-gradient-to-r from-amber-500 to-orange-500 text-white rounded-l-xl hover:from-amber-600 hover:to-orange-600 font-semibold transition-colors flex items-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
                      >
                        <ArrowPathIcon
                          className={`h-5 w-5 ${sincronizandoOneClick || oneClickLoading || statusOneClickLoading ? 'animate-spin' : ''}`}
                        />
                        {sincronizandoOneClick
                          ? 'Importando...'
                          : oneClickLoading
                            ? 'Conectando...'
                            : statusOneClickLoading
                              ? 'Comparando...'
                              : 'OneClick'}
                      </button>
                      <button
                        onClick={() => setOneClickMenuAberto((a) => !a)}
                        disabled={sincronizandoOneClick || oneClickLoading || statusOneClickLoading}
                        aria-haspopup="menu"
                        aria-expanded={oneClickMenuAberto}
                        aria-label="Ações do OneClick"
                        title="Ações do OneClick"
                        className="px-2 py-3 bg-gradient-to-r from-orange-500 to-orange-600 text-white rounded-r-xl hover:from-orange-600 hover:to-orange-700 border-l border-orange-400/60 transition-colors flex items-center disabled:opacity-60 disabled:cursor-not-allowed"
                      >
                        <ChevronDownIcon
                          className={`h-4 w-4 transition-transform ${oneClickMenuAberto ? 'rotate-180' : ''}`}
                        />
                      </button>
                    </div>

                    {oneClickMenuAberto && (
                      <div
                        role="menu"
                        className="absolute right-0 top-full mt-2 w-72 bg-white rounded-xl shadow-2xl border border-gray-200 z-30 overflow-hidden"
                      >
                        <button
                          role="menuitem"
                          onClick={abrirImportacaoOneClick}
                          className="w-full text-left px-4 py-3 hover:bg-amber-50 transition-colors flex items-start gap-3"
                        >
                          <ArrowPathIcon className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                          <span>
                            <span className="block text-sm font-semibold text-gray-800">
                              Importar clientes
                            </span>
                            <span className="block text-xs text-gray-500 leading-snug">
                              Traz da carteira quem ainda não existe aqui
                            </span>
                          </span>
                        </button>
                        <div className="h-px bg-gray-100" />
                        <button
                          role="menuitem"
                          onClick={abrirStatusOneClick}
                          className="w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors flex items-start gap-3"
                        >
                          <NoSymbolIcon className="h-5 w-5 text-slate-600 shrink-0 mt-0.5" />
                          <span>
                            <span className="block text-sm font-semibold text-gray-800">
                              Status Ativo/Inativo
                            </span>
                            <span className="block text-xs text-gray-500 leading-snug">
                              Inativa aqui quem saiu da carteira — nada é excluído
                            </span>
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="relative">
                    {/* Indicador da API: verde=respondendo, vermelho=sem resposta/token, cinza=verificando */}
                    <span
                      title={
                        acessoriasAtiva === null
                          ? 'Verificando a API da Acessórias...'
                          : acessoriasAtiva
                            ? 'API da Acessórias respondendo'
                            : 'API da Acessórias sem resposta (verifique o token no .env)'
                      }
                      className={`absolute -top-1 -right-1 z-10 h-3.5 w-3.5 rounded-full ring-2 ring-white ${
                        acessoriasAtiva === null
                          ? 'bg-gray-400'
                          : acessoriasAtiva
                            ? 'bg-green-500 shadow-[0_0_6px_1px] shadow-green-400'
                            : 'bg-red-500'
                      } ${acessoriasAtiva ? 'animate-pulse' : ''}`}
                    />
                    <button
                      onClick={abrirModalAcessorias}
                      disabled={sincronizandoAcessorias || acessoriasLoading}
                      className="px-6 py-3 bg-gradient-to-r from-sky-500 to-cyan-600 text-white rounded-xl hover:from-sky-600 hover:to-cyan-700 font-semibold transition-all duration-300 flex items-center gap-2 shadow-lg shadow-sky-500/30 hover:shadow-xl hover:shadow-sky-500/40 hover:scale-105 transform disabled:opacity-60 disabled:cursor-not-allowed disabled:hover:scale-100"
                    >
                      <ArrowPathIcon className={`h-5 w-5 ${sincronizandoAcessorias || acessoriasLoading ? 'animate-spin' : ''}`} />
                      {sincronizandoAcessorias ? 'Importando...' : acessoriasLoading ? 'Conectando...' : 'Acessórias'}
                    </button>
                  </div>
                  <button
                    onClick={() => setShowExportModal(true)}
                    title="Exportar Personalizado"
                    aria-label="Exportar Personalizado"
                    className="px-3 py-3 bg-gradient-to-r from-green-600 to-emerald-600 text-white rounded-xl hover:from-green-700 hover:to-emerald-700 font-semibold transition-all duration-300 flex items-center justify-center shadow-lg shadow-green-500/30 hover:shadow-xl hover:shadow-green-500/40 hover:scale-105 transform"
                  >
                    <DocumentArrowDownIcon className="h-5 w-5" />
                  </button>
                </div>
              </div>
            </div>
          )}
          {activeTab === 'lancamentos' && (
            <div className="flex flex-wrap gap-3 items-end">
              <button
                type="button"
                onClick={() => void handleAtualizar()}
                disabled={syncingAuto}
                className="px-4 py-2.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 font-medium transition-colors flex items-center gap-2 shadow-sm hover:shadow disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {syncingAuto ? (
                  <>
                    <svg className="animate-spin h-4 w-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                    </svg>
                    Sincronizando...
                  </>
                ) : (
                  <>
                    <svg
                      className="h-4 w-4"
                      xmlns="http://www.w3.org/2000/svg"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9M4 20v-5h.582m15.356-2a8.001 8.001 0 01-15.356 2"
                      />
                    </svg>
                    Atualizar
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setShowManualFilters((prev) => !prev)}
                className="px-4 py-2.5 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 font-medium transition-colors flex items-center gap-2 shadow-sm hover:shadow"
              >
                <ClipboardDocumentIcon className="h-5 w-5" />
                Manual
              </button>
              <button
                type="button"
                onClick={() => {
                  const cnpjSearch = debouncedSearch.replace(/\D/g, '');
                  if (cnpjSearch && cnpjSearch.length === 14) {
                    navigate(`/conferencias?cnpj=${cnpjSearch}`);
                  }
                }}
                className="px-4 py-2.5 bg-gray-600 text-white rounded-lg hover:bg-gray-700 font-medium transition-colors flex items-center gap-2 shadow-sm hover:shadow disabled:opacity-60 disabled:cursor-not-allowed"
                disabled={debouncedSearch.replace(/\D/g, '').length !== 14}
              >
                <ClipboardDocumentCheckIcon className="h-5 w-5" />
                Conferências
              </button>
              {ultimaSyncSci && (
                <p
                  className={`basis-full text-xs ${ultimaSyncSci.sucesso ? 'text-gray-500' : 'text-red-600'}`}
                  title={ultimaSyncSci.erro ?? undefined}
                >
                  {ultimaSyncSci.sucesso ? 'Última atualização' : 'Última tentativa (falhou)'}:{' '}
                  <span className="font-medium">
                    {new Date(ultimaSyncSci.concluidoEm).toLocaleString('pt-BR', {
                      day: '2-digit',
                      month: '2-digit',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                  {' · '}competência {ultimaSyncSci.periodo}
                  {' · '}
                  {ultimaSyncSci.linhas.toLocaleString('pt-BR')} lançamentos
                  {' · '}
                  {ultimaSyncSci.origem === 'agendado' ? 'automática' : 'manual'}
                </p>
              )}
              {!ultimaSyncSci && (
                <p className="basis-full text-xs text-gray-400">Última atualização: sem registro ainda</p>
              )}
            </div>
          )}
        </div>

        {activeTab === 'lancamentos' && showManualFilters && (
          <div className="mt-4 border-t border-gray-200 pt-4">
            <p className="text-xs text-gray-600 mb-3">
              Sincroniza do SCI cada mês tocado pelo período, sempre o mês inteiro (ex.: 10/07 a 20/07 atualiza julho completo). A competência anterior já é atualizada sozinha todo dia às 4h.
            </p>
            <div className="flex flex-col sm:flex-row gap-4 items-end">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Data Inicial
                </label>
                <input
                  type="date"
                  value={manualDataIni}
                  onChange={(e) => setManualDataIni(e.target.value)}
                  className="w-full sm:w-40 px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-transparent text-sm"
                  placeholder="2025-01-01"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Data Final
                </label>
                <input
                  type="date"
                  value={manualDataFim}
                  onChange={(e) => setManualDataFim(e.target.value)}
                  min={manualDataIni || undefined}
                  className="w-full sm:w-40 px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-transparent text-sm"
                  placeholder="2025-01-31"
                />
              </div>
              <button
                type="button"
                onClick={() => void handleAplicarPeriodo()}
                className="px-5 py-2.5 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 font-medium transition-colors flex items-center gap-2 shadow-sm hover:shadow disabled:opacity-60 disabled:cursor-not-allowed"
                disabled={!manualDataIni || !manualDataFim || syncing}
              >
                {syncing ? (
                  <>
                    <svg className="animate-spin h-4 w-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                    </svg>
                    Sincronizando...
                  </>
                ) : (
                  <>
                    <CheckIcon className="h-4 w-4" />
                    Aplicar período
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
      )}

      {/* Conferência com a Situação Fiscal (só consulta; gravar em lote é na Administração) */}
      {activeTab === 'participacao' && !showForm && !visualizandoCliente && (
        <AtualizarParticipacaoSitf
          aberto={conferenciaSitfAberta}
          onFechar={() => setConferenciaSitfAberta(false)}
          onAtualizados={recarregarClientesParticipacao}
          onConsultas={setConsultaSitfPorCliente}
        />
      )}

      {activeTab === 'clientes' && showForm && (
        <div className="bg-white rounded-2xl shadow-xl border border-gray-100 overflow-hidden mb-6 animate-in fade-in slide-in-from-top-4 duration-300">
          <div className="px-8 py-5 bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 border-b border-gray-200">
            <h2 className="text-xl font-bold text-white">
              {editingCliente ? 'Editar Cliente' : 'Novo Cliente'}
            </h2>
          </div>
          <form onSubmit={handleSubmit} className="p-8 bg-gradient-to-br from-gray-50 to-white">
            {/* Aviso para novo cliente: usar mesmo layout da tela de cadastro */}
            {!editingCliente && !(formData.razao_social || formData.nome) && (
              <div className="mb-6 md:col-span-2">
                <div className="bg-blue-50 border border-blue-200 text-blue-800 rounded-lg px-4 py-3 text-sm">
                  Para criar um novo cliente, informe o CNPJ e clique em <span className="font-semibold">Importar Receita</span> para preencher automaticamente os dados (incluindo Razão Social).
                </div>
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Razão Social</label>
                <div className="relative">
                  <BuildingOfficeIcon className="absolute left-3 top-1/2 transform -translate-y-1/2 h-5 w-5 text-gray-400" />
                  <input
                    type="text"
                    value={formData.razao_social || formData.nome || ''}
                    onChange={(e) => setFormData({ ...formData, razao_social: e.target.value, nome: e.target.value })}
                    className="w-full pl-10 pr-4 py-3 border-2 border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all duration-200 bg-white focus:bg-white shadow-sm hover:shadow-md"
                    required
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">CNPJ</label>
                <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="00.000.000/0000-00"
                  value={formData.cnpj || ''}
                  onChange={(e) => {
                    const formatted = formatCNPJ(e.target.value);
                    setFormData({ ...formData, cnpj_limpo: formatted.replace(/\D/g, ''), cnpj: formatted });
                  }}
                    className="flex-1 px-4 py-3 border-2 border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all duration-200 bg-white focus:bg-white shadow-sm hover:shadow-md"
                  required
                />
                  <button
                    type="button"
                    onClick={() => void handleImportarReceitaWS()}
                    disabled={importandoReceita || (formData.cnpj || '').replace(/\D/g, '').length !== 14}
                    className="px-6 py-3 bg-gradient-to-r from-indigo-600 to-purple-600 text-white rounded-xl hover:from-indigo-700 hover:to-purple-700 font-semibold transition-all duration-300 disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap shadow-lg shadow-indigo-500/30 hover:shadow-xl hover:shadow-indigo-500/40 hover:scale-105 transform disabled:hover:scale-100"
                    title="Buscar dados cadastrais na ReceitaWS e salvar no banco"
                  >
                    {importandoReceita ? 'Importando...' : 'Importar Receita'}
                  </button>
              </div>
                <div className="mt-2">
                  <button
                    type="button"
                    onClick={() => setMostrarCadastroCompleto((v) => !v)}
                    className="text-xs text-gray-600 hover:underline"
                  >
                    {mostrarCadastroCompleto ? 'Ocultar cadastro completo' : 'Mostrar cadastro completo'}
                  </button>
            </div>
              </div>
            </div>

            {/* Rede - sempre visível com prefixo fixo */}
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-2">Rede</label>
              <div className="flex flex-wrap items-stretch rounded-xl border-2 border-gray-200 bg-white overflow-hidden focus-within:ring-2 focus-within:ring-blue-500 focus-within:border-blue-500 shadow-sm hover:shadow-md">
                <span className="inline-flex items-center px-4 py-3 text-gray-600 bg-gray-50 border-r border-gray-200 whitespace-nowrap">
                  {PREFIXO_PASTA_REDE}
                </span>
                <input
                  type="text"
                  placeholder="Nome da pasta"
                  value={suffixRede((formData as any).nome_pasta_rede)}
                  onChange={(e) => setFormData({ ...formData, nome_pasta_rede: fullPathRede(e.target.value) || undefined } as any)}
                  className="flex-1 min-w-0 px-4 py-3 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => abrirPastaRede((formData as any).nome_pasta_rede, toast)}
                  className="inline-flex items-center gap-1.5 px-4 py-3 text-sm font-medium text-blue-700 bg-blue-50 border-l border-gray-200 hover:bg-blue-100 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-inset"
                  title="Abrir pasta no Windows Explorer (ou copiar caminho)"
                >
                  <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
                  </svg>
                  Abrir pasta
                </button>
              </div>
            </div>

            {mostrarCadastroCompleto && (
              <div className="space-y-6 mt-6">
                {!((formData as any).receita_ws_status || (formData as any).razao_social || (formData as any).nome) && (
                  <div className="bg-yellow-50 border border-yellow-200 text-yellow-900 rounded-lg px-4 py-3 text-sm">
                    Clique em <span className="font-semibold">Importar Receita</span> para preencher automaticamente estes campos.
                  </div>
                )}

                {/* Seção: Dados Cadastrais */}
                <div className="bg-gradient-to-br from-blue-100 to-indigo-100 rounded-xl p-5 border-2 border-blue-200 shadow-sm">
                  <h3 className="text-sm font-bold text-gray-800 mb-4 pb-2 border-b-2 border-blue-300">Dados Cadastrais</h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">Código SCI</label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={(formData as any).codigo_sci || ''}
                          onChange={(e) => setFormData({ ...formData, codigo_sci: e.target.value } as any)}
                          placeholder="Código do sistema SCI"
                          className="flex-1 px-3 py-2.5 border-2 border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
                          readOnly={atualizandoCodigoSCI}
                        />
                        {editingCliente?.id && (
                          <button
                            type="button"
                            onClick={async () => {
                              if (!editingCliente?.id) return;
                              
                              setAtualizandoCodigoSCI(true);
                              try {
                                const result = await clientesService.atualizarCodigoSCI(editingCliente.id);
                                if (result.success && result.data) {
                                  // Atualizar apenas o codigo_sci no formData, preservando todos os outros campos
                                  setFormData({ 
                                    ...formData, 
                                    codigo_sci: result.data.codigo_sci || result.data.cliente?.codigo_sci 
                                  } as any);
                                  toast.success(result.message || 'Código SCI atualizado com sucesso');
                                } else {
                                  toast.error(result.error || 'Erro ao atualizar código SCI');
                                }
                              } catch (error: any) {
                                console.error('[Clientes] Erro ao atualizar código SCI:', error);
                                toast.error(error.response?.data?.error || error.message || 'Erro ao atualizar código SCI');
                              } finally {
                                setAtualizandoCodigoSCI(false);
                              }
                            }}
                            disabled={atualizandoCodigoSCI}
                            className="px-4 py-2.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:bg-gray-400 disabled:cursor-not-allowed transition-all duration-200 flex items-center gap-2 font-semibold text-sm"
                          >
                            <ArrowPathIcon className={`h-4 w-4 ${atualizandoCodigoSCI ? 'animate-spin' : ''}`} />
                            Atualizar
                          </button>
                        )}
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">Fantasia</label>
                      <input
                        type="text"
                        value={(formData as any).fantasia || ''}
                        onChange={(e) => setFormData({ ...formData, fantasia: e.target.value } as any)}
                        className="w-full px-3 py-2.5 border-2 border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">Situação</label>
                      <input
                        type="text"
                        value={(formData as any).situacao_cadastral || ''}
                        onChange={(e) => setFormData({ ...formData, situacao_cadastral: e.target.value } as any)}
                        className="w-full px-3 py-2.5 border-2 border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">Porte</label>
                      <input
                        type="text"
                        value={(formData as any).porte || ''}
                        onChange={(e) => setFormData({ ...formData, porte: e.target.value } as any)}
                        className="w-full px-3 py-2.5 border-2 border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">Tipo de Empresa</label>
                      <select
                        value={(formData as any).tipo_empresa || ''}
                        onChange={(e) => setFormData({ ...formData, tipo_empresa: e.target.value || null } as any)}
                        className="w-full px-3 py-2.5 border-2 border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
                      >
                        <option value="">Selecione...</option>
                        <option value="Matriz">Matriz</option>
                        <option value="Filial">Filial</option>
                      </select>
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">Natureza Jurídica</label>
                      <input
                        type="text"
                        value={(formData as any).natureza_juridica || ''}
                        onChange={(e) => setFormData({ ...formData, natureza_juridica: e.target.value } as any)}
                        className="w-full px-3 py-2.5 border-2 border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">Atividade Principal</label>
                      <div className="flex items-start gap-2">
                        <input
                          type="text"
                          value={(formData as any).atividade_principal_text || ''}
                          readOnly
                          className="flex-1 px-3 py-2.5 border-2 border-gray-200 rounded-lg text-sm bg-white"
                          placeholder="Nenhuma atividade principal cadastrada"
                        />
                        {(formData as any).atividade_principal_code && (
                          <span className="px-3 py-2.5 text-xs font-mono text-gray-600 bg-gray-100 rounded-lg border-2 border-gray-200 whitespace-nowrap">
                            {(formData as any).atividade_principal_code}
                          </span>
                        )}
                      </div>
                    </div>
                    {(formData as any).atividades_secundarias && Array.isArray((formData as any).atividades_secundarias) && (formData as any).atividades_secundarias.length > 1 && (
                      <div className="md:col-span-2">
                        <label className="block text-xs font-semibold text-gray-700 mb-1.5">Atividades Secundárias</label>
                        <div className="space-y-2">
                          <button
                            type="button"
                            onClick={() => setMostrarAtividadesSecundarias(!mostrarAtividadesSecundarias)}
                            className="text-xs text-blue-600 hover:text-blue-800 font-semibold flex items-center gap-1.5 hover:underline transition-colors"
                          >
                            {mostrarAtividadesSecundarias ? 'Ocultar' : 'Ver mais'} ({((formData as any).atividades_secundarias || []).length} atividades)
                            <svg
                              className={`w-4 h-4 transition-transform duration-200 ${mostrarAtividadesSecundarias ? 'rotate-180' : ''}`}
                              fill="none"
                              stroke="currentColor"
                              viewBox="0 0 24 24"
                            >
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                            </svg>
                          </button>
                          {mostrarAtividadesSecundarias && (
                            <textarea
                              readOnly
                              value={((formData as any).atividades_secundarias || [])
                                .map((atv: any) => {
                                  if (typeof atv === 'object' && atv !== null) {
                                    return `${atv.code || '—'} - ${atv.text || '—'}`;
                                  }
                                  return String(atv);
                                })
                                .join('\n')}
                              rows={Math.min(((formData as any).atividades_secundarias || []).length + 2, 10)}
                              className="w-full px-3 py-2.5 border-2 border-gray-200 rounded-lg text-sm bg-white font-mono text-xs resize-none"
                              placeholder="Nenhuma atividade secundária cadastrada"
                            />
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Seção: Datas e Situação */}
                <div className="bg-gradient-to-br from-blue-100 to-indigo-100 rounded-xl p-5 border-2 border-blue-200 shadow-sm">
                  <h3 className="text-sm font-bold text-gray-800 mb-4 pb-2 border-b-2 border-blue-300">Datas e Situação</h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">Abertura</label>
                      <input
                        type="text"
                        value={(formData as any).abertura ? formatDateABNT((formData as any).abertura) : ''}
                        readOnly
                        className="w-full px-3 py-2.5 border-2 border-gray-200 rounded-lg text-sm bg-white"
                        placeholder="dd/mm/aaaa"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">Data Situação</label>
                      <input
                        type="text"
                        value={(formData as any).data_situacao ? formatDateABNT((formData as any).data_situacao) : ''}
                        readOnly
                        className="w-full px-3 py-2.5 border-2 border-gray-200 rounded-lg text-sm bg-white"
                        placeholder="dd/mm/aaaa"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">Última consulta (Receita)</label>
                      <input
                        type="text"
                        value={(formData as any).receita_ws_consulta_em ? formatDateTimeABNT((formData as any).receita_ws_consulta_em) : ''}
                        readOnly
                        className="w-full px-3 py-2.5 border-2 border-gray-200 rounded-lg text-sm bg-white"
                        placeholder="dd/mm/aaaa HH:mm"
                      />
                    </div>
                  </div>
                </div>

                {/* Seção: Endereço */}
                <div className="bg-gradient-to-br from-blue-100 to-indigo-100 rounded-xl p-5 border-2 border-blue-200 shadow-sm">
                  <h3 className="text-sm font-bold text-gray-800 mb-4 pb-2 border-b-2 border-blue-300">Endereço</h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="md:col-span-2">
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">Logradouro</label>
                      <input
                        type="text"
                        value={(formData as any).logradouro || ''}
                        onChange={(e) => setFormData({ ...formData, logradouro: e.target.value } as any)}
                        className="w-full px-3 py-2.5 border-2 border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">Número</label>
                      <input
                        type="text"
                        value={(formData as any).numero || ''}
                        onChange={(e) => setFormData({ ...formData, numero: e.target.value } as any)}
                        className="w-full px-3 py-2.5 border-2 border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">Complemento</label>
                      <input
                        type="text"
                        value={(formData as any).complemento || ''}
                        onChange={(e) => setFormData({ ...formData, complemento: e.target.value } as any)}
                        className="w-full px-3 py-2.5 border-2 border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">Bairro</label>
                      <input
                        type="text"
                        value={(formData as any).bairro || ''}
                        onChange={(e) => setFormData({ ...formData, bairro: e.target.value } as any)}
                        className="w-full px-3 py-2.5 border-2 border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">Município</label>
                      <input
                        type="text"
                        value={(formData as any).municipio || ''}
                        onChange={(e) => setFormData({ ...formData, municipio: e.target.value } as any)}
                        className="w-full px-3 py-2.5 border-2 border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">UF</label>
                      <input
                        type="text"
                        value={(formData as any).uf || ''}
                        onChange={(e) => setFormData({ ...formData, uf: e.target.value } as any)}
                        className="w-full px-3 py-2.5 border-2 border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
                        maxLength={2}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">CEP</label>
                      <input
                        type="text"
                        value={(formData as any).cep || ''}
                        onChange={(e) => setFormData({ ...formData, cep: e.target.value } as any)}
                        className="w-full px-3 py-2.5 border-2 border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
                      />
                    </div>
                  </div>
                </div>

                {/* Seção: Contato */}
                <div className="bg-gradient-to-br from-blue-100 to-indigo-100 rounded-xl p-5 border-2 border-blue-200 shadow-sm">
                  <h3 className="text-sm font-bold text-gray-800 mb-4 pb-2 border-b-2 border-blue-300">Contato</h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">E-mail (Receita)</label>
                      <input
                        type="text"
                        value={(formData as any).receita_email || ''}
                        onChange={(e) => setFormData({ ...formData, receita_email: e.target.value } as any)}
                        className="w-full px-3 py-2.5 border-2 border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">Telefone (Receita)</label>
                      <input
                        type="text"
                        value={(formData as any).receita_telefone || ''}
                        onChange={(e) => setFormData({ ...formData, receita_telefone: e.target.value } as any)}
                        className="w-full px-3 py-2.5 border-2 border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
                      />
                    </div>
                  </div>
                </div>

                {/* Seção: Informações Financeiras e Tributárias */}
                <div className="bg-gradient-to-br from-blue-100 to-indigo-100 rounded-xl p-5 border-2 border-blue-200 shadow-sm">
                  <h3 className="text-sm font-bold text-gray-800 mb-4 pb-2 border-b-2 border-blue-300">Informações Financeiras e Tributárias</h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">Capital Social</label>
                      <input
                        type="text"
                        value={(formData as any).capital_social ?? ''}
                        onChange={(e) => setFormData({ ...formData, capital_social: e.target.value } as any)}
                        className="w-full px-3 py-2.5 border-2 border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">Regime Tributário</label>
                      <select
                        value={(formData as any).regime_tributario || ((formData as any).simples_optante === true || (formData as any).simples_optante === 1 ? 'SIMPLES NACIONAL' : 'A DEFINIR')}
                        onChange={(e) => setFormData({ ...formData, regime_tributario: e.target.value, simples_optante: /simples/i.test(e.target.value) } as any)}
                        className="w-full px-3 py-2.5 border-2 border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all uppercase"
                      >
                        <option value="A DEFINIR">A DEFINIR</option>
                        <option value="SIMPLES NACIONAL">SIMPLES NACIONAL</option>
                        <option value="LUCRO PRESUMIDO">LUCRO PRESUMIDO</option>
                        <option value="LUCRO REAL">LUCRO REAL</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Seção: Sócios / QSA */}
                {Array.isArray((formData as any).socios) && (formData as any).socios.length > 0 && (
                  <div className="bg-gradient-to-br from-blue-100 to-indigo-100 rounded-xl p-5 border-2 border-blue-200 shadow-sm">
                    <h3 className="text-sm font-bold text-gray-800 mb-4 pb-2 border-b-2 border-blue-300">Sócios / QSA</h3>
                    <div className="border-2 border-blue-200 rounded-lg overflow-hidden bg-white shadow-sm">
                      <table className="min-w-full divide-y divide-gray-200">
                        <thead className="bg-gradient-to-r from-blue-100 to-indigo-100">
                          <tr>
                            <th className="px-4 py-3 text-left text-xs font-bold text-gray-700 uppercase tracking-wider">Nome</th>
                            <th className="px-4 py-3 text-left text-xs font-bold text-gray-700 uppercase tracking-wider">Qualificação</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-200 bg-white">
                          {(formData as any).socios.map((s: any, idx: number) => (
                            <tr key={s.id || idx} className="hover:bg-blue-50 transition-colors">
                              <td className="px-4 py-3 text-sm font-medium text-gray-900">{s.nome}</td>
                              <td className="px-4 py-3 text-sm text-gray-600">{s.qual || '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
            <div className="flex gap-3 mt-8">
              <button
                type="submit"
                disabled={loading || (!editingCliente && !(formData.razao_social || formData.nome))}
                className="px-8 py-3 bg-gradient-to-r from-blue-600 to-indigo-600 text-white rounded-xl hover:from-blue-700 hover:to-indigo-700 font-semibold transition-all duration-300 flex items-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed shadow-lg shadow-blue-500/30 hover:shadow-xl hover:shadow-blue-500/40 hover:scale-105 transform disabled:hover:scale-100"
              >
                {loading ? (
                  <>
                    <svg className="animate-spin h-5 w-5" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                    </svg>
                    Salvando...
                  </>
                ) : (
                  <>
                    <CheckIcon className="h-5 w-5" />
                    {editingCliente ? 'Atualizar' : 'Criar'}
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  limparForm();
                }}
                className="px-6 py-3 bg-gray-100 text-gray-700 rounded-xl hover:bg-gray-200 font-semibold transition-all duration-300 flex items-center gap-2 shadow-sm hover:shadow-md border border-gray-200 hover:scale-105 transform"
              >
                <XMarkIcon className="h-5 w-5" />
                Cancelar
              </button>
            </div>
          </form>
        </div>
      )}

      {activeTab === 'clientes' && !showForm && !visualizandoCliente && (
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden mb-6">
        <div className="px-6 py-4 bg-white border-b border-gray-200">
          <h2 className="text-base font-semibold text-gray-800">
            Lista de Clientes
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-white">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider w-1/4">Razão Social</th>
                <th className="px-6 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">CNPJ</th>
                <th className="px-6 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">Código SCI</th>
                <th className="px-6 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">Cadastro</th>
                <th className="px-6 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">Atualização</th>
                <th className="px-6 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">Regime</th>
                {ordenacaoClientes === 'beneficio-fiscal' && (
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">Benefício Fiscal</th>
                )}
                {ordenacaoClientes === 'itens-faltantes' && (
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">Itens Faltantes</th>
                )}
                {socioFiltro && (
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">Participação</th>
                )}
                <th className="px-6 py-3 text-right text-xs font-semibold text-gray-700 uppercase tracking-wider">Ações</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {(() => {
                // Aplicar ordenação aos clientes
                // Sempre ordenar no frontend para garantir consistência
                const clientesOrdenados = [...clientes].sort((a, b) => {
                  if (ordenacaoClientes === 'a-z') {
                    const nomeA = (a.razao_social || a.nome || '').toLowerCase().trim();
                    const nomeB = (b.razao_social || b.nome || '').toLowerCase().trim();
                    return nomeA.localeCompare(nomeB, 'pt-BR', { sensitivity: 'base' });
                  } else if (ordenacaoClientes === 'cnpj') {
                    const cnpjA = (a.cnpj_limpo || a.cnpj || '').replace(/\D/g, '');
                    const cnpjB = (b.cnpj_limpo || b.cnpj || '').replace(/\D/g, '');
                    return cnpjA.localeCompare(cnpjB);
                  } else if (ordenacaoClientes === 'codigo-sci') {
                    const sciA = parseInt(String(a.codigo_sci || '').trim(), 10) || 0;
                    const sciB = parseInt(String(b.codigo_sci || '').trim(), 10) || 0;
                    return sciA - sciB;
                  }
                  return 0;
                }).filter(c => {
                  if (ordenacaoClientes === 'sem-cod-sci') {
                    const sci = String(c.codigo_sci ?? '').trim();
                    return !sci || sci === '0';
                  }
                  if (ordenacaoClientes === 'beneficio-fiscal') {
                    const bf = String((c as any).beneficios_fiscais ?? '').trim();
                    if (bf.length === 0) return false;
                    if (filtroTipoBeneficio !== 'todos') {
                      const tipos = bf.split(',').map(t => t.trim().toUpperCase());
                      return tipos.includes(filtroTipoBeneficio);
                    }
                    return true;
                  }
                  if (ordenacaoClientes === 'sem-reg-trib') {
                    const rt = String((c as any).regime_tributario ?? '').trim();
                    return !rt || rt === '-' || rt === '—';
                  }
                  if (ordenacaoClientes === 'itens-faltantes') {
                    return getItensFaltantes(c).length > 0;
                  }
                  return true;
                });

                return clientesOrdenados.length === 0 ? (
                  <tr>
                    <td colSpan={7 + (socioFiltro ? 1 : 0) + (ordenacaoClientes === 'beneficio-fiscal' ? 1 : 0) + (ordenacaoClientes === 'itens-faltantes' ? 1 : 0)} className="px-6 py-12 text-center">
                      <div className="flex flex-col items-center gap-2">
                        <UserGroupIcon className="h-12 w-12 text-gray-400" />
                        <p className="text-gray-500 font-medium">Nenhum cliente encontrado</p>
                        <p className="text-sm text-gray-400">
                          {search ? 'Tente ajustar os termos de busca' : 'Cadastre um novo cliente para começar'}
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  clientesOrdenados.map((cliente) => {
                  const cnpjDisplay = displayCNPJ(cliente.cnpj_limpo || cliente.cnpj);
                  const cnpjValue = cliente.cnpj_limpo || cliente.cnpj || '';
                  const cnpjKey = `${cliente.id}-${cnpjValue}`;
                  return (
                    <tr key={cliente.id} className="hover:bg-gradient-to-r hover:from-blue-50 hover:to-indigo-50 transition-all duration-200 border-b border-gray-100">
                      <td className="px-6 py-4 max-w-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <BuildingOfficeIcon className="h-4 w-4 text-gray-400 flex-shrink-0" />
                          <button
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              // Comportamento padrão: abrir detalhes do cliente
                              const params = new URLSearchParams(location.search);
                              params.set('clienteId', cliente.id!);
                              navigate({ search: params.toString() }, { replace: true });
                              setVisualizandoCliente(cliente);
                            }}
                            className="text-sm font-medium text-gray-900 hover:text-blue-600 hover:underline transition-colors cursor-pointer text-left truncate min-w-0 flex-1"
                            title={displayUppercase(cliente.razao_social || cliente.nome, '-')}
                          >
                            {displayUppercase(cliente.razao_social || cliente.nome, '-')}
                          </button>
                          {cliente.ativo === false && (
                            <span
                              className="shrink-0 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800 border border-amber-200"
                              title={cliente.inativado_motivo || 'Cliente inativo (nenhum dado foi excluído)'}
                            >
                              Inativo
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-2">
                          <span className="text-sm text-gray-600 font-mono">{cnpjDisplay}</span>
                          <button
                            onClick={() => copyToClipboard(cnpjValue, cnpjKey)}
                            className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded transition-colors"
                            title="Copiar CNPJ"
                          >
                            {copiedCnpj === cnpjKey ? (
                              <CheckIcon className="w-4 h-4 text-green-600" />
                            ) : (
                              <ClipboardDocumentIcon className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        {cliente.codigo_sci ? (
                          <span className="px-2 py-1 bg-blue-100 text-blue-700 rounded text-sm font-semibold">
                            {cliente.codigo_sci}
                          </span>
                        ) : (
                          <span className="text-sm text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        <span className="text-xs text-gray-500">
                          {cliente.createdAt
                            ? new Date(cliente.createdAt).toLocaleDateString('pt-BR')
                            : '—'}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        <span
                          className="text-xs text-gray-500"
                          title={
                            (cliente as any).receita_ws_consulta_em
                              ? `Última sincronização ReceitaWS: ${new Date((cliente as any).receita_ws_consulta_em).toLocaleString('pt-BR')}`
                              : undefined
                          }
                        >
                          {cliente.updatedAt
                            ? new Date(cliente.updatedAt).toLocaleDateString('pt-BR')
                            : '—'}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        <span className="text-xs text-gray-600 uppercase">
                          {(cliente as any).regime_tributario || '—'}
                        </span>
                      </td>
                      {ordenacaoClientes === 'beneficio-fiscal' && (
                        <td className="px-6 py-4">
                          {(cliente as any).beneficios_fiscais ? (
                            <div className="flex flex-wrap gap-1">
                              {String((cliente as any).beneficios_fiscais).split(',').map((b: string, i: number) => (
                                <span key={i} className="px-2 py-0.5 bg-emerald-100 text-emerald-700 rounded text-xs font-medium uppercase" title={b.trim()}>
                                  {nomeExibicaoBeneficio(b)}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-sm text-gray-400">—</span>
                          )}
                        </td>
                      )}
                      {ordenacaoClientes === 'itens-faltantes' && (
                        <td className="px-6 py-4">
                          {(() => {
                            const faltantes = getItensFaltantes(cliente);
                            return faltantes.length > 0 ? (
                              <div className="flex flex-wrap gap-1">
                                {faltantes.map((item, i) => (
                                  <span key={i} className="px-2 py-0.5 bg-red-100 text-red-700 rounded text-xs font-medium">
                                    {item}
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <span className="text-sm text-gray-400">—</span>
                            );
                          })()}
                        </td>
                      )}
                      {socioFiltro && (
                      <td className="px-6 py-4">
                          <div className="flex items-center gap-2">
                            {(cliente as any).socio_participacao_percentual !== null && (cliente as any).socio_participacao_percentual !== undefined ? (
                              <span className="px-3 py-1.5 bg-blue-100 text-blue-700 rounded-lg text-sm font-semibold">
                                {parseFloat(String((cliente as any).socio_participacao_percentual)).toFixed(2).replace('.', ',')}%
                          </span>
                        ) : (
                              <span className="px-3 py-1.5 bg-gray-100 text-gray-500 rounded-lg text-sm font-medium">
                                —
                              </span>
                            )}
                          </div>
                        </td>
                      )}
                      <td className="px-6 py-4">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              handleEdit(cliente);
                            }}
                            className="p-2.5 text-slate-500 bg-slate-100 hover:bg-blue-500 hover:text-white rounded-xl transition-all duration-200 shadow-sm hover:shadow-md hover:scale-105 flex items-center justify-center focus:outline-none focus:ring-2 focus:ring-blue-400 focus:ring-offset-1"
                            title="Editar cliente"
                          >
                            <PencilIcon className="h-4 w-4" strokeWidth={2} />
                          </button>
                          <button
                            type="button"
                            disabled={alterandoAtivoId === cliente.id}
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              handleToggleAtivo(cliente);
                            }}
                            className={`p-2.5 rounded-xl transition-all duration-200 shadow-sm hover:shadow-md hover:scale-105 flex items-center justify-center focus:outline-none focus:ring-2 focus:ring-offset-1 disabled:opacity-50 disabled:cursor-not-allowed ${
                              cliente.ativo === false
                                ? 'text-emerald-600 bg-emerald-50 hover:bg-emerald-500 hover:text-white focus:ring-emerald-400'
                                : 'text-slate-500 bg-slate-100 hover:bg-amber-500 hover:text-white focus:ring-amber-400'
                            }`}
                            title={cliente.ativo === false ? 'Reativar cliente' : 'Inativar cliente (não exclui nada)'}
                          >
                            {cliente.ativo === false
                              ? <CheckCircleIcon className="h-4 w-4" strokeWidth={2} />
                              : <NoSymbolIcon className="h-4 w-4" strokeWidth={2} />}
                          </button>
                          <button
                            onClick={() => handleDeleteClick(cliente)}
                            className="p-2.5 text-slate-500 bg-slate-100 hover:bg-red-500 hover:text-white rounded-xl transition-all duration-200 shadow-sm hover:shadow-md hover:scale-105 flex items-center justify-center focus:outline-none focus:ring-2 focus:ring-red-400 focus:ring-offset-1"
                            title="Excluir cliente"
                          >
                            <TrashIcon className="h-4 w-4" strokeWidth={2} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                  })
                );
              })()}
            </tbody>
          </table>
        </div>
      </div>
      )}

      {activeTab === 'clientes' && !showForm && !visualizandoCliente && clientes.length > 0 && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6 mt-6">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 mb-4">
            <div className="text-sm text-gray-600">
              {loading ? (
                <span className="flex items-center gap-2">
                  <svg className="animate-spin h-4 w-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                  </svg>
                  Carregando...
                </span>
              ) : total != null && totalPages != null ? (
                <span className="font-medium">Total: <span className="text-gray-900">{total}</span> clientes</span>
              ) : (
                <span>Exibindo {clientes.length} clientes</span>
              )}
            </div>
            <div className="flex items-center gap-3">
              <select
                value={limit}
                onChange={(e) => setLimit(Number(e.target.value))}
                className="px-3 py-1.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value={5}>5 por página</option>
                <option value={10}>10 por página</option>
                <option value={20}>20 por página</option>
              </select>
            </div>
          </div>
          {totalPages != null && total != null && (
            <div className="pt-4 border-t border-gray-200">
              <Pagination
                currentPage={page}
                totalPages={totalPages}
                totalItems={total}
                itemsPerPage={limit}
                onPageChange={setPage}
                itemLabel="cliente"
              />
            </div>
          )}
        </div>
      )}

      {/* Botão Voltar ao Topo - Aba Participação */}
      {activeTab === 'participacao' && showScrollToTop && (
        <button
          onClick={scrollToTop}
          className="fixed bottom-8 right-8 z-50 p-4 bg-gradient-to-r from-amber-500 to-orange-600 text-white rounded-full shadow-lg hover:shadow-xl transform hover:scale-110 transition-all duration-300 animate-bounce hover:animate-none flex items-center justify-center group"
          title="Voltar ao topo"
          aria-label="Voltar ao topo"
        >
          <ArrowUpIcon className="h-6 w-6 group-hover:translate-y-[-2px] transition-transform duration-300" />
        </button>
      )}

      {/* Aba e-BEF */}
      {activeTab === 'e-bef' && (
        <EBEFTab />
      )}

      {/* Aba de CFOP */}
      {activeTab === 'cfop' && (
        <CFOPTab />
      )}

      {/* Aba de Cota de Aprendizagem - porte ME/EPP/Demais pelo faturamento do SCI */}
      {activeTab === 'cota-aprendizagem' && (
        <CotaAprendizagemTab />
      )}

      {/* Aba de CNAE */}
      {activeTab === 'cnae' && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200" style={{ overflow: 'visible' }}>
          <div className="px-6 py-4 border-b border-gray-200 bg-gradient-to-r from-purple-50 to-pink-50">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2">
                  <DocumentTextIcon className="h-5 w-5 text-purple-600" />
                  Busca por CNAE
                </h2>
                <p className="text-xs text-gray-600 mt-1">
                  Encontre clientes pela atividade principal ou secundária
                </p>
              </div>
            </div>
          </div>

          <div className="p-6" style={{ overflow: 'visible' }}>
            {/* Busca por Grupo */}
            <div className="mb-6" style={{ overflow: 'visible' }}>
              <label htmlFor="grupoCNAE" className="block text-sm font-medium text-gray-700 mb-2">
                Buscar por Grupo de Atividades
              </label>
              
              <div className="flex gap-4" style={{ overflow: 'visible' }}>
                {/* Selectbox */}
                <div className="flex-1 relative grupo-dropdown-container" style={{ overflow: 'visible' }}>
                  <button
                    type="button"
                    onClick={() => setGrupoDropdownAberto(!grupoDropdownAberto)}
                    disabled={loadingGrupos}
                    className="w-full px-4 py-3 pl-12 pr-10 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-purple-500 text-lg text-left bg-white disabled:bg-gray-100 disabled:cursor-not-allowed hover:border-gray-400 transition-colors"
                  >
                    <span className={gruposSelecionados.length > 0 ? 'text-gray-900' : 'text-gray-500'}>
                      {loadingGrupos 
                        ? 'Carregando grupos...' 
                        : gruposSelecionados.length > 0
                          ? `${gruposSelecionados.length} grupo${gruposSelecionados.length > 1 ? 's' : ''} selecionado${gruposSelecionados.length > 1 ? 's' : ''}`
                          : 'Selecione um ou mais grupos de atividades'}
                    </span>
                  </button>
                  <FunnelIcon className="absolute left-4 top-1/2 transform -translate-y-1/2 h-5 w-5 text-gray-400 pointer-events-none" />
                  <ChevronDownIcon className={`absolute right-4 top-1/2 transform -translate-y-1/2 h-5 w-5 text-gray-400 pointer-events-none transition-transform ${grupoDropdownAberto ? 'rotate-180' : ''}`} />
                
                {grupoDropdownAberto && (
                  <>
                    <style>{`
                      .grupo-dropdown-scroll::-webkit-scrollbar {
                        width: 8px;
                      }
                      .grupo-dropdown-scroll::-webkit-scrollbar-track {
                        background: #f3f4f6;
                        border-radius: 4px;
                      }
                      .grupo-dropdown-scroll::-webkit-scrollbar-thumb {
                        background: #9333ea;
                        border-radius: 4px;
                      }
                      .grupo-dropdown-scroll::-webkit-scrollbar-thumb:hover {
                        background: #7e22ce;
                      }
                      .grupo-grid {
                        display: grid;
                        grid-template-columns: repeat(3, 1fr);
                        gap: 0.5rem;
                      }
                      @media (max-width: 1024px) {
                        .grupo-grid {
                          grid-template-columns: repeat(2, 1fr);
                        }
                      }
                      @media (max-width: 640px) {
                        .grupo-grid {
                          grid-template-columns: 1fr;
                        }
                      }
                    `}</style>
                    <div 
                      className="absolute w-full mt-1 bg-white border border-gray-300 rounded-lg shadow-lg max-h-96 overflow-y-auto grupo-dropdown-scroll" 
                      style={{
                        scrollbarWidth: 'thin',
                        scrollbarColor: '#9333ea #f3f4f6',
                        zIndex: 9999
                      }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="py-3 px-4">
                        <div className="text-xs text-gray-500 mb-3 pb-2 border-b border-gray-200 font-medium uppercase">
                          Selecione múltiplos grupos (clique em "Buscar" para aplicar)
                        </div>
                        
                        {/* Grid de 3 colunas */}
                        <div className="grupo-grid">
                          {gruposCNAE.map((grupo) => {
                            const isSelected = gruposSelecionados.includes(grupo.nome);
                            return (
                              <label
                                key={grupo.nome}
                                className={`flex items-center space-x-2 px-3 py-2.5 rounded-md cursor-pointer transition-colors ${
                                  isSelected ? 'bg-purple-50 border border-purple-200' : 'hover:bg-gray-50 border border-transparent'
                                }`}
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  onChange={(e) => {
                                    e.stopPropagation();
                                    handleGrupoChange(grupo.nome);
                                  }}
                                  className="w-4 h-4 rounded border-2 border-gray-400 bg-white text-purple-600 focus:ring-purple-500 focus:ring-2 cursor-pointer flex-shrink-0"
                                  style={{
                                    accentColor: '#9333ea',
                                    minWidth: '16px',
                                    minHeight: '16px'
                                  }}
                                  aria-label={`Selecionar grupo ${grupo.nome}`}
                                />
                                <span
                                  className={`text-sm font-medium flex-1 ${
                                    isSelected ? 'text-purple-900' : 'text-gray-700'
                                  }`}
                                >
                                  {grupo.nome}
                                  <span className="text-xs text-gray-500 ml-1 font-normal block">
                                    ({grupo.cnaes.length} CNAE{grupo.cnaes.length !== 1 ? 's' : ''})
                                  </span>
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </>
                )}
                </div>
                
                {/* Botão Buscar ao lado */}
                <div className="flex items-end">
                  <button
                    onClick={handleBuscarPorGrupo}
                    disabled={loadingCNAE || gruposSelecionados.length === 0}
                    className="px-6 py-3 bg-purple-600 text-white rounded-lg hover:bg-purple-700 focus:ring-2 focus:ring-purple-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center gap-2"
                  >
                    {loadingCNAE ? (
                      <>
                        <svg className="animate-spin h-5 w-5" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                        </svg>
                        Buscando...
                      </>
                    ) : (
                      <>
                        <MagnifyingGlassIcon className="h-5 w-5" />
                        Buscar
                      </>
                    )}
                  </button>
                </div>
              </div>
              
              {/* Radio buttons de modo de busca - aparecem ABAIXO quando múltiplos grupos */}
              {gruposSelecionados.length > 1 && (
                <div className="mt-4 p-5 bg-gray-50 rounded-lg border border-gray-200">
                  <div className="text-sm font-semibold text-gray-700 mb-3">
                    Como buscar nos grupos selecionados?
                  </div>
                  
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {/* Opção OR - Qualquer um */}
                    <label
                      className={`flex items-start gap-3 p-4 rounded-lg border-2 cursor-pointer transition-all ${
                        modoBuscaGrupos === 'OR'
                          ? 'border-blue-500 bg-blue-50 shadow-sm'
                          : 'border-gray-200 bg-white hover:border-gray-300 hover:bg-gray-50'
                      }`}
                    >
                      <input
                        type="radio"
                        name="modoBusca"
                        checked={modoBuscaGrupos === 'OR'}
                        onChange={() => setModoBuscaGrupos('OR')}
                        className="mt-0.5 w-5 h-5 text-blue-600 focus:ring-blue-500 cursor-pointer"
                      />
                      <div className="flex-1">
                        <div className="font-semibold text-gray-900 mb-1">
                          Clientes com QUALQUER UM dos CNAEs
                        </div>
                        <div className="text-xs text-gray-600">
                          Retorna clientes que tenham CNAE de pelo menos um dos grupos selecionados
                        </div>
                      </div>
                    </label>

                    {/* Opção AND - Todos */}
                    <label
                      className={`flex items-start gap-3 p-4 rounded-lg border-2 cursor-pointer transition-all ${
                        modoBuscaGrupos === 'AND'
                          ? 'border-purple-500 bg-purple-50 shadow-sm'
                          : 'border-gray-200 bg-white hover:border-gray-300 hover:bg-gray-50'
                      }`}
                    >
                      <input
                        type="radio"
                        name="modoBusca"
                        checked={modoBuscaGrupos === 'AND'}
                        onChange={() => setModoBuscaGrupos('AND')}
                        className="mt-0.5 w-5 h-5 text-purple-600 focus:ring-purple-500 cursor-pointer"
                      />
                      <div className="flex-1">
                        <div className="font-semibold text-gray-900 mb-1">
                          Clientes com TODOS os CNAEs
                        </div>
                        <div className="text-xs text-gray-600">
                          Retorna apenas clientes que tenham CNAEs de todos os grupos selecionados
                        </div>
                      </div>
                    </label>
                  </div>
                </div>
              )}
            </div>

            <div className="mb-6 flex items-center gap-4">
              <div className="flex-1 border-t border-gray-300"></div>
              <span className="text-sm text-gray-500 font-medium">OU</span>
              <div className="flex-1 border-t border-gray-300"></div>
            </div>

            {/* Campo de Busca por Código com Tags */}
            <div className="mb-6">
              <label htmlFor="cnae" className="block text-sm font-medium text-gray-700 mb-2">
                Buscar por Código CNAE
              </label>
              <div className="flex gap-4">
                <div className="flex-1">
                  {/* Container de tags + input */}
                  <div className="min-h-[48px] px-4 py-2 border border-gray-300 rounded-lg focus-within:ring-2 focus-within:ring-purple-500 focus-within:border-purple-500 flex flex-wrap items-center gap-2 bg-white">
                    <DocumentTextIcon className="h-5 w-5 text-gray-400 flex-shrink-0" />
                    
                    {/* Tags de CNAEs */}
                    {cnaesSelecionados.map((cnaeTag, index) => (
                      <span
                        key={index}
                        className="inline-flex items-center gap-1 px-3 py-1 bg-purple-100 text-purple-800 rounded-full text-sm font-medium border border-purple-300"
                      >
                        {cnaeTag}
                        <button
                          type="button"
                          onClick={() => removerCNAETag(cnaeTag)}
                          className="hover:bg-purple-200 rounded-full p-0.5 transition-colors"
                          aria-label={`Remover CNAE ${cnaeTag}`}
                        >
                          <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 20 20">
                            <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                          </svg>
                        </button>
                      </span>
                    ))}
                    
                    {/* Input para adicionar CNAE */}
                    <input
                      id="cnae"
                      type="text"
                      value={cnae}
                      onChange={handleCnaeChange}
                      onKeyDown={handleCnaeKeyPress}
                      onBlur={adicionarCNAETag}
                      placeholder={cnaesSelecionados.length === 0 ? "Ex: 6201-5/00 (Enter, Tab ou vírgula para adicionar)" : "Adicione mais..."}
                      maxLength={9}
                      className="flex-1 min-w-[200px] outline-none text-lg bg-transparent"
                    />
                  </div>
                </div>
                <div className="flex items-end">
                  <button
                    onClick={handleBuscarCNAE}
                    disabled={loadingCNAE || (cnaesSelecionados.length === 0 && !cnae.trim())}
                    className="px-6 py-3 bg-purple-600 text-white rounded-lg hover:bg-purple-700 focus:ring-2 focus:ring-purple-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center gap-2"
                  >
                    {loadingCNAE ? (
                      <>
                        <svg className="animate-spin h-5 w-5" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                        </svg>
                        Buscando...
                      </>
                    ) : (
                      <>
                        <MagnifyingGlassIcon className="h-5 w-5" />
                        Buscar
                      </>
                    )}
                  </button>
                </div>
              </div>
              <p className="mt-2 text-sm text-gray-500">
                Pressione Enter, Tab ou vírgula para adicionar cada CNAE. Formato: XXXX-X/XX (ex: 6201-5/00)
              </p>
              
              {/* Radio buttons para modo de busca - aparece quando múltiplos CNAEs */}
              {cnaesSelecionados.length > 1 && (
                <div className="mt-4 p-5 bg-gray-50 rounded-lg border border-gray-200">
                  <div className="text-sm font-semibold text-gray-700 mb-3">
                    Como buscar nos CNAEs selecionados?
                  </div>
                  
                  <div className="space-y-3">
                    {/* Opção OR - Qualquer um */}
                    <label
                      className={`flex items-start gap-3 p-4 rounded-lg border-2 cursor-pointer transition-all ${
                        modoBuscaCNAEs === 'OR'
                          ? 'border-blue-500 bg-blue-50 shadow-sm'
                          : 'border-gray-200 bg-white hover:border-gray-300 hover:bg-gray-50'
                      }`}
                    >
                      <input
                        type="radio"
                        name="modoBuscaCNAEs"
                        checked={modoBuscaCNAEs === 'OR'}
                        onChange={() => setModoBuscaCNAEs('OR')}
                        className="mt-0.5 w-5 h-5 text-blue-600 focus:ring-blue-500 cursor-pointer"
                      />
                      <div className="flex-1">
                        <div className="font-semibold text-gray-900 mb-1">
                          Clientes com QUALQUER UM dos CNAEs
                        </div>
                        <div className="text-xs text-gray-600">
                          Retorna clientes que tenham pelo menos um dos CNAEs selecionados
                        </div>
                      </div>
                    </label>

                    {/* Opção AND - Todos */}
                    <label
                      className={`flex items-start gap-3 p-4 rounded-lg border-2 cursor-pointer transition-all ${
                        modoBuscaCNAEs === 'AND'
                          ? 'border-purple-500 bg-purple-50 shadow-sm'
                          : 'border-gray-200 bg-white hover:border-gray-300 hover:bg-gray-50'
                      }`}
                    >
                      <input
                        type="radio"
                        name="modoBuscaCNAEs"
                        checked={modoBuscaCNAEs === 'AND'}
                        onChange={() => setModoBuscaCNAEs('AND')}
                        className="mt-0.5 w-5 h-5 text-purple-600 focus:ring-purple-500 cursor-pointer"
                      />
                      <div className="flex-1">
                        <div className="font-semibold text-gray-900 mb-1">
                          Clientes com TODOS os CNAEs
                        </div>
                        <div className="text-xs text-gray-600">
                          Retorna apenas clientes que tenham todos os CNAEs selecionados
                        </div>
                      </div>
                    </label>
                  </div>
                </div>
              )}
            </div>

            {/* Resultados */}
            {buscouCNAE && (
              <div className="border-t border-gray-200 pt-6">
                <div className="mb-6 flex items-center justify-between">
                  <div>
                    <h3 className="text-xl font-bold text-gray-900 flex items-center gap-2">
                      <BuildingOfficeIcon className="h-6 w-6 text-purple-600" />
                      Resultados
                    </h3>
                    <p className="text-sm text-gray-500 mt-1">
                      {clientesCNAE.length} {clientesCNAE.length === 1 ? 'cliente encontrado' : 'clientes encontrados'}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    {clientesCNAE.length > 0 && (
                      <div className="flex items-center gap-2 px-4 py-2 bg-purple-100 rounded-lg">
                        <span className="text-sm font-semibold text-purple-700">
                          {clientesCNAE.length}
                        </span>
                      </div>
                    )}
                    {clientesCNAE.length > 0 && (
                      <button
                        onClick={handleExportarCNAE}
                        disabled={exportandoCNAE}
                        className="inline-flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-green-600 to-emerald-600 text-white rounded-lg hover:from-green-700 hover:to-emerald-700 focus:ring-2 focus:ring-green-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-md hover:shadow-lg font-medium"
                        title="Exportar resultados para Excel"
                      >
                        {exportandoCNAE ? (
                          <>
                            <svg className="animate-spin h-5 w-5" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                            </svg>
                            Exportando...
                          </>
                        ) : (
                          <>
                            <DocumentArrowDownIcon className="h-5 w-5" />
                            Exportar Excel
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>

                {clientesCNAE.length === 0 ? (
                  <div className="text-center py-16 bg-gradient-to-br from-gray-50 to-gray-100 rounded-2xl border-2 border-dashed border-gray-300">
                    <BuildingOfficeIcon className="h-16 w-16 text-gray-400 mx-auto mb-4" />
                    <p className="text-lg font-medium text-gray-600 mb-2">Nenhum cliente encontrado</p>
                    <p className="text-sm text-gray-500">
                      {gruposSelecionados.length > 0
                        ? `Nenhum cliente possui CNAE dos grupos selecionados`
                        : 'Nenhum cliente encontrado com este CNAE'}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {clientesCNAE.map((cliente, index) => {
                      let atividadesSecundarias: any[] = [];
                      try {
                        const valor = (cliente as any).atividades_secundarias;
                        if (typeof valor === 'string') {
                          atividadesSecundarias = JSON.parse(valor);
                        } else if (Array.isArray(valor)) {
                          atividadesSecundarias = valor;
                        }
                      } catch {
                        // Ignorar erros de parsing
                      }

                      const cnaePrincipal = formatarCNAE((cliente as any).atividade_principal_code);
                      const cnaePrincipalText = (cliente as any).atividade_principal_text;

                      return (
                        <div
                          key={cliente.id}
                          className="group bg-white rounded-xl shadow-sm border border-gray-200 hover:shadow-lg hover:border-purple-300 transition-all duration-300 cursor-pointer overflow-hidden"
                          style={{
                            animation: `fadeInUp 0.4s ease-out ${index * 0.03}s both`
                          }}
                          onClick={() => {
                            // Passar o termo de busca (CNAE ou grupo) para o modal
                            // Se foi busca por CNAE, passar o código (apenas números)
                            // Se foi busca por grupo, passar o nome do grupo
                            let termoBusca = '';
                            if (cnae.trim()) {
                              // Busca por CNAE - passar apenas os dígitos (2 primeiros)
                              const cnaeLimpo = cnae.replace(/[.\-\/]/g, '');
                              termoBusca = cnaeLimpo.substring(0, 2);
                            } else if (gruposSelecionados.length > 0) {
                              // Busca por grupos - passar os nomes dos grupos
                              termoBusca = gruposSelecionados.join(', ');
                            }
                            handleViewCliente(cliente, termoBusca);
                          }}
                        >
                          <div className="flex items-center gap-4 p-5">
                            {/* Ícone/Logo */}
                            <div className="flex-shrink-0">
                              <div className="w-14 h-14 bg-gradient-to-br from-purple-500 to-pink-500 rounded-xl flex items-center justify-center shadow-md group-hover:shadow-lg transition-shadow">
                                <BuildingOfficeIcon className="h-7 w-7 text-white" />
                              </div>
                            </div>

                            {/* Informações Principais */}
                            <div className="flex-1 min-w-0">
                              <div className="flex items-start justify-between gap-4 mb-2">
                                <div className="flex-1 min-w-0">
                                  <h4 className="text-lg font-bold text-gray-900 truncate group-hover:text-purple-600 transition-colors">
                                    {displayUppercase(cliente.razao_social || cliente.nome, 'N/A')}
                                  </h4>
                                  {(cliente as any).fantasia && (
                                    <p className="text-sm text-gray-500 truncate mt-0.5">
                                      {displayUppercase((cliente as any).fantasia)}
                                    </p>
                                  )}
                                </div>
                                <ArrowRightIcon className="h-5 w-5 text-gray-400 group-hover:text-purple-600 group-hover:translate-x-1 transition-all duration-300 flex-shrink-0" />
                              </div>

                              {/* Informações em Linha */}
                              <div className="flex flex-wrap items-center gap-4 mt-3">
                                {/* CNPJ */}
                                <div className="flex items-center gap-2">
                                  <div className="flex items-center gap-1.5 px-2.5 py-1 bg-gray-100 rounded-lg">
                                    <DocumentTextIcon className="h-4 w-4 text-gray-600" />
                                    <span className="text-sm font-semibold text-gray-700">
                                      {formatarCpfCnpj(cliente.cnpj_limpo || (cliente as any).cnpj)}
                                    </span>
                                  </div>
                                </div>

                                {/* CNAE Principal */}
                                {cnaePrincipal && (
                                  <div className="flex items-center gap-2">
                                    <span className="text-xs text-gray-500 font-medium">CNAE Principal:</span>
                                    <div className="flex items-center gap-1.5 px-2.5 py-1 bg-purple-50 border border-purple-200 rounded-lg">
                                      <span className="text-sm font-bold text-purple-700">
                                        {cnaePrincipal}
                                      </span>
                                    </div>
                                    {cnaePrincipalText && (
                                      <span className="text-xs text-gray-600 max-w-xs truncate" title={cnaePrincipalText}>
                                        {cnaePrincipalText}
                                      </span>
                                    )}
                                  </div>
                                )}

                                {/* Atividades Secundárias */}
                                {atividadesSecundarias.length > 0 && (
                                  <div className="flex items-center gap-2">
                                    <span className="text-xs text-gray-500 font-medium">Secundárias:</span>
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      {atividadesSecundarias.slice(0, 2).map((atividade: any, idx: number) => (
                                        <div
                                          key={idx}
                                          className="inline-flex items-center px-2 py-0.5 bg-indigo-50 border border-indigo-200 rounded-md"
                                        >
                                          <span className="text-xs font-semibold text-indigo-700">
                                            {formatarCNAE(atividade.code)}
                                          </span>
                                        </div>
                                      ))}
                                      {atividadesSecundarias.length > 2 && (
                                        <div className="inline-flex items-center px-2 py-0.5 bg-gray-100 border border-gray-300 rounded-md">
                                          <span className="text-xs font-medium text-gray-600">
                                            +{atividadesSecundarias.length - 2}
                                          </span>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Barra de Progresso no Hover */}
                          <div className="h-1 bg-gray-100 overflow-hidden">
                            <div className="h-full bg-gradient-to-r from-purple-500 to-pink-500 w-0 group-hover:w-full transition-all duration-500"></div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Aba de Faturamento SCI */}
      {activeTab === 'faturamento-sci' && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          {/* Resultado da Consulta Personalizada - Exibido na própria página */}
          {resultadoConsultaPersonalizada ? (
            <div className="bg-gradient-to-br from-purple-50 via-white to-blue-50 rounded-lg">
              {/* Header com botão voltar e download */}
              <div className="bg-gradient-to-r from-purple-600 to-blue-600 text-white px-4 py-3 rounded-t-lg shadow-md">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => {
                        setResultadoConsultaPersonalizada(null);
                      }}
                      className="p-1.5 hover:bg-white/20 rounded-lg transition-colors"
                    >
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
                      </svg>
                    </button>
                    <div className="flex items-center gap-4">
                      <div>
                        <h2 className="text-base font-bold">Resultado da Consulta</h2>
                        <p className="text-purple-100 text-xs mt-0.5">Faturamento {resultadoConsultaPersonalizada.tipoFaturamento === 'detalhado' ? 'Detalhado' : 'Consolidado'}</p>
                      </div>
                      <div className="h-6 w-px bg-white/30"></div>
                      <div className="flex items-center gap-2">
                        <span className="text-purple-100 text-xs">Tipo:</span>
                        <span className="px-2 py-1 bg-white/20 backdrop-blur-sm rounded text-xs font-semibold">
                          {resultadoConsultaPersonalizada.tipoFaturamento === 'detalhado' ? 'Detalhado' : 'Consolidado'}
                        </span>
                        {resultadoConsultaPersonalizada.somarMatrizFilial && (
                          <>
                            <span className="text-purple-100 text-xs">•</span>
                            <span className="text-purple-100 text-xs">Somar Matriz e Filial: Sim</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  <button
                    onClick={gerarPDFConsultaPersonalizada}
                    className="flex items-center gap-2 px-3 py-1.5 bg-white/20 hover:bg-white/30 backdrop-blur-sm rounded-lg transition-colors text-sm font-medium"
                    title="Baixar PDF"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                    </svg>
                    <span>Baixar PDF</span>
                  </button>
                </div>
              </div>

              <div className="p-4 space-y-3">
                {/* Card de Informações do Cliente */}
                  <div className="bg-white rounded-lg shadow-md p-4 border border-gray-100">
                    <h3 className="text-sm font-semibold text-gray-900 mb-3 flex items-center gap-2">
                      <svg className="w-4 h-4 text-purple-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                      </svg>
                      Informações do Cliente
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div className="bg-gradient-to-br from-purple-50 to-purple-100 rounded-lg p-3">
                        <p className="text-xs font-medium text-purple-600 uppercase tracking-wide mb-1">Razão Social</p>
                        <p className="text-sm font-semibold text-gray-900 leading-tight">{displayUppercase(resultadoConsultaPersonalizada.cliente.razao_social)}</p>
                      </div>
                      <div className="bg-gradient-to-br from-blue-50 to-blue-100 rounded-lg p-3">
                        <p className="text-xs font-medium text-blue-600 uppercase tracking-wide mb-1">CNPJ</p>
                        <p className="text-sm font-semibold text-gray-900">{formatCNPJ(resultadoConsultaPersonalizada.cliente.cnpj)}</p>
                      </div>
                      <div className="bg-gradient-to-br from-green-50 to-green-100 rounded-lg p-3">
                        <p className="text-xs font-medium text-green-600 uppercase tracking-wide mb-1">Código SCI</p>
                        <p className="text-sm font-semibold text-gray-900">{resultadoConsultaPersonalizada.cliente.codigo_sci}</p>
                      </div>
                      <div className="bg-gradient-to-br from-orange-50 to-orange-100 rounded-lg p-3">
                        <p className="text-xs font-medium text-orange-600 uppercase tracking-wide mb-1">Período</p>
                        <p className="text-sm font-semibold text-gray-900">
                          {formatPeriodoComOffset(
                            resultadoConsultaPersonalizada.periodo.dataInicial,
                            resultadoConsultaPersonalizada.periodo.dataFinal
                          )}
                        </p>
                      </div>
                    </div>
                  </div>

                {/* Card de Total */}
                <div className="bg-gradient-to-r from-purple-600 to-blue-600 rounded-lg shadow-lg p-4 text-white">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-purple-100 text-xs font-medium mb-1">Total do Período</p>
                      <h3 className="text-2xl font-bold">{formatarMoedaFaturamento(resultadoConsultaPersonalizada.total)}</h3>
                    </div>
                    <div className="bg-white/20 backdrop-blur-sm rounded-lg p-3">
                      <svg className="w-8 h-8 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                    </div>
                  </div>
                </div>

                {/* Tabela de Detalhes */}
                <div className="bg-white rounded-lg shadow-md border border-gray-100 overflow-hidden">
                  <div className="px-4 py-3 bg-gradient-to-r from-gray-50 to-gray-100 border-b border-gray-200">
                    <h3 className="text-sm font-semibold text-gray-900 flex items-center gap-2">
                      <svg className="w-4 h-4 text-gray-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                      </svg>
                      Detalhes do Faturamento
                    </h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-gray-200">
                      <thead className="bg-gray-50">
                        <tr>
                          <th className="px-4 py-2.5 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">Período</th>
                          {resultadoConsultaPersonalizada.tipoFaturamento === 'detalhado' && (
                            <>
                              <th className="px-3 py-2.5 text-right text-xs font-semibold text-gray-700 uppercase tracking-wider">Vendas Brutas</th>
                              <th className="px-3 py-2.5 text-right text-xs font-semibold text-gray-700 uppercase tracking-wider">Devoluções</th>
                              <th className="px-3 py-2.5 text-right text-xs font-semibold text-gray-700 uppercase tracking-wider">Vendas Liquidadas</th>
                              <th className="px-3 py-2.5 text-right text-xs font-semibold text-gray-700 uppercase tracking-wider">Serviços</th>
                              <th className="px-3 py-2.5 text-right text-xs font-semibold text-gray-700 uppercase tracking-wider">Outras Receitas</th>
                              <th className="px-3 py-2.5 text-right text-xs font-semibold text-gray-700 uppercase tracking-wider">Operações Imobiliárias</th>
                            </>
                          )}
                          <th className="px-4 py-2.5 text-right text-xs font-semibold text-gray-700 uppercase tracking-wider">Faturamento Total</th>
                        </tr>
                      </thead>
                      <tbody className="bg-white divide-y divide-gray-200">
                        {resultadoConsultaPersonalizada.detalhes.length > 0 ? (
                          resultadoConsultaPersonalizada.detalhes.map((detalhe: any, index: number) => (
                            <tr 
                              key={index} 
                              className={`transition-colors hover:bg-gray-50 ${
                                detalhe.descricao === 'Total do Período' 
                                  ? 'bg-gradient-to-r from-purple-50 to-blue-50 font-semibold border-t-2 border-purple-300' 
                                  : 'bg-white'
                              }`}
                            >
                              <td className="px-4 py-2.5 whitespace-nowrap text-sm font-medium text-gray-900">
                                {detalhe.descricao || '-'}
                              </td>
                              {resultadoConsultaPersonalizada.tipoFaturamento === 'detalhado' && (
                                <>
                                  <td className="px-3 py-2.5 whitespace-nowrap text-xs text-gray-700 text-right">
                                    {formatarMoedaFaturamento(detalhe.vendasBrutas || 0)}
                                  </td>
                                  <td className="px-3 py-2.5 whitespace-nowrap text-xs text-gray-700 text-right">
                                    {formatarMoedaFaturamento(detalhe.devolucoesDeducoes || 0)}
                                  </td>
                                  <td className="px-3 py-2.5 whitespace-nowrap text-xs text-gray-700 text-right">
                                    {formatarMoedaFaturamento(detalhe.vendasLiquidadas || 0)}
                                  </td>
                                  <td className="px-3 py-2.5 whitespace-nowrap text-xs text-gray-700 text-right">
                                    {formatarMoedaFaturamento(detalhe.servicos || 0)}
                                  </td>
                                  <td className="px-3 py-2.5 whitespace-nowrap text-xs text-gray-700 text-right">
                                    {formatarMoedaFaturamento(detalhe.outrasReceitas || 0)}
                                  </td>
                                  <td className="px-3 py-2.5 whitespace-nowrap text-xs text-gray-700 text-right">
                                    {formatarMoedaFaturamento(detalhe.operacoesImobiliarias || 0)}
                                  </td>
                                </>
                              )}
                              <td className={`px-4 py-2.5 whitespace-nowrap text-sm text-right ${
                                detalhe.descricao === 'Total do Período' 
                                  ? 'font-bold text-purple-700 text-base' 
                                  : 'font-semibold text-gray-900'
                              }`}>
                                {formatarMoedaFaturamento(detalhe.faturamentoTotal || detalhe.valor || 0)}
                              </td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan={resultadoConsultaPersonalizada.tipoFaturamento === 'detalhado' ? 8 : 2} className="px-4 py-8 text-center">
                              <div className="flex flex-col items-center justify-center text-gray-400">
                                <svg className="w-8 h-8 mb-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                                </svg>
                                <p className="text-xs">Nenhum detalhe encontrado</p>
                              </div>
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <>
              <div className="px-4 py-3 border-b border-gray-200 bg-gradient-to-r from-blue-50 to-cyan-50">
                <div>
                  <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2">
                    <CurrencyDollarIcon className="h-5 w-5 text-blue-600" />
                    Faturamento SCI
                  </h2>
                  <p className="text-xs text-gray-600 mt-1">
                    Gerencie o faturamento dos últimos 2 anos ({anosParaBuscarFaturamento.join(' e ')}) para declaração IRPF. Atualização apenas manual (ícone de atualizar em cada cliente).
                  </p>
                </div>
              </div>

              <div className="p-6">
            {loadingFaturamento && clientesFaturamento.length === 0 ? (
              <div className="flex items-center justify-center py-12">
                <ArrowPathIcon className="animate-spin h-8 w-8 text-blue-600" />
                <span className="ml-3 text-gray-600">Carregando empresas...</span>
              </div>
            ) : clientesFaturamento.length === 0 ? (
              <div className="text-center py-12 text-gray-500">
                <p>Nenhum cliente (matriz ou filial) com código SCI encontrado.</p>
              </div>
            ) : clientesFaturamentoFiltrados.length === 0 ? (
              <div className="text-center py-12 text-gray-500">
                <p className="font-medium">Nenhuma empresa encontrada com os filtros atuais.</p>
                {filtroPorteFaturamento !== 'todos' && (
                  <button
                    onClick={() => setFiltroPorteFaturamento('todos')}
                    className="mt-3 text-sm text-purple-600 hover:text-purple-800 font-semibold underline"
                  >
                    Limpar filtro de porte
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {/* Resumo do que está sendo exibido, quando há filtro ativo */}
                {(filtroPorteFaturamento !== 'todos' || searchFaturamento) && (
                  <div className="text-sm text-gray-600">
                    Exibindo <strong>{clientesFaturamentoFiltrados.length}</strong> de{' '}
                    <strong>{clientesFaturamento.length}</strong> empresas
                    {filtroPorteFaturamento !== 'todos' && (
                      <>
                        {' '}· porte:{' '}
                        <strong>
                          {portesDisponiveisFaturamento.find((p) => p.valor === filtroPorteFaturamento)?.rotulo ||
                            filtroPorteFaturamento}
                        </strong>
                      </>
                    )}
                  </div>
                )}

                {/* Lista: um item por (Cliente + Empresa) — Matriz e Filiais como linhas separadas */}
                <div className="space-y-4">
                  {clientesFaturamentoFiltrados
                    .flatMap((cliente) => {
                      const data = faturamentoData.get(cliente.id);
                      const faturamento = data?.faturamento || [];
                      const empresas = data?.empresas;
                      const exibirPorEmpresa = empresas && empresas.length > 0;

                      const renderCardsFaturamento = (lista: FaturamentoAnual[], tituloEmpresa?: string) => (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          {lista.map((fat) => (
                            <div
                              key={tituloEmpresa ? `${tituloEmpresa}-${fat.ano}` : fat.ano}
                              onClick={() => exibirDetalhesFaturamento(cliente.id, fat.ano)}
                              className="bg-white rounded-lg border border-gray-200 p-4 cursor-pointer hover:border-purple-400 hover:shadow-md transition-all duration-200"
                            >
                              <div className="flex items-center justify-between mb-3">
                                <h4 className="text-base font-semibold text-gray-900">
                                  Faturamento {fat.ano}
                                </h4>
                                <span className="text-lg font-bold text-green-700">
                                  {formatarMoedaFaturamento(fat.valorTotal)}
                                </span>
                              </div>
                              <div className="text-xs text-gray-600 mb-2">
                                Período: 02/01/{fat.ano} a 01/01/{fat.ano + 1}
                              </div>
                              <div className="flex items-center justify-between text-sm">
                                <span className="text-gray-600">Média Mensal:</span>
                                <span className="font-semibold text-blue-700">
                                  {formatarMoedaFaturamento(fat.mediaMensal || 0)}
                                </span>
                              </div>
                              <div className="mt-3 pt-3 border-t border-gray-100">
                                <span className="text-xs text-purple-600 font-medium flex items-center gap-1">
                                  <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                                  </svg>
                                  Clique para ver detalhes
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      );

                      const tipoEmpresaLabel = (cliente as any).tipo_empresa === 'Filial' ? 'Filial' : 'Matriz';
                      const cabecalhoCliente = (
                        <div className="flex items-center justify-between mb-4">
                          <div>
                            <h3 className="text-lg font-semibold text-gray-900">
                              {displayUppercase(cliente.razao_social || cliente.nome, 'Sem nome')}
                            </h3>
                            <div className="flex items-center gap-4 mt-1 text-sm text-gray-600">
                              <div className="flex items-center gap-2">
                                <span>CNPJ: {(() => {
                                  const cnpjValue = cliente.cnpj_limpo || cliente.cnpj || '';
                                  const cnpjKey = cnpjValue.replace(/\D/g, '');
                                  const cnpjFormatado = cnpjValue ? formatCNPJ(cnpjKey) : '-';
                                  return cnpjFormatado;
                                })()}</span>
                                {(() => {
                                  const cnpjValue = cliente.cnpj_limpo || cliente.cnpj || '';
                                  const cnpjKey = cnpjValue.replace(/\D/g, '');
                                  if (!cnpjKey) return null;
                                  return (
                                    <button
                                      onClick={() => copyToClipboard(cnpjKey, cnpjKey)}
                                      className="p-1 hover:bg-gray-200 rounded transition-colors"
                                      title="Copiar CNPJ"
                                    >
                                      {copiedCnpj === cnpjKey ? (
                                        <ClipboardDocumentCheckIcon className="h-4 w-4 text-green-600" />
                                      ) : (
                                        <ClipboardDocumentIcon className="h-4 w-4 text-gray-500" />
                                      )}
                                    </button>
                                  );
                                })()}
                              </div>
                              <span>Código SCI: {cliente.codigo_sci || '-'}</span>
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium bg-slate-100 text-slate-700">
                                <BuildingOfficeIcon className="h-4 w-4" />
                                {tipoEmpresaLabel}
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center gap-3">
                            {data?.ultimaAtualizacao && (
                              <div className="text-xs text-gray-500">
                                <span className="text-gray-400">Última atualização:</span>{' '}
                                <span className="font-medium">{formatDateTime(data.ultimaAtualizacao)}</span>
                              </div>
                            )}
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                atualizarFaturamentoCliente(cliente.id);
                              }}
                              disabled={data?.loading || loadingFaturamento}
                              className="p-2 bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                              title="Atualizar direto do banco SCI"
                            >
                              <ArrowPathIcon className={`h-5 w-5 ${data?.loading ? 'animate-spin' : ''}`} />
                            </button>
                          </div>
                        </div>
                      );

                      // Aba Faturamento SCI: exibir Matriz e Filial SEPARADOS (um bloco por estabelecimento)
                      if (exibirPorEmpresa) {
                        const usarTipoCadastro = empresas!.length === 1;
                        return empresas!.map((emp) => {
                          const labelEstabelecimento = usarTipoCadastro ? tipoEmpresaLabel : emp.tipo;
                          return (
                            <div
                              key={`${cliente.id}-${emp.codigo_empresa}`}
                              className="bg-gray-50 rounded-lg border border-gray-200 p-4"
                            >
                              {cabecalhoCliente}
                              {data?.error && (
                                <div className="mb-4 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-sm">
                                  <strong>Erro:</strong> {data.error}
                                </div>
                              )}
                              <div className="flex items-center gap-2 mb-3">
                                <BuildingOfficeIcon className="h-5 w-5 text-gray-500" />
                                <h4 className="text-base font-semibold text-gray-800">{labelEstabelecimento}</h4>
                              </div>
                              {emp.data.length > 0 ? (
                                renderCardsFaturamento(emp.data, labelEstabelecimento)
                              ) : (
                                <p className="text-sm text-gray-500">Nenhum dado para este período.</p>
                              )}
                              {!data?.carregado && !data?.loading && (
                                <div className="mt-4 bg-yellow-50 border border-yellow-200 text-yellow-700 px-4 py-3 rounded-lg text-sm">
                                  Clique em &quot;Atualizar&quot; para buscar o faturamento do SCI
                                </div>
                              )}
                            </div>
                          );
                        });
                      }

                      return [
                        <div key={cliente.id} className="bg-gray-50 rounded-lg border border-gray-200 p-4">
                          {cabecalhoCliente}
                          {data?.error && (
                            <div className="mb-4 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-sm">
                              <strong>Erro:</strong> {data.error}
                            </div>
                          )}
                          {faturamento.length > 0 ? renderCardsFaturamento(faturamento) : null}
                          {!data?.carregado && !data?.loading && (
                            <div className="bg-yellow-50 border border-yellow-200 text-yellow-700 px-4 py-3 rounded-lg text-sm">
                              Clique em &quot;Atualizar&quot; para buscar o faturamento do SCI
                            </div>
                          )}
                        </div>,
                      ];
                    })}
                </div>
              </div>
            )}
              </div>
            </>
          )}
        </div>
      )}

      {/* Barra de Carregamento Global */}
      {loadingConsultaPersonalizada && (
        <div className="fixed inset-0 p-4 bg-black bg-opacity-30 flex items-center justify-center z-[60]">
          <div className="bg-white rounded-xl shadow-2xl p-8 max-w-md w-full mx-4">
            <div className="text-center">
              <div className="inline-block animate-spin rounded-full h-12 w-12 border-4 border-purple-600 border-t-transparent mb-4"></div>
              <h3 className="text-lg font-semibold text-gray-900 mb-2">Consultando Faturamento</h3>
              <p className="text-sm text-gray-600 mb-6">Aguarde enquanto buscamos os dados...</p>
              
              {/* Barra de Progresso Animada */}
              <div className="w-full bg-gray-200 rounded-full h-2 overflow-hidden">
                <div className="h-full bg-gradient-to-r from-purple-500 via-purple-600 to-purple-500 rounded-full animate-progress"></div>
              </div>
              
              <style>{`
                @keyframes progress {
                  0% { transform: translateX(-100%); }
                  100% { transform: translateX(100%); }
                }
                .animate-progress {
                  animation: progress 1.5s ease-in-out infinite;
                }
              `}</style>
            </div>
          </div>
        </div>
      )}

      {/* Modal Detalhes Faturamento */}
      {showModalDetalhesFaturamento && (
        <div 
          className="fixed inset-0 p-4 bg-black bg-opacity-50 flex items-center justify-center z-[100]" 
          onClick={() => {
            console.log('[Faturamento] Fechando modal');
            setShowModalDetalhesFaturamento(false);
          }}
        >
          <div className="bg-gradient-to-br from-purple-50 via-white to-blue-50 rounded-lg max-w-7xl w-full mx-4 max-h-[90vh] overflow-y-auto shadow-xl" onClick={(e) => e.stopPropagation()}>
            {detalhesFaturamento.loading ? (
              <div className="p-6">
                <div className="flex items-center justify-center py-12">
                  <div className="animate-spin rounded-full h-12 w-12 border-4 border-purple-600 border-t-transparent"></div>
                  <span className="ml-4 text-gray-600">Carregando detalhes...</span>
                </div>
              </div>
            ) : detalhesFaturamento.dados.length === 0 ? (
              <div className="p-6">
                <div className="text-center py-12">
                  <p className="text-gray-500">Nenhum dado detalhado disponível para este período.</p>
                </div>
              </div>
            ) : detalhesFaturamento.cliente ? (
              <div>
                {/* Header com botão voltar */}
                <div className="bg-gradient-to-r from-purple-600 to-blue-600 text-white px-4 py-3 rounded-t-lg shadow-md">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <button
                        onClick={() => setShowModalDetalhesFaturamento(false)}
                        className="p-1.5 hover:bg-white/20 rounded-lg transition-colors"
                      >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
                        </svg>
                      </button>
                      <div className="flex items-center gap-4">
                        <div>
                          <h2 className="text-base font-bold">Resultado da Consulta</h2>
                          <p className="text-purple-100 text-xs mt-0.5">Faturamento Detalhado - {detalhesFaturamento.ano}</p>
                        </div>
                        <div className="h-6 w-px bg-white/30"></div>
                        <div className="flex items-center gap-2">
                          <span className="text-purple-100 text-xs">Tipo:</span>
                          <span className="px-2 py-1 bg-white/20 backdrop-blur-sm rounded text-xs font-semibold">
                            Detalhado
                          </span>
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={gerarPDFFaturamento}
                      className="flex items-center gap-2 px-4 py-2 bg-white/20 hover:bg-white/30 backdrop-blur-sm rounded-lg transition-all duration-200 text-sm font-medium"
                      title="Baixar PDF do faturamento"
                    >
                      <DocumentArrowDownIcon className="h-4 w-4" />
                      Baixar PDF
                    </button>
                  </div>
                </div>

                <div className="p-4 space-y-3">
                  {/* Card de Informações do Cliente */}
                  <div className="bg-white rounded-lg shadow-md p-4 border border-gray-100">
                    <h3 className="text-sm font-semibold text-gray-900 mb-3 flex items-center gap-2">
                      <svg className="w-4 h-4 text-purple-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                      </svg>
                      Informações do Cliente
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div className="bg-gradient-to-br from-purple-50 to-purple-100 rounded-lg p-3">
                        <p className="text-xs font-medium text-purple-600 uppercase tracking-wide mb-1">Razão Social</p>
                        <p className="text-sm font-semibold text-gray-900 leading-tight">{displayUppercase(detalhesFaturamento.cliente.razao_social || detalhesFaturamento.cliente.nome)}</p>
                      </div>
                      <div className="bg-gradient-to-br from-blue-50 to-blue-100 rounded-lg p-3">
                        <p className="text-xs font-medium text-blue-600 uppercase tracking-wide mb-1">CNPJ</p>
                        <p className="text-sm font-semibold text-gray-900">{formatCNPJ(detalhesFaturamento.cliente.cnpj_limpo || detalhesFaturamento.cliente.cnpj || '')}</p>
                      </div>
                      <div className="bg-gradient-to-br from-green-50 to-green-100 rounded-lg p-3">
                        <p className="text-xs font-medium text-green-600 uppercase tracking-wide mb-1">Código SCI</p>
                        <p className="text-sm font-semibold text-gray-900">{detalhesFaturamento.cliente.codigo_sci || '-'}</p>
                      </div>
                      <div className="bg-gradient-to-br from-orange-50 to-orange-100 rounded-lg p-3">
                        <p className="text-xs font-medium text-orange-600 uppercase tracking-wide mb-1">Período</p>
                        <p className="text-sm font-semibold text-gray-900">
                          01/01/{detalhesFaturamento.ano} a 31/12/{detalhesFaturamento.ano}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Card de Total */}
                  <div className="bg-gradient-to-r from-purple-600 to-blue-600 rounded-lg shadow-lg p-4 text-white">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-purple-100 text-xs font-medium mb-1">Total do Período</p>
                        <h3 className="text-2xl font-bold">{formatarMoedaFaturamento(
                          detalhesFaturamento.dados.reduce((sum, d) => sum + (Number(d.faturamento_total) || 0), 0)
                        )}</h3>
                      </div>
                      <div className="bg-white/20 backdrop-blur-sm rounded-lg p-3">
                        <svg className="w-8 h-8 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                      </div>
                    </div>
                  </div>

                  {/* Tabela de Detalhes */}
                  <div className="bg-white rounded-lg shadow-md border border-gray-100 overflow-hidden">
                    <div className="px-4 py-3 bg-gradient-to-r from-gray-50 to-gray-100 border-b border-gray-200">
                      <h3 className="text-sm font-semibold text-gray-900 flex items-center gap-2">
                        <svg className="w-4 h-4 text-gray-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                        </svg>
                        Detalhes do Faturamento
                      </h3>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="min-w-full divide-y divide-gray-200">
                        <thead className="bg-gray-50">
                          <tr>
                            <th className="px-4 py-2.5 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">Período</th>
                            <th className="px-3 py-2.5 text-right text-xs font-semibold text-gray-700 uppercase tracking-wider">Vendas Brutas</th>
                            <th className="px-3 py-2.5 text-right text-xs font-semibold text-gray-700 uppercase tracking-wider">Devoluções</th>
                            <th className="px-3 py-2.5 text-right text-xs font-semibold text-gray-700 uppercase tracking-wider">Vendas Liquidadas</th>
                            <th className="px-3 py-2.5 text-right text-xs font-semibold text-gray-700 uppercase tracking-wider">Serviços</th>
                            <th className="px-3 py-2.5 text-right text-xs font-semibold text-gray-700 uppercase tracking-wider">Outras Receitas</th>
                            <th className="px-3 py-2.5 text-right text-xs font-semibold text-gray-700 uppercase tracking-wider">Operações Imobiliárias</th>
                            <th className="px-4 py-2.5 text-right text-xs font-semibold text-gray-700 uppercase tracking-wider">Faturamento Total</th>
                          </tr>
                        </thead>
                        <tbody className="bg-white divide-y divide-gray-200">
                          {detalhesFaturamento.dados.map((mes: any, index: number) => (
                            <tr 
                              key={index} 
                              className="transition-colors hover:bg-gray-50 bg-white"
                            >
                              <td className="px-4 py-2.5 whitespace-nowrap text-sm font-medium text-gray-900">
                                {mes.mes_ano || `${mes.mes}/${detalhesFaturamento.ano}`}
                              </td>
                              <td className="px-3 py-2.5 whitespace-nowrap text-xs text-gray-700 text-right">
                                {formatarMoedaFaturamento(Number(mes.vendas_brutas) || 0)}
                              </td>
                              <td className="px-3 py-2.5 whitespace-nowrap text-xs text-gray-700 text-right">
                                {formatarMoedaFaturamento(Number(mes.devolucoes_deducoes) || 0)}
                              </td>
                              <td className="px-3 py-2.5 whitespace-nowrap text-xs text-gray-700 text-right">
                                {formatarMoedaFaturamento(Number(mes.vendas_liquidadas) || 0)}
                              </td>
                              <td className="px-3 py-2.5 whitespace-nowrap text-xs text-gray-700 text-right">
                                {formatarMoedaFaturamento(Number(mes.servicos) || 0)}
                              </td>
                              <td className="px-3 py-2.5 whitespace-nowrap text-xs text-gray-700 text-right">
                                {formatarMoedaFaturamento(Number(mes.outras_receitas) || 0)}
                              </td>
                              <td className="px-3 py-2.5 whitespace-nowrap text-xs text-gray-700 text-right">
                                {formatarMoedaFaturamento(Number(mes.operacoes_imobiliarias) || 0)}
                              </td>
                              <td className={`px-4 py-2.5 whitespace-nowrap text-sm text-right font-semibold text-gray-900`}>
                                {formatarMoedaFaturamento(Number(mes.faturamento_total) || 0)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Modal Consulta Personalizada */}
      {showModalConsultaPersonalizada && !loadingConsultaPersonalizada && (
        <div className="fixed inset-0 p-4 bg-black bg-opacity-50 flex items-center justify-center z-50" onClick={() => setShowModalConsultaPersonalizada(false)}>
          <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full mx-4 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
              <h3 className="text-xl font-bold text-gray-900 flex items-center gap-2">
                <MagnifyingGlassIcon className="h-5 w-5 text-purple-600" />
                Consulta Personalizada
              </h3>
              <button
                onClick={() => setShowModalConsultaPersonalizada(false)}
                className="text-gray-400 hover:text-gray-600 transition-colors"
              >
                <XMarkIcon className="h-6 w-6" />
              </button>
            </div>

            <div className="p-6 space-y-6">
              {/* Busca por CNPJ ou Razão Social */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Busca por CNPJ ou Razão Social
                </label>
                <input
                  type="text"
                  placeholder="Digite o CNPJ ou Razão Social..."
                  value={consultaPersonalizada.busca}
                  onChange={(e) => {
                    const value = e.target.value;
                    // Aplicar máscara de CNPJ se o valor contém apenas números
                    const apenasNumeros = value.replace(/\D/g, '');
                    // Se tiver mais de 2 dígitos e parecer ser um CNPJ (não contém letras), aplicar máscara
                    if (apenasNumeros.length > 0 && apenasNumeros.length <= 14 && /^\d+$/.test(value.replace(/[.\-\/]/g, ''))) {
                      const formatted = formatCNPJ(value);
                      setConsultaPersonalizada(prev => ({ ...prev, busca: formatted }));
                    } else {
                      // Caso contrário, permitir texto livre (Razão Social)
                      setConsultaPersonalizada(prev => ({ ...prev, busca: value }));
                    }
                  }}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-purple-500"
                />
              </div>

              {/* Tipo de Consulta */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-3">
                  Tipo de Consulta
                </label>
                <div className="flex gap-4">
                  <label className="flex items-center">
                    <input
                      type="radio"
                      name="tipoConsulta"
                      value="anual"
                      checked={tipoConsulta === 'anual'}
                      onChange={() => {
                        setTipoConsulta('anual');
                        // Limpar datas ao mudar de tipo
                        setConsultaPersonalizada(prev => ({
                          ...prev,
                          dataInicial: '',
                          dataFinal: '',
                          anoSelecionado: '',
                        }));
                      }}
                      className="mr-2 text-purple-600 focus:ring-purple-500"
                    />
                    <span className="text-sm text-gray-700">Consulta Anual</span>
                  </label>
                  <label className="flex items-center">
                    <input
                      type="radio"
                      name="tipoConsulta"
                      value="mensal"
                      checked={tipoConsulta === 'mensal'}
                      onChange={() => {
                        setTipoConsulta('mensal');
                        // Limpar datas ao mudar de tipo
                        setConsultaPersonalizada(prev => ({
                          ...prev,
                          dataInicial: '',
                          dataFinal: '',
                          mesSelecionado: '',
                          anoMesSelecionado: '',
                        }));
                      }}
                      className="mr-2 text-purple-600 focus:ring-purple-500"
                    />
                    <span className="text-sm text-gray-700">Consulta Mensal</span>
                  </label>
                  <label className="flex items-center">
                    <input
                      type="radio"
                      name="tipoConsulta"
                      value="personalizado"
                      checked={tipoConsulta === 'personalizado'}
                      onChange={() => {
                        setTipoConsulta('personalizado');
                        // Limpar datas ao mudar de tipo
                        setConsultaPersonalizada(prev => ({
                          ...prev,
                          dataInicial: '',
                          dataFinal: '',
                        }));
                      }}
                      className="mr-2 text-purple-600 focus:ring-purple-500"
                    />
                    <span className="text-sm text-gray-700">Personalizado</span>
                  </label>
                </div>
              </div>

              {/* Consulta Anual */}
              {tipoConsulta === 'anual' && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Selecionar Ano
                  </label>
                  <select
                    value={consultaPersonalizada.anoSelecionado}
                    onChange={(e) => {
                      const ano = e.target.value;
                      if (ano) {
                        setConsultaPersonalizada(prev => ({
                          ...prev,
                          anoSelecionado: ano,
                          dataInicial: `${ano}-01-01`,
                          dataFinal: `${ano}-12-31`
                        }));
                      } else {
                        setConsultaPersonalizada(prev => ({
                          ...prev,
                          anoSelecionado: '',
                          dataInicial: '',
                          dataFinal: ''
                        }));
                      }
                    }}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-purple-500"
                  >
                    <option value="">Selecione um ano...</option>
                    {Array.from({ length: 10 }, (_, i) => {
                      const ano = new Date().getFullYear() - i;
                      return (
                        <option key={ano} value={ano}>
                          {ano}
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}

              {/* Consulta Mensal */}
              {tipoConsulta === 'mensal' && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Selecionar Mês/Ano
                  </label>
                  <MonthYearPicker
                    value={consultaPersonalizada.anoMesSelecionado}
                    onChange={(anoMes) => {
                      if (anoMes) {
                        const [ano, mes] = anoMes.split('-');
                        const mesNum = parseInt(mes); // mesNum será 1-12 (janeiro=1, dezembro=12)
                        const anoNum = parseInt(ano);
                        
                        // Calcular o último dia do mês selecionado
                        // JavaScript Date usa meses 0-11 (janeiro=0, dezembro=11)
                        // new Date(ano, mes, 0) retorna o último dia do mês anterior
                        // Para obter o último dia do mês atual, usamos o próximo mês
                        // Exemplo: janeiro (mesNum=1) -> new Date(2026, 2, 0) = 31 (último dia de janeiro)
                        // Como mesNum é 1-12, usamos mesNum + 1 para obter o próximo mês no formato JS
                        // mesNum=1 (janeiro) -> mesNum+1=2 -> new Date(2026, 2, 0) = 31 de janeiro ✅
                        const ultimoDia = new Date(anoNum, mesNum + 1, 0).getDate();
                        
                        // Sempre começar no dia 01 do mês selecionado (garantir formato correto)
                        const dataInicial = `${String(anoNum).padStart(4, '0')}-${String(mesNum).padStart(2, '0')}-01`;
                        // Último dia do mês selecionado (28, 29, 30 ou 31 dependendo do mês)
                        const dataFinal = `${String(anoNum).padStart(4, '0')}-${String(mesNum).padStart(2, '0')}-${String(ultimoDia).padStart(2, '0')}`;
                        
                        console.log('[Consulta Mensal] Datas calculadas:', {
                          anoMes,
                          anoNum,
                          mesNum,
                          mes,
                          ultimoDia,
                          dataInicial,
                          dataFinal
                        });
                        
                        setConsultaPersonalizada(prev => ({
                          ...prev,
                          anoMesSelecionado: anoMes,
                          mesSelecionado: mes,
                          dataInicial,
                          dataFinal
                        }));
                      } else {
                        setConsultaPersonalizada(prev => ({
                          ...prev,
                          anoMesSelecionado: '',
                          mesSelecionado: '',
                          dataInicial: '',
                          dataFinal: ''
                        }));
                      }
                    }}
                  />
                  {consultaPersonalizada.anoMesSelecionado && (
                    <p className="mt-2 text-sm text-gray-600">
                      Período: {formatPeriodoComOffset(
                        consultaPersonalizada.dataInicial,
                        consultaPersonalizada.dataFinal
                      )}
                    </p>
                  )}
                </div>
              )}

              {/* Consulta Personalizada */}
              {tipoConsulta === 'personalizado' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Data Inicial
                    </label>
                    <input
                      type="date"
                      value={consultaPersonalizada.dataInicial}
                      onChange={(e) => setConsultaPersonalizada(prev => ({ ...prev, dataInicial: e.target.value }))}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-purple-500"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Data Final
                    </label>
                    <input
                      type="date"
                      value={consultaPersonalizada.dataFinal}
                      onChange={(e) => setConsultaPersonalizada(prev => ({ ...prev, dataFinal: e.target.value }))}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-purple-500"
                    />
                  </div>
                </div>
              )}

              {/* Tipo de Faturamento */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Tipo de Faturamento
                </label>
                <select
                  value={consultaPersonalizada.tipoFaturamento}
                  onChange={(e) => setConsultaPersonalizada(prev => ({ ...prev, tipoFaturamento: e.target.value as 'detalhado' | 'consolidado' }))}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-purple-500"
                >
                  <option value="detalhado">Faturamento Detalhado</option>
                  <option value="consolidado">Faturamento Consolidado</option>
                </select>
              </div>

              {/* Checkbox Somar Matriz e Filial */}
              <div className="flex items-center">
                <input
                  type="checkbox"
                  id="somarMatrizFilial"
                  checked={consultaPersonalizada.somarMatrizFilial}
                  onChange={(e) => setConsultaPersonalizada(prev => ({ ...prev, somarMatrizFilial: e.target.checked }))}
                  className="h-4 w-4 text-purple-600 focus:ring-purple-500 border-gray-300 rounded"
                />
                <label htmlFor="somarMatrizFilial" className="ml-2 block text-sm text-gray-700">
                  Somar matriz e filial
                </label>
              </div>
            </div>

            <p className="px-6 text-xs text-gray-500">
              Consultas com período longo (ex.: ano inteiro) podem demorar até 3 minutos. Períodos menores costumam responder mais rápido.
            </p>

            <div className="px-6 py-4 border-t border-gray-200 flex items-center justify-end gap-3">
              <button
                onClick={() => {
                  setShowModalConsultaPersonalizada(false);
                  setTipoConsulta('anual');
                  setConsultaPersonalizada({
                    busca: '',
                    dataInicial: '',
                    dataFinal: '',
                    tipoFaturamento: 'detalhado',
                    somarMatrizFilial: false,
                    anoSelecionado: '',
                    mesSelecionado: '',
                    anoMesSelecionado: '',
                  });
                }}
                className="px-4 py-2 text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200 transition-colors"
              >
                Cancelar
              </button>
              <button
                onClick={handleConsultarPersonalizada}
                disabled={loadingConsultaPersonalizada}
                className="px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loadingConsultaPersonalizada ? 'Consultando...' : 'Consultar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal removido - resultado agora é exibido diretamente na página dentro da aba Faturamento SCI */}

      {/* Aba de Participação */}
      {activeTab === 'participacao' && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-200 bg-gradient-to-r from-amber-50 to-orange-50">
            <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2">
              <UserGroupIcon className="h-5 w-5 text-amber-600" />
              Participação Societária
            </h2>
            <div className="flex items-center justify-between mt-1">
              <p className="text-xs text-gray-600">
                Busque por CNPJ ou Razão Social para visualizar os sócios
              </p>
              {!loadingParticipacao && totalRegistrosFiltrados > 0 && (
                <span className="text-xs font-semibold text-amber-700 bg-amber-100 px-2 py-1 rounded">
                  {totalRegistrosFiltrados} registro{totalRegistrosFiltrados !== 1 ? 's' : ''}
                </span>
              )}
            </div>
          </div>

          <div className="p-6">
            {/* Lista de Empresas */}
            {loadingParticipacao ? (
              <div className="flex items-center justify-center py-12">
                <svg className="animate-spin h-8 w-8 text-amber-600" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                </svg>
                <span className="ml-3 text-gray-600">Carregando empresas...</span>
              </div>
            ) : clientesParticipacao
              // 1. Aplicar busca por texto (CNPJ ou Razão Social) - busca em tempo real
              .map(c => {
                // Debug: verificar se capital_social está presente
                if (c.cnpj_limpo === '31332375000182' || c.cnpj_limpo === '41697567000146' || c.cnpj_limpo === '03597050000196') {
                  console.log('[DEBUG] Cliente:', c.razao_social, 'CNPJ:', c.cnpj_limpo, 'Capital Social:', c.capital_social, 'Tipo:', typeof c.capital_social);
                }
                return c;
              })
              .filter(c => {
                if (!searchParticipacao || !searchParticipacao.trim()) return true;
                
                const search = searchParticipacao.toLowerCase().trim();
                if (!search) return true;
                
                // Normalizar texto removendo acentos para busca mais flexível
                const normalize = (str: string) => str
                  .normalize('NFD')
                  .replace(/[\u0300-\u036f]/g, '')
                  .toLowerCase();
                
                // Buscar por CNPJ (com ou sem formatação)
                const cnpjLimpo = search.replace(/\D/g, '');
                const cnpjMatch = cnpjLimpo.length > 0 && (
                  c.cnpj?.includes(search) ||
                  c.cnpj_limpo?.includes(cnpjLimpo) ||
                  c.cnpj?.replace(/\D/g, '').includes(cnpjLimpo)
                );
                
                // Buscar por Razão Social ou Nome (tenta ambos os campos)
                const razaoSocial = c.razao_social || c.nome || '';
                const razaoSocialNormalizada = normalize(razaoSocial);
                const searchNormalizada = normalize(search);
                
                // Busca simples (contém o texto)
                const nomeMatch = razaoSocialNormalizada.includes(searchNormalizada);
                
                // Busca por palavras individuais (todas as palavras devem estar presentes)
                const palavrasBusca = searchNormalizada.split(/\s+/).filter(p => p.length > 0);
                const palavrasMatch = palavrasBusca.length > 0 && palavrasBusca.every(palavra => 
                  razaoSocialNormalizada.includes(palavra)
                );
                
                // Busca por início da palavra (mais flexível)
                const inicioPalavraMatch = palavrasBusca.some(palavra => 
                  razaoSocialNormalizada.split(/\s+/).some(palavraRazao => 
                    palavraRazao.startsWith(palavra)
                  )
                );
                
                return cnpjMatch || nomeMatch || palavrasMatch || inicioPalavraMatch;
              })
              // 2. Aplicar filtro de sócio (se selecionado)
              .filter(c => {
                if (!socioFiltro || !socioFiltro.trim()) return true;
                
                // Verificar se algum sócio do cliente corresponde ao filtro
                const socios = c.socios || [];
                return socios.some((socio: any) => {
                  const nomeSocio = (socio.nome || socio.Nome || socio.name || '').toLowerCase().trim();
                  const filtroLower = socioFiltro.toLowerCase().trim();
                  return nomeSocio === filtroLower || nomeSocio.includes(filtroLower);
                });
              })
              // 2. Aplicar filtros especiais
              .filter(c => {
                if (ordenacaoParticipacao === 'faltantes') {
                  // Sócio sem valor (zero é válido) ou percentuais que não somam 100%
                  return temParticipacaoIncompleta(c);
                } else if (ordenacaoParticipacao === 'sem-registro') {
                  // Sem sócios cadastrados
                  return !c.socios || c.socios.length === 0;
                } else if (ordenacaoParticipacao === 'capital-zerado') {
                  // Capital Social zerado ou nulo (menos quem a natureza jurídica permite zerado)
                  if (capitalZeradoEnquadrado(c)) return false;
                  const capital = c.capital_social;
                  if (capital === null || capital === undefined || capital === '') {
                    return true;
                  }
                  // Tentar converter para número
                  const capitalNum = typeof capital === 'number'
                    ? capital
                    : parseFloat(String(capital).replace(/[^\d,.-]/g, '').replace(',', '.'));
                  return isNaN(capitalNum) || capitalNum === 0;
                } else if (ordenacaoParticipacao === 'divergente') {
                  // Exceção: CONSORCIO CONSERVA-VITORIA (CNPJ: 48.401.933/0001-17) - é esperado que seja zerado
                  const cnpjLimpo = c.cnpj_limpo || (c.cnpj ? c.cnpj.replace(/\D/g, '') : '');
                  if (cnpjLimpo === '48401933000117') {
                    return false; // Não é divergente, é esperado que seja zerado
                  }
                  if (capitalZeradoEnquadrado(c)) return false; // natureza jurídica permite capital zerado
                  
                  // Empresas com divergências na verificação de 2 fatores
                  // (percentuais não somam 100% OU valores não batem com Capital Social)
                  const sociosComQualificacao = c.socios?.filter(s => s.qual && s.qual.trim() !== '') || [];
                  
                  if (sociosComQualificacao.length === 0) {
                    return false; // Sem sócios, não é divergente
                  }
                  
                  // Calcular soma de percentuais
                  const somaPercentuais = sociosComQualificacao.reduce((acc, s) => {
                    const percentual = s.participacao_percentual !== null && s.participacao_percentual !== undefined
                      ? parseFloat(String(s.participacao_percentual))
                      : 0;
                    return acc + (isNaN(percentual) ? 0 : percentual);
                  }, 0);
                  
                  // Calcular soma de valores
                  const somaValores = sociosComQualificacao.reduce((acc, s) => {
                    const valor = s.participacao_valor !== null && s.participacao_valor !== undefined
                      ? parseFloat(String(s.participacao_valor))
                      : 0;
                    return acc + (isNaN(valor) ? 0 : valor);
                  }, 0);
                  
                  // Calcular Capital Social
                  const capitalSocial = c.capital_social 
                    ? (typeof c.capital_social === 'number' 
                        ? c.capital_social 
                        : parseFloat(String(c.capital_social).replace(/[^\d,.-]/g, '').replace(',', '.')))
                    : 0;
                  const capitalSocialNum = isNaN(capitalSocial) ? 0 : capitalSocial;
                  
                  // Verificar divergências (com tolerância de 0.01% e R$ 0.10 para arredondamentos)
                  const percentuaisOk = Math.abs(somaPercentuais - 100) < 0.01;
                  const valoresOk = capitalSocialNum > 0 && Math.abs(somaValores - capitalSocialNum) < 0.10;
                  
                  // Retornar true se houver divergência (percentuais OU valores não batem)
                  return !percentuaisOk || !valoresOk;
                } else if (ordenacaoParticipacao === 'saida-a-confirmar') {
                  // Sócio que não consta mais no cartão CNPJ esperando alguém confirmar a saída
                  return temSaidaDeSocioAConfirmar(c);
                } else if (ordenacaoParticipacao === 'socios-sem-doc') {
                  // Empresas com ao menos um sócio SEM CPF/CNPJ preenchido
                  // (para gerar a Situação Fiscal e atualizar o documento do sócio)
                  const socios = c.socios || [];
                  if (socios.length === 0) return false;
                  return socios.some(s => {
                    const doc = (s.cpf || '').replace(/\D/g, '');
                    return doc.length !== 11 && doc.length !== 14; // nem CPF nem CNPJ
                  });
                }
                return true; // Outros casos: sem filtro especial
              })
              // 3. Aplicar ordenação
              .sort((a, b) => {
                const nomeA = (a.razao_social || a.nome || '').toLowerCase();
                const nomeB = (b.razao_social || b.nome || '').toLowerCase();
                const codigoSciA = String(a.codigo_sci || '').trim();
                const codigoSciB = String(b.codigo_sci || '').trim();
                
                if (ordenacaoParticipacao === 'a-z') {
                  return nomeA.localeCompare(nomeB);
                } else if (ordenacaoParticipacao === 'codigo-sci') {
                  const numA = parseInt(codigoSciA, 10) || 0;
                  const numB = parseInt(codigoSciB, 10) || 0;
                  return numA - numB;
                }
                return 0; // Filtros especiais mantêm ordem original
              })
              .map((cliente) => {
                // Exibir TODOS os sócios do QSA (sem filtrar por qualificação)
                // A Situação Fiscal apenas atualiza CPF/CNPJ e porcentagens dos sócios existentes
                // Quem não consta mais no cartão CNPJ continua listado (por último, sinalizado)
                // até alguém confirmar a saída, mas não entra na contagem nem na verificação.
                const ehAusente = (s: any) => s.ausente_no_cartao === true || s.ausente_no_cartao === 1;
                const sociosAtivos = (cliente.socios || []).filter(s => !ehAusente(s));
                const sociosAusentes = (cliente.socios || []).filter(s => ehAusente(s));
                const todosSocios = sociosAtivos;
                const sociosExibidos = [...sociosAtivos, ...sociosAusentes];

                // Verificação de 2 fatores: porcentagens e valores (apenas para sócios com qualificação)
                const sociosComQualificacao = todosSocios.filter(s => s.qual && s.qual.trim() !== '');
                const somaPercentuais = sociosComQualificacao.reduce((acc, s) => {
                  const percentual = s.participacao_percentual !== null && s.participacao_percentual !== undefined
                    ? parseFloat(String(s.participacao_percentual))
                    : 0;
                  return acc + (isNaN(percentual) ? 0 : percentual);
                }, 0);
                
                const somaValores = sociosComQualificacao.reduce((acc, s) => {
                  const valor = s.participacao_valor !== null && s.participacao_valor !== undefined
                    ? parseFloat(String(s.participacao_valor))
                    : 0;
                  return acc + (isNaN(valor) ? 0 : valor);
                }, 0);
                
                const capitalSocial = cliente.capital_social 
                  ? (typeof cliente.capital_social === 'number' 
                      ? cliente.capital_social 
                      : parseFloat(String(cliente.capital_social).replace(/[^\d,.-]/g, '').replace(',', '.')))
                  : 0;
                const capitalSocialNum = isNaN(capitalSocial) ? 0 : capitalSocial;
                
                // Verificar se bate 100% (com tolerância de 0.01% para arredondamentos)
                const percentuaisOk = Math.abs(somaPercentuais - 100) < 0.01;
                
                // Verificar se os valores batem com o Capital Social (com tolerância de R$ 0.10 para arredondamentos)
                // Aumentamos a tolerância para R$ 0,10 devido a arredondamentos em múltiplos cálculos
                const valoresOk = capitalSocialNum > 0 && Math.abs(somaValores - capitalSocialNum) < 0.10;
                // Natureza jurídica que permite capital zerado: capital 0 e sócio sem valor não são erro.
                const enquadradoSemCapital = capitalZeradoEnquadrado(cliente);
                
                return (
              <div 
                id={`cliente-${cliente.id}`}
                key={cliente.id} 
                className="border border-gray-200 rounded-lg overflow-hidden shadow-md mb-4 transition-all duration-300 scroll-mt-20"
              >
                {/* Header da Empresa */}
                <div className="px-4 py-3 bg-gradient-to-r from-amber-50 to-orange-50 border-b border-amber-100">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3 flex-1">
                      <div className="w-10 h-10 bg-amber-600 rounded-full flex items-center justify-center flex-shrink-0">
                        <BuildingOfficeIcon className="h-5 w-5 text-white" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <h3 
                          className="font-bold text-base text-gray-900 truncate cursor-pointer hover:text-amber-700 transition-colors"
                          onClick={() => {
                            const cnpjParaBusca = cliente.cnpj_limpo || cliente.cnpj?.replace(/\D/g, '') || '';
                            if (cnpjParaBusca.length === 14) {
                              // Formatar CNPJ para o campo de busca
                              const cnpjFormatado = cnpjParaBusca
                                .replace(/(\d{2})(\d)/, '$1.$2')
                                .replace(/(\d{3})(\d)/, '$1.$2')
                                .replace(/(\d{3})(\d)/, '$1/$2')
                                .replace(/(\d{4})(\d)/, '$1-$2');
                              
                              // Mudar para aba clientes (Cadastro) primeiro
                              handleTabChange('clientes');
                              
                              // Preencher o campo de busca imediatamente
                              setSearch(cnpjFormatado);
                              
                              // Navegar para aba Cadastro (clientes) com CNPJ na query string
                              const params = new URLSearchParams();
                              params.set('cnpj', cnpjParaBusca);
                              // Remover 'tab' da URL para ir para a aba padrão (Cadastro)
                              navigate({ search: params.toString() }, { replace: true });
                            }
                          }}
                          title="Clique para ver detalhes na aba Cadastro"
                        >
                          {displayUppercase(cliente.razao_social || cliente.nome, 'Sem nome')}
                        </h3>
                        <div className="flex items-center gap-3 mt-1">
                          <div className="flex items-center gap-1.5">
                            <p className="text-sm text-gray-600">
                              CNPJ: {formatCNPJ(cliente.cnpj_limpo || cliente.cnpj?.replace(/\D/g, '') || '') || 'Não informado'}
                            </p>
                            {cliente.cnpj_limpo || cliente.cnpj?.replace(/\D/g, '') ? (
                              <button
                                onClick={() => {
                                  const cnpjLimpo = cliente.cnpj_limpo || cliente.cnpj?.replace(/\D/g, '') || '';
                                  const cnpjFormatado = formatCNPJ(cnpjLimpo);
                                  copyToClipboard(cnpjFormatado, cnpjLimpo);
                                }}
                                className="p-1 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded transition-colors"
                                title="Copiar CNPJ"
                              >
                                {copiedCnpj === (cliente.cnpj_limpo || cliente.cnpj?.replace(/\D/g, '')) ? (
                                  <CheckIcon className="w-3.5 h-3.5 text-green-600" />
                                ) : (
                                  <ClipboardDocumentIcon className="w-3.5 h-3.5" />
                                )}
                              </button>
                            ) : null}
                          </div>
                          {(cliente.capital_social !== null && cliente.capital_social !== undefined) && (
                            <>
                              <span className="text-gray-400">•</span>
                              <p className="text-sm text-gray-600">
                                Capital Social: <span className="font-semibold text-gray-900">
                                  {(() => {
                                    const capital = typeof cliente.capital_social === 'number'
                                      ? cliente.capital_social
                                      : parseFloat(String(cliente.capital_social).replace(/[^\d,.-]/g, '').replace(',', '.'));
                                    return !isNaN(capital) 
                                      ? capital.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
                                      : 'R$ 0,00';
                                  })()}
                                </span>
                              </p>
                            </>
                          )}
                          {(() => {
                            // A data que vale é a mais recente: ReceitaWS ou Situação Fiscal (sócios e participação).
                            const receita = cliente.receita_ws_ultima_atualizacao ? new Date(cliente.receita_ws_ultima_atualizacao) : null;
                            const sitfIso = cliente.id ? consultaSitfPorCliente[cliente.id] : null;
                            const sitf = sitfIso ? new Date(sitfIso) : null;
                            const data = receita && sitf ? (sitf > receita ? sitf : receita) : receita || sitf;
                            if (!data || isNaN(data.getTime())) return null;
                            const fonte = data === sitf ? 'Situação Fiscal (SERPRO)' : 'ReceitaWS';
                            const titulo = [
                              `Última atualização: ${data.toLocaleString('pt-BR')} (${fonte})`,
                              receita ? `ReceitaWS: ${receita.toLocaleString('pt-BR')}` : null,
                              sitf ? `Situação Fiscal: ${sitf.toLocaleString('pt-BR')}` : null,
                            ].filter(Boolean).join(' | ');
                            return (
                              <>
                                <span className="text-gray-400">•</span>
                                <p className="text-xs text-gray-400" title={titulo}>
                                  Atualizado em {data.toLocaleDateString('pt-BR')}
                                </p>
                              </>
                            );
                          })()}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => compartilharCliente(cliente.id!)}
                        className="p-2 text-gray-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition-all duration-300 flex items-center justify-center group"
                        title="Compartilhar link deste cliente"
                      >
                        {copiedLink === cliente.id ? (
                          <CheckIcon className="w-5 h-5 text-green-600" />
                        ) : (
                          <ShareIcon className="w-5 h-5 group-hover:scale-110 transition-transform duration-300" />
                        )}
                      </button>
                      {todosSocios.length > 0 && (
                        <span className="px-3 py-1 bg-amber-600 text-white text-sm font-semibold rounded-full">
                          {todosSocios.length} sócio{todosSocios.length !== 1 ? 's' : ''}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Conteúdo */}
                <div className="border-t border-gray-200 bg-gray-50">
                  {/* Verificação de 2 Fatores - Versão Simplificada */}
                  {enquadradoSemCapital && (
                    <div className="px-4 py-2.5 border-b bg-blue-50 border-blue-200">
                      <div className="flex items-center gap-2">
                        <div className="w-5 h-5 rounded-full bg-blue-500 flex items-center justify-center flex-shrink-0">
                          <CheckIcon className="h-3.5 w-3.5 text-white" />
                        </div>
                        <span className="text-sm font-medium text-blue-800">
                          Capital Social zerado permitido pela natureza jurídica
                          {(cliente as any).natureza_juridica ? ` (${(cliente as any).natureza_juridica})` : ''}: não é erro
                        </span>
                      </div>
                    </div>
                  )}
                  {!enquadradoSemCapital && sociosComQualificacao.length > 0 && todosSocios.length > 0 && (
                    <div className={`px-4 py-2.5 border-b transition-colors ${
                      percentuaisOk && valoresOk 
                        ? 'bg-green-50 border-green-200' 
                        : 'bg-red-50 border-red-200'
                    }`}>
                      <div className="flex items-center gap-2">
                        {percentuaisOk && valoresOk ? (
                          <>
                            <div className="w-5 h-5 rounded-full bg-green-500 flex items-center justify-center flex-shrink-0">
                              <CheckIcon className="h-3.5 w-3.5 text-white" />
                            </div>
                            <span className="text-sm font-medium text-green-700">Dados verificados</span>
                          </>
                        ) : (
                          <>
                            <div className="w-5 h-5 rounded-full bg-red-500 flex items-center justify-center flex-shrink-0">
                              <XMarkIcon className="h-3.5 w-3.5 text-white" />
                            </div>
                            <div className="flex items-center gap-2 flex-wrap">
                              {!percentuaisOk && (
                                <span className="text-sm font-medium text-red-700">
                                  Percentual: {somaPercentuais.toFixed(2)}% (esperado: 100%)
                                </span>
                              )}
                              {!percentuaisOk && !valoresOk && capitalSocialNum > 0 && (
                                <span className="text-red-400">•</span>
                              )}
                              {!valoresOk && capitalSocialNum > 0 && (
                                <span className="text-sm font-medium text-red-700">
                                  Soma de valores ≠ Capital Social
                                </span>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Lista de Sócios - Tabela Compacta */}
                  <div className="px-4 py-3">
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-1.5">
                        <UserGroupIcon className="h-4 w-4 text-amber-600" />
                        <h4 className="text-sm font-semibold text-gray-900">
                          Sócios ({todosSocios.length})
                        </h4>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={handleUploadClick}
                          disabled={uploadingPdf}
                          className="p-2 text-white bg-green-600 hover:bg-green-700 disabled:bg-green-300 disabled:cursor-not-allowed rounded-lg transition-all duration-300 flex items-center justify-center shadow-sm hover:shadow-md"
                          title="Fazer upload de PDF da Situação Fiscal"
                        >
                          {uploadingPdf ? (
                            <svg className="animate-spin h-4 w-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                            </svg>
                          ) : (
                            <PlusIcon className="h-4 w-4" />
                          )}
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setClienteEditandoParticipacao(cliente);
                            setShowModalEdicaoParticipacao(true);
                          }}
                          className="p-2.5 text-slate-500 bg-slate-100 hover:bg-blue-500 hover:text-white rounded-xl transition-all duration-200 shadow-sm hover:shadow-md hover:scale-105 flex items-center justify-center focus:outline-none focus:ring-2 focus:ring-blue-400 focus:ring-offset-1"
                          title="Editar Capital Social e Participações dos Sócios"
                        >
                          <PencilIcon className="h-4 w-4" strokeWidth={2} />
                        </button>
                        <button
                          onClick={async (e) => {
                            console.log('[Clientes] Botão "Atualizar Sócios" clicado', { clienteId: cliente.id, cnpj: cliente.cnpj });
                            e.stopPropagation();
                            
                            if (!cliente.id) {
                              console.error('[Clientes] ID do cliente não disponível', cliente);
                              toast.error('ID do cliente não disponível');
                              return;
                            }
                            
                            const clienteIdLocal = cliente.id; // Guardar o ID localmente para evitar problemas com estado assíncrono
                            console.log('[Clientes] Iniciando atualização de sócios para cliente:', clienteIdLocal);
                            setAtualizandoSocios(clienteIdLocal);
                            atualizandoSociosIdRef.current = clienteIdLocal; // Usar ref para verificação imediata
                            
                            try {
                              const cnpjLimpo = cliente.cnpj_limpo || cliente.cnpj?.replace(/\D/g, '') || '';
                              console.log('[Clientes] CNPJ limpo:', cnpjLimpo);
                              
                              if (!cnpjLimpo || cnpjLimpo.length !== 14) {
                                console.error('[Clientes] CNPJ inválido:', cnpjLimpo);
                                toast.error('CNPJ inválido para consulta');
                                setAtualizandoSocios(null);
                                atualizandoSociosIdRef.current = null;
                                return;
                              }
                              
                              // Usar a estrutura já pronta de Situação Fiscal (3 passos: token, protocolo, base64)
                              // Chamar o endpoint que já faz todo o processo
                              console.log('[Clientes] Iniciando consulta de Situação Fiscal para CNPJ:', cnpjLimpo);
                              toast.info('Iniciando consulta de Situação Fiscal...');
                              
                              const inicioConsulta = new Date();
                              let consultaConcluida = false;
                              let tentativas = 0;
                              let errosConsecutivos = 0; // Contador de erros consecutivos (não 202/429)
                              const maxTentativas = 120; // ~4 minutos (120 * 2s) - tempo suficiente para os 3 passos
                              const maxErrosConsecutivos = 3; // Máximo de erros consecutivos antes de desistir
                              
                              console.log('[Clientes] Entrando no loop de consulta, maxTentativas:', maxTentativas);
                              
                              // Aguardar até que o endpoint retorne 200 (concluído) ou timeout
                              while (tentativas < maxTentativas && !consultaConcluida) {
                                console.log(`[Clientes] Loop iteração ${tentativas + 1}, consultaConcluida:`, consultaConcluida, 'errosConsecutivos:', errosConsecutivos);
                                
                                // Verificar se o usuário ainda está na mesma empresa (usando ref para verificação imediata)
                                if (atualizandoSociosIdRef.current !== clienteIdLocal) {
                                  console.log('[Clientes] Usuário mudou de empresa ou cancelou. atualizandoSociosIdRef.current:', atualizandoSociosIdRef.current, 'clienteIdLocal:', clienteIdLocal);
                                  return; // Usuário cancelou ou mudou de empresa
                                }
                                
                                try {
                                  // Chamar o endpoint que já faz todo o processo (token → protocolo → base64)
                                  console.log(`[Clientes] Tentativa ${tentativas + 1}/${maxTentativas} - Chamando /situacao-fiscal/${cnpjLimpo}/download`);
                                  const response = await api.post(`/situacao-fiscal/${cnpjLimpo}/download`);
                                  console.log('[Clientes] Resposta recebida:', { status: response.status, data: response.data });
                                  
                                  // Resetar contador de erros se a requisição foi bem-sucedida
                                  errosConsecutivos = 0;
                                  
                                  // Se retornou 200, a consulta está concluída (PDF base64 já foi extraído e salvo)
                                  if (response.status === 200 && response.data?.success && response.data?.step === 'concluido') {
                                    console.log('[Clientes] Consulta concluída!');
                                    consultaConcluida = true;
                                    toast.success('Consulta de Situação Fiscal concluída!', 2000);
                                    break;
                                  }
                                  
                                  // Se retornou 202, ainda está processando (aguardar e tentar novamente)
                                  if (response.status === 202) {
                                    const retryAfter = response.data?.retryAfter || 5;
                                    const step = response.data?.step || 'processando';
                                    const stepMsg = step === 'protocolo' 
                                      ? 'Solicitando protocolo...' 
                                      : step === 'emitir'
                                      ? 'Buscando PDF...'
                                      : 'Processando...';
                                    
                                    // Aguardar o tempo indicado pelo backend
                                    await new Promise(resolve => setTimeout(resolve, retryAfter * 1000));
                                    
                                    // Feedback a cada 10 tentativas
                                    if (tentativas % 10 === 0) {
                                      toast.info(`${stepMsg} (${tentativas * 2}s)`);
                                    }
                                  } else {
                                    // Outro status - aguardar 2s antes de tentar novamente
                                    console.warn('[Clientes] Status inesperado:', response.status);
                                    await new Promise(resolve => setTimeout(resolve, 2000));
                                  }
                                } catch (error: any) {
                                  const statusCode = error?.response?.status;
                                  const errorMessage = error?.response?.data?.error || error?.message || 'Erro desconhecido';
                                  
                                  console.error(`[Clientes] Erro ao consultar situação fiscal (status ${statusCode}):`, errorMessage);
                                  
                                  // Erros fatais que não devem ser retentados (403, 400, 401, 404, 500, etc)
                                  const errosFatais = [400, 401, 403, 404, 500, 502, 503];
                                  if (statusCode && errosFatais.includes(statusCode)) {
                                    console.error(`[Clientes] Erro fatal (${statusCode}):`, errorMessage, '- Parando tentativas');
                                    toast.error(`Erro ao consultar Situação Fiscal: ${errorMessage} (${statusCode})`);
                                    break; // Parar o loop imediatamente
                                  }
                                  
                                  // Se for 202 ou 429, continuar tentando (ainda processando) e resetar contador de erros
                                  if (statusCode === 202 || statusCode === 429) {
                                    errosConsecutivos = 0; // Resetar contador de erros
                                    const retryAfter = error.response.data?.retryAfter || 5;
                                    await new Promise(resolve => setTimeout(resolve, retryAfter * 1000));
                                  } else if (statusCode === 200) {
                                    // Às vezes o axios trata 200 como erro em certas condições
                                    errosConsecutivos = 0; // Resetar contador
                                    consultaConcluida = true;
                                    break;
                                  } else {
                                    // Outro erro - incrementar contador de erros consecutivos
                                    errosConsecutivos++;
                                    console.warn(`[Clientes] Erro consecutivo ${errosConsecutivos}/${maxErrosConsecutivos}`);
                                    
                                    // Se excedeu o limite de erros consecutivos, parar
                                    if (errosConsecutivos >= maxErrosConsecutivos) {
                                      console.error(`[Clientes] Muitos erros consecutivos (${errosConsecutivos}). Parando tentativas.`);
                                      toast.error(`Erro ao consultar Situação Fiscal após ${errosConsecutivos} tentativas. Tente novamente mais tarde.`);
                                      break;
                                    }
                                    
                                    // Aguardar 2s antes de tentar novamente
                                    await new Promise(resolve => setTimeout(resolve, 2000));
                                  }
                                }
                                
                                tentativas++;
                              }
                              
                              console.log('[Clientes] Loop terminou. consultaConcluida:', consultaConcluida, 'tentativas:', tentativas);
                              
                              // A consulta só grava a extração (sitf_extracted_data). Quem leva os sócios ao
                              // cadastro é o /participacao-sitf/aplicar, depois que a extração em segundo plano termina.
                              if (consultaConcluida) {
                                toast.info('Aplicando os sócios da Situação Fiscal...', 2000);

                                try {
                                  const { resultado, extracaoNova } = await participacaoSitfService.aplicarDepoisDaConsulta(
                                    clienteIdLocal,
                                    inicioConsulta,
                                  );
                                  const n = resultado.aplicados[0]?.sociosAtualizados ?? 0;
                                  const motivo = resultado.ignorados[0]?.motivo;
                                  if (!extracaoNova) toast.warning('A extração não ficou mais nova que a consulta: foi usada a última extração disponível.');
                                  if (motivo && motivo !== 'nada a mudar') toast.warning(`Sócios não atualizados: ${motivo}.`);
                                  console.log('[Clientes] Participação aplicada:', { n, motivo });

                                  // Buscar cliente atualizado (com valores recalculados)
                                  console.log('[Clientes] Buscando cliente atualizado...');
                                  const clienteAtualizado = await clientesService.obterCliente(cliente.id!);
                                  
                                  if (clienteAtualizado && typeof clienteAtualizado === 'object') {
                                    let clienteComSocios: Cliente;
                                    
                                    if ((clienteAtualizado as any).success && (clienteAtualizado as any).data) {
                                      clienteComSocios = (clienteAtualizado as any).data as Cliente;
                                    } else if ((clienteAtualizado as any).id) {
                                      clienteComSocios = clienteAtualizado as Cliente;
                                    } else {
                                      throw new Error('Formato de resposta inválido');
                                    }
                                    
                                    console.log('[Clientes] Cliente atualizado recebido. Total de sócios:', clienteComSocios.socios?.length || 0);
                                    
                                    // Atualizar apenas o cliente específico na lista (não recarregar toda a página)
                                    setClientesParticipacao(prevClientes => 
                                      prevClientes.map(c => c.id === cliente.id ? clienteComSocios : c)
                                    );
                                    
                                    toast.success(
                                      n > 0
                                        ? `${n} sócio(s) atualizado(s) pela Situação Fiscal.`
                                        : 'Os sócios já estavam em dia com a Situação Fiscal.',
                                    );
                                  } else {
                                    console.error('[Clientes] Formato de resposta inválido:', clienteAtualizado);
                                    toast.error('Erro ao obter dados atualizados do cliente');
                                  }
                                } catch (updateError: any) {
                                  console.error('[Clientes] Erro ao buscar cliente atualizado:', updateError);
                                  const errorMsg = updateError?.response?.data?.error || updateError?.message || 'Erro ao buscar dados atualizados';
                                  
                                  // Verificar se é erro de Capital Social Zerado
                                  const errorMsgLower = errorMsg.toLowerCase();
                                  if (errorMsgLower.includes('capital social zerado') || 
                                      errorMsgLower.includes('capital zerado') ||
                                      errorMsgLower.includes('capital social zero')) {
                                    toast.warning('Capital Social Zerado: Valores não podem ser recalculados, mas os sócios foram atualizados.');
                                  } else {
                                    toast.error(errorMsg);
                                  }
                                }
                              } else {
                                // Timeout - consulta ainda não concluída
                                console.log('[Clientes] Timeout - consulta não concluída após', tentativas, 'tentativas');
                                toast.warning('A consulta ainda está em processamento. Aguarde alguns minutos e tente novamente.');
                              }
                            } catch (error: any) {
                              console.error('[Clientes] Erro ao atualizar sócios:', error);
                              console.error('[Clientes] Stack do erro:', error?.stack);
                              console.error('[Clientes] Response do erro:', error?.response);
                              const errorMsg = error?.response?.data?.error || error?.message || 'Erro ao atualizar sócios';
                              
                              // Verificar se é erro de Capital Social Zerado
                              const errorMsgLower = errorMsg.toLowerCase();
                              if (errorMsgLower.includes('capital social zerado') || 
                                  errorMsgLower.includes('capital social zerado') ||
                                  errorMsgLower.includes('capital zerado') ||
                                  errorMsgLower.includes('capital social zero')) {
                                toast.error('Capital Social Zerado: Não é possível atualizar os sócios quando o capital social está zerado.');
                              } else {
                                toast.error(errorMsg);
                              }
                            } finally {
                              console.log('[Clientes] Finalizando atualização de sócios');
                              setAtualizandoSocios(null);
                              atualizandoSociosIdRef.current = null; // Limpar ref também
                            }
                          }}
                          disabled={atualizandoSocios === cliente.id}
                          className="p-2 text-indigo-600 hover:text-white hover:bg-indigo-600 disabled:bg-indigo-100 disabled:cursor-not-allowed rounded-lg transition-all duration-300 flex items-center justify-center border border-indigo-200 hover:border-indigo-600"
                          title="Atualizar sócios via Situação Fiscal"
                        >
                          <ArrowPathIcon className={`h-4 w-4 ${atualizandoSocios === cliente.id ? 'animate-spin' : ''}`} />
                        </button>
                      </div>
                    </div>

                    {sociosAusentes.length > 0 && (
                      <div className="mb-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2">
                        <p className="text-xs text-amber-900">
                          <strong>⚠ Mudança no quadro societário:</strong>{' '}
                          {sociosAusentes.length === 1 ? 'o sócio marcado abaixo não consta' : `os ${sociosAusentes.length} sócios marcados abaixo não constam`}{' '}
                          mais no cartão CNPJ da Receita Federal e já não entram na contagem nem na verificação.
                          Confira e use "Confirmar saída" para excluir.
                        </p>
                      </div>
                    )}

                    {sociosExibidos.length === 0 ? (
                      <div className="text-center py-6 bg-white rounded border border-dashed border-gray-200">
                        <UserGroupIcon className="h-8 w-8 text-gray-300 mx-auto mb-1" />
                        <p className="text-gray-500 text-xs">Nenhum sócio cadastrado</p>
                      </div>
                    ) : (
                      <div className="bg-white rounded-lg border border-gray-200 overflow-hidden">
                        <table className="min-w-full divide-y divide-gray-200">
                          <thead className="bg-gray-50">
                            <tr>
                              <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Nome</th>
                              <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">CPF / CNPJ</th>
                              <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Qualificação</th>
                              <th className="px-3 py-2 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Participação</th>
                              <th className="px-3 py-2 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Valor</th>
                            </tr>
                          </thead>
                          <tbody className="bg-white divide-y divide-gray-200">
                            {sociosExibidos.map((socio, idx) => {
                              const ausente = ehAusente(socio);
                              const ausenteEm = (socio as any).ausente_no_cartao_em;
                              const ausenteDesde = ausenteEm ? new Date(ausenteEm).toLocaleDateString('pt-BR') : null;
                              return (
                              <tr
                                key={socio.id || idx}
                                className={ausente ? 'bg-amber-50/60 transition-colors' : 'hover:bg-amber-50 transition-colors'}
                              >
                                <td className="px-3 py-2.5 whitespace-nowrap">
                                  <div className="flex items-center gap-2">
                                    <div className={`w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 ${ausente ? 'bg-gray-200' : 'bg-amber-100'}`}>
                                      <span className={`font-semibold text-xs ${ausente ? 'text-gray-500' : 'text-amber-700'}`}>
                                        {socio.nome?.charAt(0).toUpperCase() || '?'}
                                      </span>
                                    </div>
                                    <span className={`text-sm font-medium ${ausente ? 'text-gray-500 line-through' : 'text-gray-900'}`}>
                                      {socio.nome || 'Sem nome'}
                                    </span>
                                    {ausente && (
                                      <>
                                        <span
                                          className="inline-flex items-center rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800"
                                          title="Não consta mais no cartão CNPJ da Receita Federal. Mantido para conferência."
                                        >
                                          Saiu do quadro{ausenteDesde ? ` (desde ${ausenteDesde})` : ''}
                                        </span>
                                        <button
                                          type="button"
                                          disabled={confirmandoSaidaSocioId === socio.id}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            confirmarSaidaSocio(cliente, socio);
                                          }}
                                          className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-red-600 hover:bg-red-600 hover:text-white disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                                          title="Excluir este sócio do cadastro"
                                        >
                                          <TrashIcon className="h-3 w-3" />
                                          {confirmandoSaidaSocioId === socio.id ? 'Excluindo...' : 'Confirmar saída'}
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </td>
                                <td className="px-3 py-2.5 whitespace-nowrap text-sm text-gray-600">
                                  {formatarCpfCnpj(socio.cpf || null)}
                                </td>
                                <td className="px-3 py-2.5 whitespace-nowrap text-sm text-gray-600">
                                  {socio.qual || '-'}
                                </td>
                                <td className="px-3 py-2.5 whitespace-nowrap text-right">
                                  <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold text-amber-700 bg-amber-100">
                                    {socio.participacao_percentual !== null && socio.participacao_percentual !== undefined
                                      ? `${socio.participacao_percentual.toFixed(2).replace('.', ',')}%`
                                      : '0,00%'}
                                  </span>
                                </td>
                                <td className="px-3 py-2.5 whitespace-nowrap text-right text-sm font-semibold text-green-700">
                                  {socio.participacao_valor !== null && socio.participacao_valor !== undefined
                                    ? socio.participacao_valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
                                    : 'R$ 0,00'}
                                </td>
                              </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
            })}
          </div>
          {/* Input de arquivo oculto para upload de PDF */}
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,application/pdf"
            onChange={handleFileChange}
            className="hidden"
          />
        </div>
      )}

      {/* Aba de Lançamentos (Banco SCI) */}
      {activeTab === 'lancamentos' && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden mb-6">
          <div className="px-6 py-4 bg-emerald-50 border-b border-gray-200 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-gray-800 flex items-center gap-2">
                <BuildingOfficeIcon className="h-5 w-5 text-emerald-600" />
                Lançamentos por CNPJ (Banco SCI)
              </h2>
              <p className="text-xs text-gray-600 mt-1">
                Digite um CNPJ na busca acima (14 dígitos) para visualizar os lançamentos FPG, CTB, FISE e FISS deste cliente.
              </p>
            </div>
          </div>
          <div className="px-6 py-4">
            {hostLoading ? (
              <div className="py-8 text-center text-sm text-gray-500">
                Carregando lançamentos...
              </div>
            ) : hostError ? (
              <div className="py-8 text-center text-sm text-red-600">
                {hostError}
              </div>
            ) : hostLancamentos.length === 0 ? (
              <div className="py-8 text-center text-sm text-gray-500">
                Nenhum lançamento encontrado para o CNPJ informado.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-gray-200">
                  <thead className="bg-white">
                    <tr>
                      <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">
                        Competência
                      </th>
                      <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">
                        Relatório
                      </th>
                      <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">
                        Tipo
                      </th>
                      <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">
                        Espécie
                      </th>
                      <th className="px-4 py-3 text-right text-xs font-semibold text-gray-700 uppercase tracking-wider">
                        Movimentação
                      </th>
                    </tr>
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-200">
                    {hostLancamentos.map((item) => (
                      <tr key={`${item.ano}-${item.mes}-${item.relatorio}-${item.tipo}-${item.especie || 'null'}`}>
                        <td className="px-4 py-3 text-sm text-gray-700">
                          {item.competencia}
                        </td>
                        <td className="px-4 py-3 text-sm">
                          <span 
                            className={`inline-flex items-center border px-2.5 py-1 rounded-lg text-[10px] font-semibold uppercase tracking-wide ${getTipoRelatorioColor(item.relatorio)}`}
                            title={`Código: ${item.relatorio}`}
                          >
                            {formatTipoRelatorio(item.relatorio)}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-sm text-gray-700">
                          {item.tipo}
                        </td>
                        <td className="px-4 py-3 text-sm text-gray-500">
                          {item.especie || '-'}
                        </td>
                        <td className="px-4 py-3 text-sm text-gray-900 text-right font-semibold">
                          {item.movimentacao}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Notificação de exclusão pendente com contagem regressiva */}
      {pendingDelete.cliente && pendingDelete.countdown > 0 && (
        <div className="fixed top-4 right-4 z-50 animate-toast-slide-in">
          <div className="bg-gradient-to-r from-yellow-500 to-yellow-600 text-white rounded-lg shadow-2xl px-6 py-4 min-w-[320px] animate-toast-fade-in">
            <div className="flex items-center gap-3 mb-3">
              <div className="flex-shrink-0 w-8 h-8 bg-white/20 rounded-full flex items-center justify-center">
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
              </div>
              <div className="flex-1">
                <p className="font-semibold text-white">
                  Exclusão em {pendingDelete.countdown} segundo{pendingDelete.countdown !== 1 ? 's' : ''}
                </p>
                <p className="text-sm text-white/90 mt-1">
                  Cliente: {displayUppercase(pendingDelete.cliente.razao_social || pendingDelete.cliente.nome, 'Cliente')}
                </p>
              </div>
            </div>
            
            {/* Barra de progresso */}
            <div className="w-full bg-yellow-200/30 rounded-full h-2 mb-3">
              <div 
                className="bg-white h-2 rounded-full transition-all duration-1000 ease-linear"
                style={{ width: `${(pendingDelete.countdown / 3) * 100}%` }}
              />
            </div>
            
            {/* Botão de cancelar */}
            <button
              onClick={cancelDelete}
              className="w-full px-4 py-2 bg-white/20 hover:bg-white/30 text-white rounded-lg transition-colors font-medium"
            >
              Cancelar Exclusão
            </button>
          </div>
        </div>
      )}

      {/* Toast de sucesso */}
      {showSuccess && successMessage && (
        <div className="fixed top-4 right-4 z-50 animate-toast-slide-in">
          <div className="bg-gradient-to-r from-green-500 to-green-600 text-white rounded-lg shadow-2xl px-6 py-4 flex items-center gap-3 min-w-[320px] animate-toast-fade-in">
            <div className="flex-shrink-0 w-8 h-8 bg-white/20 rounded-full flex items-center justify-center">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <div className="flex-1">
              <p className="font-semibold text-white">{successMessage}</p>
            </div>
            <button
              onClick={() => setShowSuccess(false)}
              className="text-white hover:text-gray-200 transition-colors"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>
      )}
      
      {/* Toast de erro */}
      {showError && (error || customErrorMessage) && (
        <div className="fixed top-4 right-4 z-50 animate-toast-slide-in">
          <div className="bg-gradient-to-r from-red-500 to-red-600 text-white rounded-lg shadow-2xl px-6 py-4 flex items-center gap-3 min-w-[320px] animate-toast-fade-in">
            <div className="flex-shrink-0 w-8 h-8 bg-white/20 rounded-full flex items-center justify-center">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </div>
            <div className="flex-1">
              <p className="font-semibold text-white">{error || customErrorMessage}</p>
            </div>
            <button
              onClick={() => {
                setShowError(false);
                setCustomErrorMessage('');
                clearError();
              }}
              className="text-white hover:text-gray-200 transition-colors"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>
      )}

      {/* Modal de Regime Tributário */}
      {showRegimeModal && (
        <>
          {/* Overlay com backdrop blur */}
          <div 
            className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[100] animate-fade-in"
            onClick={() => {
              setShowRegimeModal(false);
              setClienteParaRegime(null);
              setRegimeSelecionado('');
            }}
          />
          
          {/* Modal */}
          <div className="fixed inset-0 z-[101] flex items-center justify-center p-4">
            <div 
              className="bg-white rounded-2xl shadow-2xl max-w-md w-full transform transition-all animate-slide-up"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header do Modal */}
              <div className="bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 px-6 py-5 rounded-t-2xl">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 bg-white/20 rounded-full flex items-center justify-center">
                      <BuildingOfficeIcon className="w-6 h-6 text-white" />
                    </div>
                    <div>
                      <h3 className="text-lg font-bold text-white">Regime Tributário</h3>
                      <p className="text-sm text-white/90">
                        {clienteParaRegime?.razao_social || clienteParaRegime?.nome || 'Cliente'}
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      setShowRegimeModal(false);
                      setClienteParaRegime(null);
                      setRegimeSelecionado('');
                    }}
                    className="text-white hover:text-gray-200 transition-colors p-1 rounded-lg hover:bg-white/10"
                  >
                    <XMarkIcon className="w-6 h-6" />
                  </button>
                </div>
              </div>

              {/* Body do Modal */}
              <div className="p-6">
                <p className="text-gray-700 mb-4 text-sm">
                  A Receita Federal não forneceu informações sobre o regime tributário. Por favor, selecione o regime adequado:
                </p>
                
                <div className="mb-6">
                  <label className="block text-sm font-semibold text-gray-700 mb-2">
                    Selecione o Regime Tributário
                  </label>
                  <select
                    value={regimeSelecionado}
                    onChange={(e) => setRegimeSelecionado(e.target.value)}
                    className="w-full px-4 py-3 border-2 border-gray-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all shadow-sm hover:border-gray-400 uppercase"
                  >
                    <option value="">SELECIONE UMA OPÇÃO...</option>
                    <option value="LUCRO PRESUMIDO">LUCRO PRESUMIDO</option>
                    <option value="LUCRO REAL">LUCRO REAL</option>
                  </select>
                </div>

                {/* Botões */}
                <div className="flex flex-wrap gap-3">
                  <button
                    onClick={handleSalvarRegimeTributario}
                    disabled={!regimeSelecionado || salvandoRegime}
                    className="flex-1 px-6 py-3 bg-gradient-to-r from-blue-600 to-indigo-600 text-white rounded-xl hover:from-blue-700 hover:to-indigo-700 font-semibold transition-all duration-300 flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed shadow-lg shadow-blue-500/30 hover:shadow-xl hover:shadow-blue-500/40 hover:scale-105 transform disabled:hover:scale-100"
                  >
                    {salvandoRegime ? (
                      <>
                        <svg className="animate-spin h-5 w-5" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                        </svg>
                        Salvando...
                      </>
                    ) : (
                      <>
                        <CheckIcon className="h-5 w-5" />
                        Salvar
                      </>
                    )}
                  </button>
                  <button
                    onClick={() => {
                      setShowRegimeModal(false);
                      setClienteParaRegime(null);
                      setRegimeSelecionado('');
                    }}
                    className="px-6 py-3 bg-gray-100 text-gray-700 rounded-xl hover:bg-gray-200 font-semibold transition-all duration-300 flex items-center gap-2 shadow-sm hover:shadow-md border border-gray-200 hover:scale-105 transform"
                  >
                    <XMarkIcon className="h-5 w-5" />
                    Cancelar
                  </button>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Modal de Exportação Personalizada */}
      {showExportModal && (
        <ExportClientesModal
          onClose={() => setShowExportModal(false)}
          onExport={handleExportarClientes}
        />
      )}

      {/* Modal Status OneClick — revisar antes de inativar/reativar no DCTF */}
      {showStatusOneClickModal && (
        <>
          <div
            className="fixed inset-0 bg-black/50 z-50"
            onClick={() => { if (!statusOneClickAplicando) setShowStatusOneClickModal(false); }}
          />
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[85vh] flex flex-col pointer-events-auto">
              <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
                <div>
                  <h3 className="text-lg font-bold text-gray-900">Status pelo OneClick</h3>
                  <p className="text-sm text-gray-500 mt-0.5">
                    Espelha aqui quem está inativo lá. O OneClick é apenas consultado — nada é alterado nele,
                    e nada é excluído no DCTF.
                  </p>
                </div>
                <button
                  onClick={() => { if (!statusOneClickAplicando) setShowStatusOneClickModal(false); }}
                  className="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg transition-colors"
                >
                  <XMarkIcon className="h-5 w-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto px-6 py-4">
                {statusOneClickLoading && (
                  <div className="py-12 text-center text-gray-500">Consultando o OneClick...</div>
                )}

                {!statusOneClickLoading && statusOneClickPreview && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mb-5">
                      <div className="bg-gray-50 rounded-xl p-3 text-center">
                        <div className="text-2xl font-bold text-gray-900">{statusOneClickPreview.total_dctf}</div>
                        <div className="text-xs text-gray-500 mt-0.5">clientes no DCTF</div>
                      </div>
                      <div className="bg-amber-50 rounded-xl p-3 text-center">
                        <div className="text-2xl font-bold text-amber-700">{statusOneClickPreview.inativar?.length ?? 0}</div>
                        <div className="text-xs text-amber-700 mt-0.5">a inativar</div>
                      </div>
                      <div className="bg-emerald-50 rounded-xl p-3 text-center">
                        <div className="text-2xl font-bold text-emerald-700">{statusOneClickPreview.reativar?.length ?? 0}</div>
                        <div className="text-xs text-emerald-700 mt-0.5">a reativar</div>
                      </div>
                    </div>

                    {(statusOneClickPreview.inativar?.length ?? 0) === 0 &&
                     (statusOneClickPreview.reativar?.length ?? 0) === 0 && (
                      <div className="py-10 text-center text-gray-500">
                        Tudo em dia — nenhum cliente para inativar ou reativar.
                      </div>
                    )}

                    {[
                      { chave: 'inativar', titulo: 'Serão inativados', cor: 'amber' },
                      { chave: 'reativar', titulo: 'Serão reativados', cor: 'emerald' },
                    ].map(({ chave, titulo, cor }) => {
                      const lista = (statusOneClickPreview as any)[chave] || [];
                      if (lista.length === 0) return null;
                      return (
                        <div key={chave} className="mb-5">
                          <h4 className={`text-sm font-bold mb-2 ${cor === 'amber' ? 'text-amber-700' : 'text-emerald-700'}`}>
                            {titulo} ({lista.length})
                          </h4>
                          <div className="border border-gray-200 rounded-xl overflow-hidden">
                            {lista.map((c: any) => (
                              <label
                                key={c.id}
                                className="flex items-center gap-3 px-4 py-2.5 border-b border-gray-100 last:border-b-0 hover:bg-gray-50 cursor-pointer"
                              >
                                <input
                                  type="checkbox"
                                  checked={statusOneClickSelecionados.has(c.id)}
                                  onChange={(e) => {
                                    setStatusOneClickSelecionados((prev) => {
                                      const novo = new Set(prev);
                                      if (e.target.checked) novo.add(c.id);
                                      else novo.delete(c.id);
                                      return novo;
                                    });
                                  }}
                                  className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="text-sm font-medium text-gray-900 truncate">{c.razao_social}</div>
                                  <div className="text-xs text-gray-500 font-mono">
                                    {c.cnpj_limpo}{c.codigo_sci ? ` · SCI ${c.codigo_sci}` : ''}
                                  </div>
                                </div>
                                {c.motivo && (
                                  <span className="shrink-0 text-xs text-gray-500">{c.motivo}</span>
                                )}
                              </label>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </>
                )}
              </div>

              <div className="px-6 py-4 border-t border-gray-200 flex items-center justify-between gap-3">
                <span className="text-sm text-gray-500">
                  {statusOneClickSelecionados.size} selecionado(s)
                </span>
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => { if (!statusOneClickAplicando) setShowStatusOneClickModal(false); }}
                    disabled={statusOneClickAplicando}
                    className="px-5 py-2.5 border-2 border-gray-200 text-gray-700 rounded-xl hover:bg-gray-50 font-semibold transition-colors disabled:opacity-60"
                  >
                    Cancelar
                  </button>
                  <button
                    onClick={async () => {
                      try {
                        setStatusOneClickAplicando(true);
                        const res = await clientesService.sincronizarStatusOneClick(
                          Array.from(statusOneClickSelecionados)
                        );
                        if (res?.success) {
                          toast.success(res.message || 'Status sincronizado');
                          setShowStatusOneClickModal(false);
                          await loadClientes({ page, limit, search: debouncedSearch, ativo: filtroAtivo, regime: filtroRegimeParam }).catch(() => {});
                        } else {
                          toast.error(res?.error || 'Erro ao sincronizar status');
                        }
                      } catch (err: any) {
                        toast.error(err?.response?.data?.error || err?.message || 'Erro ao sincronizar status');
                      } finally {
                        setStatusOneClickAplicando(false);
                      }
                    }}
                    disabled={statusOneClickAplicando || statusOneClickSelecionados.size === 0}
                    className="px-5 py-2.5 bg-gradient-to-r from-slate-600 to-slate-700 text-white rounded-xl hover:from-slate-700 hover:to-slate-800 font-semibold transition-all disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-2"
                  >
                    <CheckCircleIcon className="h-5 w-5" />
                    {statusOneClickAplicando ? 'Aplicando...' : 'Aplicar no DCTF'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Modal OneClick — Seleção de clientes para importar */}
      {showOneClickModal && (
        <>
          <div className="fixed inset-0 bg-black/50 z-50" onClick={() => { if (!sincronizandoOneClick) { setShowOneClickModal(false); setOneClickConfirm(false); } }} />
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[85vh] flex flex-col" onClick={e => e.stopPropagation()}>
              {/* Header */}
              <div className="px-6 py-4 border-b border-gray-200 bg-gradient-to-r from-amber-500 to-orange-500 rounded-t-2xl">
                <h2 className="text-lg font-bold text-white">Importar Clientes do OneClick</h2>
                <p className="text-sm text-white/80 mt-0.5">
                  {oneClickLoading ? 'Carregando...' : `${oneClickPreview.length} cliente(s) Mensais/Ativos encontrados`}
                </p>
              </div>

              {!oneClickConfirm ? (
                <>
                  {/* Filtros + Busca */}
                  <div className="px-6 py-3 border-b border-gray-100 space-y-2">
                    <div className="flex items-center gap-2">
                      {(['novos', 'cadastrados', 'todos'] as const).map(f => {
                        const labels = { novos: 'Novos', cadastrados: 'Já cadastrados', todos: 'Todos' };
                        const counts = {
                          novos: oneClickPreview.filter(c => !c.ja_existe).length,
                          cadastrados: oneClickPreview.filter(c => c.ja_existe).length,
                          todos: oneClickPreview.length,
                        };
                        return (
                          <button
                            key={f}
                            onClick={() => setOneClickFiltro(f)}
                            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                              oneClickFiltro === f
                                ? 'bg-amber-500 text-white'
                                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                            }`}
                          >
                            {labels[f]} ({counts[f]})
                          </button>
                        );
                      })}
                      <div className="flex-1" />
                      <span className="text-xs text-gray-500 font-medium">
                        {oneClickSelected.size} selecionado(s)
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const filtered = oneClickPreview.filter(c => {
                            if (oneClickFiltro === 'novos') return !c.ja_existe;
                            if (oneClickFiltro === 'cadastrados') return c.ja_existe;
                            return true;
                          }).filter(c => {
                            const s = oneClickSearch.toLowerCase();
                            if (!s) return true;
                            return (c.razao_social || '').toLowerCase().includes(s) || (c.cnpj || '').includes(s);
                          });
                          const allSelected = filtered.every(c => oneClickSelected.has(c.id));
                          const next = new Set(oneClickSelected);
                          filtered.forEach(c => { if (allSelected) next.delete(c.id); else next.add(c.id); });
                          setOneClickSelected(next);
                        }}
                        className="text-xs text-blue-600 hover:text-blue-800 font-medium whitespace-nowrap"
                      >
                        Marcar/Desmarcar visíveis
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <MagnifyingGlassIcon className="h-4 w-4 text-gray-400" />
                      <input
                        type="text"
                        value={oneClickSearch}
                        onChange={e => setOneClickSearch(e.target.value)}
                        placeholder="Buscar por razão social ou CNPJ..."
                        className="flex-1 text-sm border-0 focus:ring-0 outline-none bg-transparent"
                      />
                    </div>
                  </div>

                  {/* Lista */}
                  <div className="flex-1 overflow-auto">
                    {oneClickLoading ? (
                      <div className="flex justify-center py-12"><ArrowPathIcon className="h-8 w-8 text-amber-500 animate-spin" /></div>
                    ) : (
                      <table className="min-w-full divide-y divide-gray-200">
                        <thead className="bg-gray-50 sticky top-0">
                          <tr>
                            <th className="px-4 py-2 w-10"></th>
                            <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Razão Social</th>
                            <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">CNPJ</th>
                            <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Cidade/UF</th>
                            <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Benefícios</th>
                            <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {oneClickPreview
                            .filter(c => {
                              if (oneClickFiltro === 'novos') return !c.ja_existe;
                              if (oneClickFiltro === 'cadastrados') return c.ja_existe;
                              return true;
                            })
                            .filter(c => {
                              const s = oneClickSearch.toLowerCase();
                              if (!s) return true;
                              return (c.razao_social || '').toLowerCase().includes(s) || (c.cnpj || '').includes(s);
                            })
                            .sort((a, b) => {
                              // Novos primeiro, depois cadastrados
                              if (a.ja_existe !== b.ja_existe) return a.ja_existe ? 1 : -1;
                              return (a.razao_social || '').localeCompare(b.razao_social || '');
                            })
                            .map(c => (
                              <tr
                                key={c.id}
                                className={`hover:bg-amber-50/50 cursor-pointer transition-colors ${oneClickSelected.has(c.id) ? 'bg-amber-50/30' : ''}`}
                                onClick={() => {
                                  const next = new Set(oneClickSelected);
                                  if (next.has(c.id)) next.delete(c.id); else next.add(c.id);
                                  setOneClickSelected(next);
                                }}
                              >
                                <td className="px-4 py-2.5 text-center">
                                  <input
                                    type="checkbox"
                                    checked={oneClickSelected.has(c.id)}
                                    onChange={() => {}}
                                    className="h-4 w-4 text-amber-600 rounded border-gray-300 focus:ring-amber-500"
                                  />
                                </td>
                                <td className="px-4 py-2.5 text-sm text-gray-800 font-medium">{c.razao_social}</td>
                                <td className="px-4 py-2.5 text-sm text-gray-600 font-mono">{c.cnpj}</td>
                                <td className="px-4 py-2.5 text-sm text-gray-600">{[c.cidade, c.uf?.toUpperCase()].filter(Boolean).join('/')}</td>
                                <td className="px-4 py-2.5">
                                  {c.beneficios && c.beneficios.length > 0 ? (
                                    <div className="flex flex-wrap gap-1">
                                      {c.beneficios.map((b: string, i: number) => (
                                        <span key={i} className="px-1.5 py-0.5 bg-emerald-100 text-emerald-700 rounded text-xs font-medium">
                                          {b}
                                        </span>
                                      ))}
                                    </div>
                                  ) : (
                                    <span className="text-xs text-gray-400">—</span>
                                  )}
                                </td>
                                <td className="px-4 py-2.5">
                                  {c.ja_existe ? (
                                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-700">Cadastrado</span>
                                  ) : (
                                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-yellow-100 text-yellow-700">Novo</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    )}
                  </div>

                  {/* Footer */}
                  <div className="px-6 py-4 border-t border-gray-200 flex items-center justify-between">
                    <button
                      onClick={() => { setShowOneClickModal(false); setOneClickConfirm(false); }}
                      className="px-4 py-2 text-sm font-medium text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors"
                    >
                      Cancelar
                    </button>
                    <button
                      onClick={() => setOneClickConfirm(true)}
                      disabled={oneClickSelected.size === 0}
                      className="px-6 py-2.5 text-sm font-semibold text-white bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 rounded-xl shadow-sm hover:shadow transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      Importar {oneClickSelected.size} cliente(s)
                    </button>
                  </div>
                </>
              ) : (
                /* Tela de Confirmação */
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                  <div className="w-16 h-16 rounded-full bg-amber-100 flex items-center justify-center mb-4">
                    <ArrowPathIcon className={`h-8 w-8 text-amber-600 ${sincronizandoOneClick ? 'animate-spin' : ''}`} />
                  </div>
                  <h3 className="text-lg font-semibold text-gray-800 mb-2">Confirmar Importação</h3>
                  <p className="text-sm text-gray-500 mb-6">
                    Deseja importar <strong>{oneClickSelected.size} cliente(s)</strong> do OneClick para o DCTF?
                    <br />Clientes já cadastrados terão apenas campos vazios preenchidos.
                  </p>
                  <div className="flex flex-wrap gap-3">
                    <button
                      onClick={() => setOneClickConfirm(false)}
                      disabled={sincronizandoOneClick}
                      className="px-5 py-2.5 text-sm font-medium text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors disabled:opacity-50"
                    >
                      Voltar
                    </button>
                    <button
                      onClick={async () => {
                        try {
                          setSincronizandoOneClick(true);
                          const ids = Array.from(oneClickSelected);
                          const res = await clientesService.sincronizarOneClick(ids);
                          if (res.success) {
                            const d = res.data || {};
                            toast.success(`OneClick: ${d.novos || 0} novo(s), ${d.atualizados || 0} atualizado(s), ${d.erros || 0} erro(s)`, 8000);
                            const paramLimit = ordenacaoClientes === 'sem-cod-sci' || ordenacaoClientes === 'beneficio-fiscal' || ordenacaoClientes === 'sem-reg-trib' || ordenacaoClientes === 'itens-faltantes' ? 500 : limit;
                            loadClientes({ page: ordenacaoClientes === 'sem-cod-sci' || ordenacaoClientes === 'beneficio-fiscal' || ordenacaoClientes === 'sem-reg-trib' || ordenacaoClientes === 'itens-faltantes' ? 1 : page, limit: paramLimit, search: debouncedSearch , ativo: filtroAtivo, regime: filtroRegimeParam });
                          } else {
                            toast.error(res.error || 'Erro ao importar');
                          }
                        } catch (err: any) {
                          toast.error(err.message || 'Erro ao importar');
                        } finally {
                          setSincronizandoOneClick(false);
                          setShowOneClickModal(false);
                          setOneClickConfirm(false);
                          refreshOneClickTunnel(); // o sync pode ter subido o túnel
                        }
                      }}
                      disabled={sincronizandoOneClick}
                      className="px-6 py-2.5 text-sm font-semibold text-white bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 rounded-xl shadow-sm hover:shadow transition-all disabled:opacity-50"
                    >
                      {sincronizandoOneClick ? 'Importando...' : 'Confirmar'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* Modal Acessórias — Seleção de empresas para importar */}
      {showAcessoriasModal && (
        <>
          <div className="fixed inset-0 bg-black/50 z-50" onClick={() => { if (!sincronizandoAcessorias) { setShowAcessoriasModal(false); setAcessoriasConfirm(false); } }} />
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[85vh] flex flex-col" onClick={e => e.stopPropagation()}>
              {/* Header */}
              <div className="px-6 py-4 border-b border-gray-200 bg-gradient-to-r from-sky-500 to-cyan-600 rounded-t-2xl">
                <h2 className="text-lg font-bold text-white">Importar Clientes da Acessórias</h2>
                <p className="text-sm text-white/80 mt-0.5">
                  {acessoriasLoading ? 'Carregando carteira...' : `${acessoriasPreview.length} empresa(s) ativa(s) encontradas`}
                </p>
              </div>

              {!acessoriasConfirm ? (
                <>
                  {/* Filtros + Busca */}
                  <div className="px-6 py-3 border-b border-gray-100 space-y-2">
                    <div className="flex items-center gap-2">
                      {(['novos', 'cadastrados', 'todos'] as const).map(f => {
                        const labels = { novos: 'Novos', cadastrados: 'Já cadastrados', todos: 'Todos' };
                        const counts = {
                          novos: acessoriasPreview.filter(c => !c.ja_existe).length,
                          cadastrados: acessoriasPreview.filter(c => c.ja_existe).length,
                          todos: acessoriasPreview.length,
                        };
                        return (
                          <button
                            key={f}
                            onClick={() => setAcessoriasFiltro(f)}
                            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                              acessoriasFiltro === f
                                ? 'bg-sky-500 text-white'
                                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                            }`}
                          >
                            {labels[f]} ({counts[f]})
                          </button>
                        );
                      })}
                      <div className="flex-1" />
                      <span className="text-xs text-gray-500 font-medium">
                        {acessoriasSelected.size} selecionada(s)
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const allSelected = acessoriasVisiveis.every(c => acessoriasSelected.has(String(c.id)));
                          const next = new Set(acessoriasSelected);
                          acessoriasVisiveis.forEach(c => {
                            if (allSelected) next.delete(String(c.id)); else next.add(String(c.id));
                          });
                          setAcessoriasSelected(next);
                        }}
                        className="text-xs text-blue-600 hover:text-blue-800 font-medium whitespace-nowrap"
                      >
                        Marcar/Desmarcar visíveis
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <MagnifyingGlassIcon className="h-4 w-4 text-gray-400" />
                      <input
                        type="text"
                        value={acessoriasSearch}
                        onChange={e => setAcessoriasSearch(e.target.value)}
                        placeholder="Buscar por razão social, fantasia ou CNPJ..."
                        className="flex-1 text-sm border-0 focus:ring-0 outline-none bg-transparent"
                      />
                    </div>
                  </div>

                  {/* Lista */}
                  <div className="flex-1 overflow-auto">
                    {acessoriasLoading ? (
                      <div className="flex flex-col items-center justify-center py-12 gap-3">
                        <ArrowPathIcon className="h-8 w-8 text-sky-500 animate-spin" />
                        <p className="text-xs text-gray-500">A carteira vem paginada de 20 em 20 — leva alguns segundos.</p>
                      </div>
                    ) : (
                      <table className="min-w-full divide-y divide-gray-200">
                        <thead className="bg-gray-50 sticky top-0">
                          <tr>
                            <th className="px-4 py-2 w-10"></th>
                            <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Razão Social</th>
                            <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">CNPJ</th>
                            <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">UF</th>
                            <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {acessoriasVisiveis.map(c => (
                            <tr
                              key={c.id}
                              className={`hover:bg-sky-50/50 cursor-pointer transition-colors ${acessoriasSelected.has(String(c.id)) ? 'bg-sky-50/30' : ''}`}
                              onClick={() => {
                                const next = new Set(acessoriasSelected);
                                const key = String(c.id);
                                if (next.has(key)) next.delete(key); else next.add(key);
                                setAcessoriasSelected(next);
                              }}
                            >
                              <td className="px-4 py-2.5 text-center">
                                <input
                                  type="checkbox"
                                  checked={acessoriasSelected.has(String(c.id))}
                                  onChange={() => {}}
                                  className="h-4 w-4 text-sky-600 rounded border-gray-300 focus:ring-sky-500"
                                />
                              </td>
                              <td className="px-4 py-2.5 text-sm text-gray-800 font-medium">
                                {c.razao_social}
                                {c.fantasia && c.fantasia !== c.razao_social && (
                                  <span className="block text-xs text-gray-400 font-normal">{c.fantasia}</span>
                                )}
                              </td>
                              <td className="px-4 py-2.5 text-sm text-gray-600 font-mono">{c.cnpj}</td>
                              <td className="px-4 py-2.5 text-sm text-gray-600">{c.uf || '—'}</td>
                              <td className="px-4 py-2.5">
                                {c.ja_existe ? (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-700">Cadastrado</span>
                                ) : (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-yellow-100 text-yellow-700">Novo</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>

                  {/* Footer */}
                  <div className="px-6 py-4 border-t border-gray-200 flex items-center justify-between">
                    <button
                      onClick={() => { setShowAcessoriasModal(false); setAcessoriasConfirm(false); }}
                      className="px-4 py-2 text-sm font-medium text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors"
                    >
                      Cancelar
                    </button>
                    <button
                      onClick={() => setAcessoriasConfirm(true)}
                      disabled={acessoriasSelected.size === 0}
                      className="px-6 py-2.5 text-sm font-semibold text-white bg-gradient-to-r from-sky-500 to-cyan-600 hover:from-sky-600 hover:to-cyan-700 rounded-xl shadow-sm hover:shadow transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      Importar {acessoriasSelected.size} empresa(s)
                    </button>
                  </div>
                </>
              ) : (
                /* Tela de Confirmação */
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                  <div className="w-16 h-16 rounded-full bg-sky-100 flex items-center justify-center mb-4">
                    <ArrowPathIcon className={`h-8 w-8 text-sky-600 ${sincronizandoAcessorias ? 'animate-spin' : ''}`} />
                  </div>
                  <h3 className="text-lg font-semibold text-gray-800 mb-2">Confirmar Importação</h3>
                  <p className="text-sm text-gray-500 mb-6">
                    Deseja importar <strong>{acessoriasSelected.size} empresa(s)</strong> da Acessórias para o DCTF?
                    <br />Clientes já cadastrados terão apenas campos vazios preenchidos.
                    <br /><span className="text-xs">A Acessórias traz razão social, fantasia, telefone e UF — o resto do cadastro é completado pela ReceitaWS.</span>
                  </p>
                  <div className="flex flex-wrap gap-3">
                    <button
                      onClick={() => setAcessoriasConfirm(false)}
                      disabled={sincronizandoAcessorias}
                      className="px-5 py-2.5 text-sm font-medium text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors disabled:opacity-50"
                    >
                      Voltar
                    </button>
                    <button
                      onClick={async () => {
                        try {
                          setSincronizandoAcessorias(true);
                          const ids = Array.from(acessoriasSelected);
                          const res = await clientesService.sincronizarAcessorias(ids);
                          if (res.success) {
                            const d = res.data || {};
                            toast.success(`Acessórias: ${d.novos || 0} novo(s), ${d.atualizados || 0} atualizado(s), ${d.erros || 0} erro(s)`, 8000);
                            const usaListaLonga = ordenacaoClientes === 'sem-cod-sci' || ordenacaoClientes === 'beneficio-fiscal' || ordenacaoClientes === 'sem-reg-trib' || ordenacaoClientes === 'itens-faltantes';
                            loadClientes({ page: usaListaLonga ? 1 : page, limit: usaListaLonga ? 500 : limit, search: debouncedSearch });
                          } else {
                            toast.error(res.error || 'Erro ao importar');
                          }
                        } catch (err: any) {
                          toast.error(err.message || 'Erro ao importar');
                        } finally {
                          setSincronizandoAcessorias(false);
                          setShowAcessoriasModal(false);
                          setAcessoriasConfirm(false);
                          refreshAcessoriasStatus();
                        }
                      }}
                      disabled={sincronizandoAcessorias}
                      className="px-6 py-2.5 text-sm font-semibold text-white bg-gradient-to-r from-sky-500 to-cyan-600 hover:from-sky-600 hover:to-cyan-700 rounded-xl shadow-sm hover:shadow transition-all disabled:opacity-50"
                    >
                      {sincronizandoAcessorias ? 'Importando...' : 'Confirmar'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* Modal de Edição Manual de Participação */}
      {showModalEdicaoParticipacao && clienteEditandoParticipacao && (
        <>
          {/* Overlay com backdrop blur */}
          <div 
            className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[100] animate-fade-in"
            onClick={() => {
              setShowModalEdicaoParticipacao(false);
              setClienteEditandoParticipacao(null);
            }}
          />
          
          {/* Modal */}
          <div className="fixed inset-0 z-[101] flex items-center justify-center p-4 overflow-y-auto">
            <div 
              className="bg-white rounded-2xl shadow-2xl max-w-4xl w-full transform transition-all animate-slide-up my-8"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header do Modal */}
              <div className="bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 px-6 py-5 rounded-t-2xl">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 bg-white/20 rounded-full flex items-center justify-center">
                      <PencilIcon className="w-6 h-6 text-white" />
                    </div>
                    <div>
                      <h3 className="text-lg font-bold text-white">Editar Participação</h3>
                      <p className="text-sm text-white/90">
                        {clienteEditandoParticipacao.razao_social || clienteEditandoParticipacao.nome || 'Cliente'}
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      setShowModalEdicaoParticipacao(false);
                      setClienteEditandoParticipacao(null);
                    }}
                    className="text-white hover:text-gray-200 transition-colors p-1 rounded-lg hover:bg-white/10"
                  >
                    <XMarkIcon className="w-6 h-6" />
                  </button>
                </div>
              </div>

              {/* Body do Modal */}
              <div className="p-6 max-h-[70vh] overflow-y-auto">
                {/* Capital Social */}
                <div className="mb-6">
                  <div className="flex items-end gap-3">
                    <div className="flex-1">
                      <label className="block text-sm font-semibold text-gray-700 mb-2">
                        Capital Social (R$)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={formCapitalSocial}
                        onChange={(e) => setFormCapitalSocial(e.target.value)}
                        id="capital-social-input"
                        className="w-full px-4 py-3 border-2 border-gray-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all shadow-sm hover:border-gray-400"
                        placeholder="0.00"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={recalcularTodosValores}
                      disabled={sociosAtivosForm.length === 0}
                      className="px-4 py-3 bg-indigo-50 text-indigo-700 border-2 border-indigo-200 rounded-xl hover:bg-indigo-100 hover:border-indigo-300 font-semibold text-sm transition-all flex items-center gap-2 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
                      title="Reaplica valor = Capital Social × % / 100 em todos os sócios"
                    >
                      <ArrowPathIcon className="h-4 w-4" />
                      Recalcular todos
                    </button>
                  </div>
                  <p className="mt-2 text-xs text-gray-500">
                    Ao digitar a porcentagem o valor é calculado sozinho — e ao digitar o valor, a porcentagem.
                  </p>
                </div>

                {/* Sócios */}
                <div className="mb-6">
                  <label className="block text-sm font-semibold text-gray-700 mb-3">
                    Participações dos Sócios
                  </label>
                  <div className="space-y-4">
                    {formSocios.map((socio, idx) => (
                      <div
                        key={socio.id || idx}
                        className={`border-2 rounded-xl p-4 transition-all ${
                          socio.removido
                            ? 'border-red-200 bg-red-50/60'
                            : 'border-gray-200 bg-gray-50'
                        }`}
                      >
                        <div className="mb-3 flex items-start justify-between gap-3">
                          <div className={socio.removido ? 'opacity-60' : ''}>
                            <h4 className={`text-sm font-semibold text-gray-800 ${socio.removido ? 'line-through' : ''}`}>
                              {socio.nome}
                            </h4>
                            {socio.cpf && (
                              <p className="text-xs text-gray-500">CPF/CNPJ: {formatarCpfCnpj(socio.cpf)}</p>
                            )}
                          </div>
                          {socio.removido ? (
                            <button
                              type="button"
                              onClick={() => alternarRemocaoSocio(socio.id)}
                              className="px-3 py-1.5 text-xs font-semibold text-red-700 bg-white border-2 border-red-200 rounded-lg hover:bg-red-100 transition-all flex items-center gap-1.5 whitespace-nowrap"
                            >
                              <ArrowPathIcon className="h-3.5 w-3.5" />
                              Desfazer
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => alternarRemocaoSocio(socio.id)}
                              className="p-2 text-gray-400 bg-white border-2 border-gray-200 rounded-lg hover:bg-red-500 hover:border-red-500 hover:text-white transition-all"
                              title="Excluir este sócio"
                            >
                              <TrashIcon className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                        {socio.removido ? (
                          <p className="text-xs font-medium text-red-700">
                            Será excluído ao clicar em Concluir.
                          </p>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div>
                              <label className="block text-xs font-medium text-gray-600 mb-1">
                                Participação (%)
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                max="100"
                                value={socio.percentual}
                                onChange={(e) => handleParticipacaoPercentualChange(socio.id, e.target.value)}
                                data-socio-id={socio.id}
                                data-field="participacao_percentual"
                                className="w-full px-3 py-2 border-2 border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
                                placeholder="0.00"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-medium text-gray-600 mb-1">
                                Valor (R$)
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={socio.valor}
                                onChange={(e) => handleParticipacaoValorChange(socio.id, e.target.value)}
                                data-socio-id={socio.id}
                                data-field="participacao_valor"
                                className="w-full px-3 py-2 border-2 border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
                                placeholder="0.00"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                    {formSocios.length === 0 && (
                      <div className="text-center py-6 bg-gray-50 rounded-lg border-2 border-dashed border-gray-300">
                        <p className="text-sm text-gray-500">Nenhum sócio cadastrado</p>
                      </div>
                    )}
                  </div>

                  {/* Totalizador */}
                  {sociosAtivosForm.length > 0 && (
                    <div
                      className={`mt-4 px-4 py-3 rounded-xl border-2 flex items-center justify-between flex-wrap gap-2 ${
                        totalPercentualOk
                          ? 'bg-emerald-50 border-emerald-200'
                          : 'bg-amber-50 border-amber-200'
                      }`}
                    >
                      <div className="flex items-center gap-4 text-sm">
                        <span className={`font-bold ${totalPercentualOk ? 'text-emerald-700' : 'text-amber-700'}`}>
                          Total: {totalPercentualForm.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%
                        </span>
                        <span className="text-gray-600">
                          {totalValorForm.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                        </span>
                      </div>
                      <span className={`text-xs font-medium ${totalPercentualOk ? 'text-emerald-700' : 'text-amber-700'}`}>
                        {totalPercentualOk
                          ? '✓ Fecha em 100%'
                          : `Faltam ${round2(100 - totalPercentualForm).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}% para fechar 100%`}
                      </span>
                    </div>
                  )}

                  {qtdSociosRemovidos > 0 && (
                    <p className="mt-3 text-xs font-medium text-red-700">
                      {qtdSociosRemovidos === 1
                        ? '1 sócio será excluído ao concluir.'
                        : `${qtdSociosRemovidos} sócios serão excluídos ao concluir.`}
                    </p>
                  )}
                </div>

                {/* Botões */}
                <div className="flex gap-3 pt-4 border-t border-gray-200">
                  <button
                    onClick={async () => {
                      if (!clienteEditandoParticipacao?.id) return;
                      
                      // Exclusão de sócio é definitiva — confirmar antes de salvar
                      const sociosRemovidos = formSocios.filter(s => s.removido);
                      if (sociosRemovidos.length > 0) {
                        const nomes = sociosRemovidos.map(s => `• ${s.nome}`).join('\n');
                        const confirmado = window.confirm(
                          `Excluir definitivamente ${sociosRemovidos.length === 1 ? 'este sócio' : `estes ${sociosRemovidos.length} sócios`}?\n\n${nomes}\n\nEsta ação não pode ser desfeita.`
                        );
                        if (!confirmado) return;
                      }

                      setEditandoParticipacao(true);
                      try {
                        const capitalSocial = capitalSocialForm;

                        const sociosAtualizados = formSocios
                          .filter(s => !s.removido)
                          .map(s => ({
                            id: s.id,
                            participacao_percentual: paraNumero(s.percentual),
                            participacao_valor: paraNumero(s.valor),
                          }));

                        // Chamar API para salvar
                        const result = await clientesService.editarParticipacaoManual(
                          clienteEditandoParticipacao.id,
                          capitalSocial,
                          sociosAtualizados,
                          sociosRemovidos.map(s => s.id)
                        );
                        
                        if (result.success) {
                          toast.success(result?.data?.message || 'Participação atualizada com sucesso!');
                          
                          // Atualizar cliente na lista
                          if (activeTab === 'participacao') {
                            const clienteAtualizado = await clientesService.obterCliente(clienteEditandoParticipacao.id);
                            if (clienteAtualizado && typeof clienteAtualizado === 'object') {
                              let clienteComSocios: Cliente;
                              if ((clienteAtualizado as any).success && (clienteAtualizado as any).data) {
                                clienteComSocios = (clienteAtualizado as any).data as Cliente;
                              } else if ((clienteAtualizado as any).id) {
                                clienteComSocios = clienteAtualizado as Cliente;
                              } else {
                                throw new Error('Formato de resposta inválido');
                              }
                              
                              setClientesParticipacao(prevClientes => 
                                prevClientes.map(c => c.id === clienteEditandoParticipacao.id ? clienteComSocios : c)
                              );
                            }
                          }
                          
                          // Fechar modal
                          setShowModalEdicaoParticipacao(false);
                          setClienteEditandoParticipacao(null);
                        } else {
                          throw new Error(result.error || 'Erro ao atualizar participação');
                        }
                      } catch (error: any) {
                        console.error('[Clientes] Erro ao editar participação:', error);
                        toast.error(error?.response?.data?.error || error?.message || 'Erro ao atualizar participação');
                      } finally {
                        setEditandoParticipacao(false);
                      }
                    }}
                    disabled={editandoParticipacao || !clienteEditandoParticipacao?.id}
                    className="flex-1 px-6 py-3 bg-gradient-to-r from-blue-600 to-indigo-600 text-white rounded-xl hover:from-blue-700 hover:to-indigo-700 font-semibold transition-all duration-300 flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed shadow-lg shadow-blue-500/30 hover:shadow-xl hover:shadow-blue-500/40 hover:scale-105 transform disabled:hover:scale-100"
                  >
                    {editandoParticipacao ? (
                      <>
                        <svg className="animate-spin h-5 w-5" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                        </svg>
                        Salvando...
                      </>
                    ) : (
                      <>
                        <CheckIcon className="h-5 w-5" />
                        Concluir
                      </>
                    )}
                  </button>
                  <button
                    onClick={() => {
                      setShowModalEdicaoParticipacao(false);
                      setClienteEditandoParticipacao(null);
                    }}
                    className="px-6 py-3 bg-gray-100 text-gray-700 rounded-xl hover:bg-gray-200 font-semibold transition-all duration-300 flex items-center gap-2 shadow-sm hover:shadow-md border border-gray-200 hover:scale-105 transform"
                  >
                    <XMarkIcon className="h-5 w-5" />
                    Cancelar
                  </button>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
      
      <style>{`
        @keyframes fadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes fadeOut {
          from { opacity: 1; }
          to { opacity: 0; }
        }
        @keyframes slideUp {
          from { 
            opacity: 0;
            transform: translateY(20px) scale(0.95);
          }
          to { 
            opacity: 1;
            transform: translateY(0) scale(1);
          }
        }
        @keyframes slideDown {
          from { 
            opacity: 1;
            transform: translateY(0) scale(1);
          }
          to { 
            opacity: 0;
            transform: translateY(20px) scale(0.95);
          }
        }
        @keyframes fadeInUp {
          from {
            opacity: 0;
            transform: translateY(20px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
        .animate-fade-in {
          animation: fadeIn 0.2s ease-out;
        }
        .animate-slide-up {
          animation: slideUp 0.3s ease-out;
        }
        @keyframes toast-slide-in {
          from {
            opacity: 0;
            transform: translateX(100%);
          }
          to {
            opacity: 1;
            transform: translateX(0);
          }
        }
        @keyframes toast-fade-in {
          from {
            opacity: 0;
            transform: scale(0.95);
          }
          to {
            opacity: 1;
            transform: scale(1);
          }
        }
        .animate-toast-slide-in {
          animation: toast-slide-in 0.3s ease-out;
        }
        .animate-toast-fade-in {
          animation: toast-fade-in 0.3s ease-out;
        }
      `}</style>
    </div>
  );
};

export default Clientes;
// Force recompile
// Trigger recompile

// Recompile after structure fix

// Recompile with list view

// Move search to top
// Clean layout
