/*
 * Lê a planilha de custos direto do Google Planilhas, com login Google.
 *
 * - Login: biblioteca oficial Google Identity Services (carregada de accounts.google.com).
 *   Para ler, o app pede só permissão de leitura de planilhas (spreadsheets.readonly). A permissão de
 *   edição (spreadsheets) é pedida só na hora de salvar a estrutura de um item montado.
 * - Leitura: Google Sheets API v4. Baixa só as colunas que o app usa (COLUNAS_USADAS em importar.js)
 *   e entrega para ImportarPlanilha.montarBase, o mesmo caminho do arquivo .xlsx.
 * - Itens cotados: outra planilha, lida por lerCotacoes e montada por ImportarPlanilha.montarCotados.
 *   A aba "Estruturas" dessa planilha guarda os itens montados (gravarEstrutura / montarMontados).
 *
 * O login só funciona com o app aberto por http://localhost:8765 (atalho "ObraCusto" ou "Abrir ObraCusto.bat"),
 * que é o endereço autorizado no projeto do Google Cloud.
 */
(function (raiz) {
  'use strict';

  const ESCOPO = 'https://www.googleapis.com/auth/spreadsheets.readonly';
  const ESCOPO_EDICAO = 'https://www.googleapis.com/auth/spreadsheets';
  const API = 'https://sheets.googleapis.com/v4/spreadsheets/';
  const GIS = 'https://accounts.google.com/gsi/client';

  const ABA_ESTRUTURAS = 'Estruturas';
  const CABECALHO_ESTRUTURAS = ['Item', 'Código', 'Descrição', 'Unidade', 'Quantidade', 'Origem', 'Salvo em'];

  let clienteToken = null;
  let clienteId = null;
  let token = null;
  const tokens = {}; // por escopo: { valor, expiraEm }
  let aoReceber = null;
  let aoFalhar = null;

  // Aceita o link inteiro da planilha ou só o ID
  function idDaPlanilha(linkOuId) {
    const s = String(linkOuId || '').trim();
    const m = /\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/.exec(s);
    return m ? m[1] : s;
  }

  function carregarGis() {
    if (raiz.google && raiz.google.accounts && raiz.google.accounts.oauth2) return Promise.resolve();
    return new Promise((ok, falha) => {
      const s = document.createElement('script');
      s.src = GIS;
      s.async = true;
      s.onload = () => ok();
      s.onerror = () => falha(new Error('não consegui carregar o login do Google (verifique a internet)'));
      document.head.appendChild(s);
    });
  }

  // escopo: ESCOPO (leitura, padrão) ou ESCOPO_EDICAO
  function pedirToken(id, escopo) {
    escopo = escopo || ESCOPO;
    const guardado = tokens[escopo];
    if (guardado && clienteId === id && Date.now() < guardado.expiraEm - 60000) {
      token = guardado.valor;
      return Promise.resolve(token);
    }
    if (!clienteToken || clienteId !== id) {
      clienteToken = raiz.google.accounts.oauth2.initTokenClient({
        client_id: id,
        scope: ESCOPO,
        callback: r => aoReceber && aoReceber(r),
        error_callback: e => aoFalhar && aoFalhar(e),
      });
      clienteId = id;
      esquecerTokens();
    }
    const qual = escopo === ESCOPO_EDICAO ? 'edição' : 'leitura';
    return new Promise((ok, falha) => {
      aoReceber = r => {
        if (r.error) {
          falha(new Error(r.error === 'access_denied' ? `a permissão de ${qual} não foi concedida` : (r.error_description || r.error)));
          return;
        }
        // Na tela de permissões a pessoa pode desmarcar uma delas
        if (!raiz.google.accounts.oauth2.hasGrantedAllScopes(r, escopo)) {
          falha(new Error(`a permissão de ${qual} das planilhas não foi marcada na tela do Google`));
          return;
        }
        const novo = { valor: r.access_token, expiraEm: Date.now() + (Number(r.expires_in) || 3600) * 1000 };
        tokens[escopo] = novo;
        if (escopo === ESCOPO_EDICAO) tokens[ESCOPO] = novo; // quem pode editar também pode ler
        token = novo.valor;
        ok(token);
      };
      aoFalhar = e => {
        const tipo = e && e.type;
        falha(new Error(
          tipo === 'popup_closed' ? 'a janela de login do Google foi fechada antes de terminar'
            : tipo === 'popup_failed_to_open' ? 'o navegador bloqueou a janela de login do Google; permita pop-ups para localhost:8765'
              : (e && (e.message || tipo)) || 'falha no login do Google'));
      };
      clienteToken.requestAccessToken(escopo === ESCOPO ? undefined : { scope: escopo });
    });
  }

  function esquecerTokens() {
    token = null;
    for (const k of Object.keys(tokens)) delete tokens[k];
  }

  // envio: { method, body } para gravar; sem ele, faz GET
  async function chamar(url, envio) {
    const r = await fetch(url, {
      method: (envio && envio.method) || 'GET',
      headers: Object.assign({ Authorization: 'Bearer ' + token }, envio ? { 'Content-Type': 'application/json' } : {}),
      body: envio ? JSON.stringify(envio.body) : undefined,
    });
    if (r.ok) return r.json();
    let msg = '';
    try {
      const j = await r.json();
      msg = (j.error && j.error.message) || '';
    } catch (e) { /* resposta sem JSON */ }
    if (r.status === 401) {
      esquecerTokens();
      throw new Error('o login expirou; clique de novo para entrar');
    }
    if (r.status === 403) {
      throw new Error('acesso negado. Confira se entrou com a conta que tem acesso à planilha e se a Google Sheets API está ativada no projeto do Google Cloud. ' + msg);
    }
    if (r.status === 404) throw new Error('planilha não encontrada; confira o link nas configurações');
    throw new Error(`erro ${r.status} do Google. ${msg}`);
  }

  // Índice da coluna (0 = A) -> letra(s) da coluna
  function letra(n) {
    let s = '';
    for (n += 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
  }

  const aspas = nome => "'" + nome.replace(/'/g, "''") + "'";

  /**
   * Faz login (se preciso) e lê a planilha.
   * @param opcoes { clientId, planilha (link ou ID), importador (ImportarPlanilha), aoAndar(texto) }
   * @returns base no mesmo formato de ImportarPlanilha.importar
   */
  async function ler(opcoes) {
    const importador = opcoes.importador;
    const andar = opcoes.aoAndar || (() => {});
    const id = idDaPlanilha(opcoes.planilha);
    if (!opcoes.clientId) throw new Error('falta o ID do cliente OAuth na configuração do Google');
    if (!id) throw new Error('falta o link da planilha na configuração do Google');

    await carregarGis();
    andar('Aguardando o login no Google…');
    await pedirToken(opcoes.clientId);

    andar('Lendo a lista de abas…');
    const url = API + encodeURIComponent(id);
    const info = await chamar(url + '?fields=properties.title,sheets.properties.title');
    const usadas = importador.abasUsadas(info.sheets.map(s => s.properties.title));
    if (!usadas.bd_estruturas) throw new Error('a planilha não tem a aba "BD_Estruturas"');

    // 1º os cabeçalhos, para saber em que coluna está cada informação
    const alvos = Object.keys(usadas);
    const cab = await chamar(url + '/values:batchGet?' +
      alvos.map(a => 'ranges=' + encodeURIComponent(aspas(usadas[a]) + '!1:1')).join('&'));
    const pedidos = [];
    alvos.forEach((alvo, i) => {
      const cabecalho = ((cab.valueRanges[i] || {}).values || [[]])[0];
      const mapa = importador.colunas(cabecalho);
      for (const nomeCol of importador.COLUNAS_USADAS[alvo]) {
        if (mapa[nomeCol] != null) pedidos.push({ alvo, letra: letra(mapa[nomeCol]) });
      }
    });

    // 2º só as colunas usadas, com os valores sem formatação (números e datas como número)
    andar('Baixando estruturas e preços…');
    const dados = await chamar(url + '/values:batchGet?majorDimension=COLUMNS&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER&' +
      pedidos.map(p => 'ranges=' + encodeURIComponent(`${aspas(usadas[p.alvo])}!${p.letra}:${p.letra}`)).join('&'));

    // Remonta as linhas de cada aba só com as colunas baixadas (o cabeçalho continua na 1ª linha)
    const abas = {};
    for (const alvo of alvos) {
      const cols = [];
      pedidos.forEach((p, i) => {
        if (p.alvo === alvo) cols.push((((dados.valueRanges[i] || {}).values) || [[]])[0] || []);
      });
      const total = Math.max(0, ...cols.map(c => c.length));
      const linhas = new Array(total);
      for (let r = 0; r < total; r++) linhas[r] = cols.map(c => (c[r] === '' || c[r] === undefined ? null : c[r]));
      abas[alvo] = linhas;
    }

    andar('Montando a base…');
    return importador.montarBase(abas, 'Google Planilhas: ' + ((info.properties && info.properties.title) || id));
  }

  /**
   * Lê a planilha de itens cotados: a 1ª aba (fora a "Estruturas") com os itens cotados e a aba
   * "Estruturas" com os itens montados, se existir. Usa o mesmo login da planilha de custos.
   * @param opcoes { clientId, planilha (link ou ID), importador (ImportarPlanilha), aoAndar(texto) }
   * @returns { cotados, montados } nos formatos de ImportarPlanilha.montarCotados e montarMontados
   */
  async function lerCotacoes(opcoes) {
    const importador = opcoes.importador;
    const id = idDaPlanilha(opcoes.planilha);
    if (!id) throw new Error('falta o link da planilha de cotações na configuração do Google');

    await carregarGis();
    await pedirToken(opcoes.clientId);

    (opcoes.aoAndar || (() => {}))('Baixando os itens cotados…');
    const url = API + encodeURIComponent(id);
    const info = await chamar(url + '?fields=sheets.properties.title');
    const titulos = info.sheets.map(s => s.properties.title);
    const abaEstruturas = titulos.find(t => importador.chave(t) === importador.chave(ABA_ESTRUTURAS));
    const abaCotados = titulos.find(t => t !== abaEstruturas);
    const abas = [abaCotados, abaEstruturas].filter(Boolean);
    if (!abas.length) return { cotados: [], montados: [] };
    const dados = await chamar(url + '/values:batchGet?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER&' +
      abas.map(a => 'ranges=' + encodeURIComponent(aspas(a))).join('&'));
    const valores = aba => (dados.valueRanges[abas.indexOf(aba)] || {}).values || [];
    return {
      cotados: abaCotados ? importador.montarCotados(valores(abaCotados)) : [],
      montados: abaEstruturas ? importador.montarMontados(valores(abaEstruturas)) : [],
    };
  }

  /**
   * Grava a estrutura de um item montado na aba "Estruturas" da planilha de cotações (cria a aba se
   * não existir). Se já houver um item com o mesmo nome, as linhas dele são trocadas pelas novas.
   * Pede a permissão de edição de planilhas só nesta hora.
   * @param opcoes {
   *   clientId, planilha (link ou ID), importador (ImportarPlanilha), aoAndar(texto),
   *   item: nome do item, linhas: [[item, código, descrição, unidade, quantidade, origem, salvo em]],
   *   confirmarTroca(qtdLinhas): devolve false para desistir quando o item já existe na planilha
   * }
   * @returns false se desistiu na confirmação; true se gravou
   */
  async function gravarEstrutura(opcoes) {
    const importador = opcoes.importador;
    const andar = opcoes.aoAndar || (() => {});
    const id = idDaPlanilha(opcoes.planilha);
    if (!id) throw new Error('falta o link da planilha de cotações na configuração do Google');

    await carregarGis();
    andar('Aguardando a permissão para editar a planilha…');
    await pedirToken(opcoes.clientId, ESCOPO_EDICAO);

    const url = API + encodeURIComponent(id);
    const info = await chamar(url + '?fields=sheets.properties(sheetId,title)');
    let aba = info.sheets.map(s => s.properties).find(p => importador.chave(p.title) === importador.chave(ABA_ESTRUTURAS));
    if (!aba) {
      andar('Criando a aba Estruturas…');
      const criada = await chamar(url + ':batchUpdate', {
        method: 'POST',
        body: { requests: [{ addSheet: { properties: { title: ABA_ESTRUTURAS } } }] },
      });
      aba = criada.replies[0].addSheet.properties;
      await chamar(url + '/values/' + encodeURIComponent(aspas(aba.title) + '!A1') + '?valueInputOption=RAW', {
        method: 'PUT',
        body: { values: [CABECALHO_ESTRUTURAS] },
      });
    }

    // Linhas que já são deste item (a 1ª linha da aba é o cabeçalho)
    const colunaA = await chamar(url + '/values/' + encodeURIComponent(aspas(aba.title) + '!A:A'));
    const alvo = importador.chave(opcoes.item);
    const doItem = [];
    (colunaA.values || []).forEach((v, i) => { if (i > 0 && importador.chave(v[0]) === alvo) doItem.push(i); });
    if (doItem.length) {
      if (opcoes.confirmarTroca && !opcoes.confirmarTroca(doItem.length)) return false;
      andar('Trocando a estrutura antiga…');
      // De baixo para cima, para os números das linhas de cima não mudarem
      await chamar(url + ':batchUpdate', {
        method: 'POST',
        body: {
          requests: doItem.reverse().map(i => ({
            deleteDimension: { range: { sheetId: aba.sheetId, dimension: 'ROWS', startIndex: i, endIndex: i + 1 } },
          })),
        },
      });
    }

    andar('Gravando a estrutura…');
    // RAW: códigos como "002522.01" ficam como texto, sem virar número
    await chamar(url + '/values/' + encodeURIComponent(aspas(aba.title) + '!A:G') +
      ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS', {
      method: 'POST',
      body: { values: opcoes.linhas },
    });
    return true;
  }

  raiz.PlanilhaGoogle = { ler, lerCotacoes, gravarEstrutura, idDaPlanilha, carregarGis };
})(window);
