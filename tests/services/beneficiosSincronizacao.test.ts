import {
  corrigirMojibake,
  mesclarBeneficios,
  mesmosBeneficios,
  pertenceAoPrograma,
} from '../../src/services/beneficiosSincronizacao';

describe('beneficiosSincronizacao', () => {
  describe('corrigirMojibake', () => {
    it('desfaz UTF-8 lido como latin1', () => {
      expect(corrigirMojibake('COMP SETOR VENDA NÃ\u0083O PRESENC')).toBe('COMP SETOR VENDA NÃO PRESENC');
      expect(corrigirMojibake('COMPETE IND PERF. E COSMÃ\u0089TICOS')).toBe('COMPETE IND PERF. E COSMÉTICOS');
    });
    it('não mexe em texto já correto', () => {
      expect(corrigirMojibake('COMP SETOR VENDA NÃO PRESENC')).toBe('COMP SETOR VENDA NÃO PRESENC');
      expect(corrigirMojibake('COMPETE ATACADISTA')).toBe('COMPETE ATACADISTA');
    });
  });

  describe('pertenceAoPrograma', () => {
    it('reconhece COMPETE e a abreviação COMP', () => {
      expect(pertenceAoPrograma('COMPETE ATACADISTA', 'compete')).toBe(true);
      expect(pertenceAoPrograma('COMP SETOR VENDA NÃO PRESENC', 'compete')).toBe(true);
      expect(pertenceAoPrograma('SUBSTITUTO', 'compete')).toBe(false);
      expect(pertenceAoPrograma('INVEST', 'compete')).toBe(false);
    });
    it('INVEST só reconhece INVEST', () => {
      expect(pertenceAoPrograma('INVEST', 'invest')).toBe(true);
      expect(pertenceAoPrograma('COMPETE ATACADISTA', 'invest')).toBe(false);
    });
  });

  describe('mesclarBeneficios', () => {
    it('troca a parte do programa e preserva os outros benefícios', () => {
      expect(mesclarBeneficios('COMPETE ATACADISTA, SUBSTITUTO', ['COMPETE SETOR COML ATACADISTA'], 'compete'))
        .toBe('COMPETE SETOR COML ATACADISTA, SUBSTITUTO');
    });
    it('preenche cadastro vazio', () => {
      expect(mesclarBeneficios(null, ['COMP SETOR VENDA NÃ\u0083O PRESENC'], 'compete'))
        .toBe('COMP SETOR VENDA NÃO PRESENC');
    });
    it('aceita mais de um contrato do mesmo programa', () => {
      expect(mesclarBeneficios('COMPETE VAREJISTA', ['COMPETE IND PAPELAO MAT PLAST', 'COMP SETOR VENDA NÃO PRESENC'], 'compete'))
        .toBe('COMPETE IND PAPELAO MAT PLAST, COMP SETOR VENDA NÃO PRESENC');
    });
    it('INVEST não encosta no COMPETE', () => {
      expect(mesclarBeneficios('COMPETE ATACADISTA', ['INVEST'], 'invest')).toBe('INVEST, COMPETE ATACADISTA');
    });
    it('planilha sem benefício vigente remove só a parte do programa', () => {
      expect(mesclarBeneficios('INVEST, FUNDAP', [], 'invest')).toBe('FUNDAP');
      expect(mesclarBeneficios('INVEST', [], 'invest')).toBeNull();
    });
  });

  describe('mesmosBeneficios', () => {
    it('ignora ordem, caixa e espaços', () => {
      expect(mesmosBeneficios('SUBSTITUTO,  compete atacadista', 'COMPETE ATACADISTA, SUBSTITUTO')).toBe(true);
      expect(mesmosBeneficios('COMPETE ATACADISTA', 'COMPETE SETOR COML ATACADISTA')).toBe(false);
      expect(mesmosBeneficios(null, '')).toBe(true);
    });
  });
});
