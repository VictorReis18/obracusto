/*
 * Lê a planilha de controle de custos e monta a base usada pelo app.
 * Os dados podem vir de um arquivo .xlsx (importar) ou direto do Google Planilhas (montarBase,
 * chamado por google.js). Os itens cotados e os itens montados vêm de outra planilha do Google
 * (montarCotados e montarMontados).
 *
 * Abas usadas:
 *   BD_Estruturas  -> estrutura de cada produto (matérias-primas, quantidades e preços)
 *   Aux            -> descrição dos produtos (colunas Item / Descrição)
 *   IR_Produção    -> descrição dos produtos que não estão na Aux
 *
 * Funciona no navegador (window.ImportarPlanilha) e no Node (module.exports).
 */
(function (raiz) {
  'use strict';

  // Colunas usadas de cada aba, pelo nome do cabeçalho (sem acento e em minúsculas)
  const COLUNAS_USADAS = {
    bd_estruturas: ['grupo', 'produto', 'codigo', 'descricao', 'unidade', 'quantidade', 'data ultima compra', 'valor ultima compra', 'ipi'],
    aux: ['item', 'descricao'],
    ir_producao: ['item', 'descricao do item'],
  };

  // Agrupa variações de escrita que existem na planilha ("Fogão a Lenha", "Pit Smoker", "Lareiras ")
  const GRUPOS = {
    'acessorios': 'Acessórios',
    'calefatores': 'Calefatores',
    'churrasqueiras': 'Churrasqueiras',
    'fogao a lenha': 'Fogão a lenha',
    'fornos': 'Fornos',
    'insertos': 'Insertos',
    'lareira': 'Lareiras',
    'lareiras': 'Lareiras',
    'lareiras pellet': 'Lareiras pellet',
    'parrillas': 'Parrillas',
    'pit smoker': 'Pit Smoker',
    'pitsmoker': 'Pit Smoker',
    'revenda': 'Revenda',
  };

  function semAcento(s) {
    return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
  }

  function texto(v) {
    if (v == null) return '';
    return String(v).replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
  }

  function chave(v) {
    return semAcento(texto(v)).toLowerCase();
  }

  // 510243.0 -> "510243"; "002522.01" continua igual
  function codigo(v) {
    if (v == null) return '';
    if (typeof v === 'number') return String(v);
    const s = texto(v);
    return /^\d+\.0+$/.test(s) ? s.replace(/\.0+$/, '') : s;
  }

  function numero(v) {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    const s = texto(v).replace(/R\$\s*/, '');
    if (!s) return null;
    // "1.234,56" (formato brasileiro) ou "1234.56"
    const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
    return isFinite(n) ? n : null;
  }

  // Número de série do Excel (ou texto "DD/MM/AAAA") -> "AAAA-MM-DD". Zero (MAXIFS sem compra) vira vazio.
  function data(v) {
    if (typeof v === 'string') {
      const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v.trim());
      return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : '';
    }
    if (typeof v !== 'number' || v < 30000) return '';
    const d = new Date(Math.round((v - 25569) * 86400000));
    return d.toISOString().slice(0, 10);
  }

  function grupo(v) {
    const k = chave(v);
    return GRUPOS[k] || texto(v);
  }

  // Nome real de cada aba usada, a partir da lista de abas da planilha: { bd_estruturas: 'BD_Estruturas', ... }
  function abasUsadas(nomes) {
    const achadas = {};
    for (const alvo of Object.keys(COLUNAS_USADAS)) {
      const real = nomes.find(n => chave(n) === alvo);
      if (real) achadas[alvo] = real;
    }
    return achadas;
  }

  // Devolve { nomeNormalizado: índiceDaColuna } usando a primeira ocorrência de cada cabeçalho
  function colunas(cabecalho) {
    const mapa = {};
    (cabecalho || []).forEach((v, i) => {
      const k = chave(v);
      if (k && !(k in mapa)) mapa[k] = i;
    });
    return mapa;
  }

  function lerDescricoes(abas) {
    const desc = {};
    const fontes = [['aux', 'descricao'], ['ir_producao', 'descricao do item']];
    for (const [aba, colDesc] of fontes) {
      const ls = abas[aba];
      if (!ls || !ls.length) continue;
      const c = colunas(ls[0]);
      const ci = c['item'], cd = c[colDesc];
      if (ci == null || cd == null) continue;
      for (let i = 1; i < ls.length; i++) {
        const r = ls[i] || [];
        const sku = codigo(r[ci]);
        const d = texto(r[cd]);
        if (sku && d && !desc[sku]) desc[sku] = d;
      }
    }
    return desc;
  }

  /**
   * Monta a base a partir das linhas de cada aba.
   * @param abas { bd_estruturas: linhas[][], aux: linhas[][], ir_producao: linhas[][] } (a 1ª linha é o cabeçalho)
   * @param origem nome exibido no app (arquivo ou planilha do Google)
   */
  function montarBase(abas, origem) {
    const ls = abas.bd_estruturas;
    if (!ls || !ls.length) throw new Error('A planilha não tem a aba "BD_Estruturas".');

    const c = colunas(ls[0]);
    const col = {
      grupo: c['grupo'],
      produto: c['produto'],
      codigo: c['codigo'],
      descricao: c['descricao'],
      unidade: c['unidade'],
      quantidade: c['quantidade'],
      data: c['data ultima compra'],
      valor: c['valor ultima compra'],
      ipi: c['ipi'],
    };
    const faltando = ['produto', 'codigo', 'descricao', 'unidade', 'quantidade', 'valor']
      .filter(k => col[k] == null);
    if (faltando.length) {
      throw new Error('Colunas não encontradas na aba BD_Estruturas: ' + faltando.join(', '));
    }

    const descricoes = lerDescricoes(abas);
    const materiais = [];
    const idxMaterial = new Map();
    const produtos = {};
    let linhasLidas = 0;

    for (let i = 1; i < ls.length; i++) {
      const r = ls[i] || [];
      const sku = codigo(r[col.produto]);
      if (!sku) continue;
      const qtd = numero(r[col.quantidade]);
      const desc = texto(r[col.descricao]);
      const cod = codigo(r[col.codigo]);
      if (qtd == null && !desc && !cod) continue;

      const mat = [
        cod === '-' ? '' : cod,
        desc,
        texto(r[col.unidade]).toUpperCase(),
        numero(r[col.valor]) || 0,
        col.ipi != null ? numero(r[col.ipi]) || 0 : 0,
        col.data != null ? data(r[col.data]) : '',
      ];
      const k = mat.join('|');
      let im = idxMaterial.get(k);
      if (im == null) {
        im = materiais.length;
        materiais.push(mat);
        idxMaterial.set(k, im);
      }

      let p = produtos[sku];
      if (!p) {
        p = produtos[sku] = {
          d: descricoes[sku] || '',
          g: col.grupo != null ? grupo(r[col.grupo]) : '',
          e: [],
        };
      }
      p.e.push([im, qtd || 0]);
      linhasLidas++;
    }

    return {
      versao: 1,
      arquivo: origem || '',
      importadoEm: new Date().toISOString(),
      linhas: linhasLidas,
      materiais,
      produtos,
    };
  }

  // Linhas do topo da aba em que o cabeçalho é procurado
  const LINHAS_CABECALHO = 10;

  /**
   * Acha a linha do cabeçalho entre as primeiras linhas da aba: ele costuma estar na linha 1, mas pode
   * haver um título ou uma linha vazia acima. As linhas acima do cabeçalho são ignoradas.
   * @param montar(mapa) recebe o resultado de colunas() de uma linha e devolve as colunas achadas,
   *                     ou null se aquela linha não for o cabeçalho
   * @returns { i: índice da linha do cabeçalho, col } ou null
   */
  function acharCabecalho(linhas, montar) {
    for (let i = 0; i < Math.min(linhas.length, LINHAS_CABECALHO); i++) {
      const col = montar(colunas(linhas[i]));
      if (col) return { i, col };
    }
    return null;
  }

  /**
   * Monta a lista de itens cotados: itens pesquisados que ainda não têm compra na BD_Estruturas.
   * Vêm de outra planilha, com as colunas Descrição | Unidade | Valor da última análise | Data da última análise.
   * Se a mesma descrição aparecer mais de uma vez, vale a análise mais recente.
   * @param linhas linhas da aba (o cabeçalho fica numa das primeiras)
   * @returns [[descrição, unidade, valor, data 'AAAA-MM-DD'], ...]
   */
  function montarCotados(linhas) {
    if (!linhas || !linhas.length) return [];
    const cab = acharCabecalho(linhas, c => {
      // Pelo começo do nome, para aceitar "Valor da última análise", "Valor da ultima analise" etc.
      const achar = inicio => {
        const k = Object.keys(c).find(n => n.startsWith(inicio));
        return k == null ? null : c[k];
      };
      const col = { descricao: achar('descri'), unidade: achar('unid'), valor: achar('valor'), data: achar('data') };
      return col.descricao != null && col.valor != null ? col : null;
    });
    if (!cab) {
      throw new Error(`não achei o cabeçalho na planilha de cotações: as colunas "Descricao" e "Valor da ultima analise" precisam estar numa das ${LINHAS_CABECALHO} primeiras linhas da 1ª aba`);
    }
    const col = cab.col;

    const porDescricao = new Map();
    for (let i = cab.i + 1; i < linhas.length; i++) {
      const r = linhas[i] || [];
      const desc = texto(r[col.descricao]);
      if (!desc) continue;
      const item = [
        desc,
        col.unidade != null ? texto(r[col.unidade]).toUpperCase() || 'UN' : 'UN',
        numero(r[col.valor]) || 0,
        col.data != null ? data(r[col.data]) : '',
      ];
      const k = chave(desc);
      const antes = porDescricao.get(k);
      if (!antes || item[3] >= antes[3]) porDescricao.set(k, item);
    }
    return Array.from(porDescricao.values());
  }

  /**
   * Monta os itens montados: itens avulsos cuja composição o app salvou na aba "Estruturas" da planilha
   * de cotações (uma linha por matéria-prima ou item cotado: Item | Código | Descrição | Unidade |
   * Quantidade | Origem | Salvo em). Os preços não ficam lá: vêm das planilhas de custos e de cotações.
   * @param linhas linhas da aba (o cabeçalho fica numa das primeiras)
   * @returns [{ d: nome do item, e: [[origem 'mp' | 'cotado', código, descrição, unidade, qtd por unidade]] }]
   */
  function montarMontados(linhas) {
    if (!linhas || !linhas.length) return [];
    const cab = acharCabecalho(linhas, c => {
      const col = { item: c['item'], codigo: c['codigo'], descricao: c['descricao'], unidade: c['unidade'], qtd: c['quantidade'], origem: c['origem'] };
      return col.item != null && col.descricao != null && col.qtd != null ? col : null;
    });
    if (!cab) {
      throw new Error(`não achei o cabeçalho na aba Estruturas: as colunas "Item", "Descrição" e "Quantidade" precisam estar numa das ${LINHAS_CABECALHO} primeiras linhas`);
    }
    const col = cab.col;

    const porItem = new Map();
    for (let i = cab.i + 1; i < linhas.length; i++) {
      const r = linhas[i] || [];
      const item = texto(r[col.item]);
      const desc = texto(r[col.descricao]);
      if (!item || !desc) continue;
      const k = chave(item);
      if (!porItem.has(k)) porItem.set(k, { d: item, e: [] });
      porItem.get(k).e.push([
        col.origem != null && chave(r[col.origem]) === 'cotado' ? 'cotado' : 'mp',
        col.codigo != null ? codigo(r[col.codigo]) : '',
        desc,
        col.unidade != null ? texto(r[col.unidade]).toUpperCase() : '',
        numero(r[col.qtd]) || 0,
      ]);
    }
    return Array.from(porItem.values());
  }

  /**
   * Lê um arquivo .xlsx baixado da planilha.
   * @param XLSX     biblioteca SheetJS
   * @param conteudo ArrayBuffer / Buffer do arquivo .xlsx
   * @param nomeArquivo nome exibido no app
   */
  function importar(XLSX, conteudo, nomeArquivo) {
    const tipo = conteudo instanceof ArrayBuffer ? 'array' : 'buffer';
    // Primeiro só os nomes das abas, para depois ler apenas as três que interessam
    const nomes = XLSX.read(conteudo, { type: tipo, bookSheets: true }).SheetNames;
    const usadas = abasUsadas(nomes);
    const wb = XLSX.read(conteudo, {
      type: tipo,
      sheets: Object.values(usadas),
      dense: true,
      cellFormula: false,
      cellHTML: false,
      cellText: false,
    });
    const abas = {};
    for (const [alvo, real] of Object.entries(usadas)) {
      abas[alvo] = XLSX.utils.sheet_to_json(wb.Sheets[real], { header: 1, raw: true, defval: null, blankrows: false });
    }
    return montarBase(abas, nomeArquivo);
  }

  const api = { importar, montarBase, montarCotados, montarMontados, abasUsadas, colunas, chave, COLUNAS_USADAS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.ImportarPlanilha = api;
})(typeof window !== 'undefined' ? window : globalThis);
