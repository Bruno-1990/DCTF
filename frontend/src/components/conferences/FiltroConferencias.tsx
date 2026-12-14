/**
 * Campo de busca para filtrar listas de conferências por CNPJ ou Razão Social
 * (a filtragem em si é `filtrarPorCnpjOuRazao`, em utils/conferencias).
 */

import { MagnifyingGlassIcon } from '@heroicons/react/24/outline';

interface Props {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}

export function FiltroConferencias({
  value,
  onChange,
  placeholder = 'Filtrar por CNPJ ou Razão Social',
  className = '',
}: Props) {
  return (
    <div className={`min-w-[220px] ${className}`}>
      <div className="relative">
        <MagnifyingGlassIcon className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
        <input
          type="search"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="w-full pl-8 pr-14 py-1.5 border border-gray-200 rounded-md text-xs placeholder-gray-400 focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
          aria-label="Filtrar por CNPJ ou Razão Social"
        />
        {value && (
          <button
            type="button"
            onClick={() => onChange('')}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 text-xs"
            aria-label="Limpar filtro"
          >
            Limpar
          </button>
        )}
      </div>
    </div>
  );
}
