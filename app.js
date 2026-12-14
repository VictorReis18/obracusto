/*
 * ObraCusto — custeio (uso interno): levanta o custo que depois serve de base para o orçamento ao cliente.
 * Cada produto da aba BD_Estruturas tem a lista de matérias-primas que usa. O custeio soma
 * essas matérias-primas (quantidade × valor da última compra) para chegar no custo, e aplica
 * um markup para sugerir um preço de referência.
 *
 * No código, cada custeio é chamado de "orçamento" (orcs / atual), como nos dados já salvos.
 *
 * Onde os custeios ficam:
 *   - com o Firebase configurado (nuvem.js): na nuvem, compartilhados em tempo real com quem está na lista de acesso;
 *   - sem ele: só neste navegador (localStorage).
 * A base de preços e as preferências ficam sempre neste navegador.
 */
(function () {
  'use strict';

  const CHAVES = {
    orcs: 'orc.v1.orcamentos',
    config: 'orc.v1.config',
    base: 'orc.v1.base',
  };

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));

  // ============================================================
  // Utilidades
  // ============================================================

  function ler(chave, padrao) {
    try {
      const s = localStorage.getItem(chave);
      return s ? JSON.parse(s) : padrao;
    } catch (e) {
      return padrao;
    }
  }

  function gravar(chave, valor) {
    try {
      localStorage.setItem(chave, JSON.stringify(valor));
      return true;
    } catch (e) {
      avisar('Não foi possível salvar neste navegador: ' + e.message, 'erro');
      return false;
    }
  }

  const fmtMoeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const fmtQtd = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 4 });
  const fmt2 = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtPct = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 });
  const fmtIpi = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 2 });

  const moeda = v => fmtMoeda.format(v || 0);
  const qtdFmt = v => fmtQtd.format(v || 0);

  function dataBR(iso) {
    if (!iso) return '—';
    const [a, m, d] = String(iso).slice(0, 10).split('-');
    return `${d}/${m}/${a}`;
  }

  function hoje() {
    const d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  }

  // Aceita "1.234,56", "1234,56", "1234.56" e "1.500" (milhar)
  function numero(s) {
    if (typeof s === 'number') return isFinite(s) ? s : null;
    s = String(s == null ? '' : s).trim().replace(/\s|R\$|%|×|x/gi, '');
    if (!s) return null;
    let n;
    if (s.includes(',')) n = Number(s.replace(/\./g, '').replace(',', '.'));
    else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) n = Number(s.replace(/\./g, ''));
    else n = Number(s);
    return isFinite(n) ? n : null;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  function normal(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }

  function novoId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  // Na nuvem, um custeio novo só recebe número quando é salvo pela primeira vez (n = null até lá)
  const numOrc = n => (n == null ? '—' : String(n).padStart(4, '0'));

  // Custeio criado e nunca preenchido
  const vazio = o => !(o.itens.length || o.cliente || o.obra || o.contato || o.obs);

  function dataHora(iso) {
    const d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  function avisar(msg, tipo) {
    const el = document.createElement('div');
    el.className = 'aviso' + (tipo ? ' ' + tipo : '');
    el.textContent = msg;
    const caixa = $('#avisos');
    while (caixa.children.length >= 2) caixa.firstElementChild.remove();
    caixa.appendChild(el);
    setTimeout(() => el.remove(), tipo === 'erro' ? 7000 : 3200);
  }

  function baixar(nome, conteudo, tipo) {
    const blob = conteudo instanceof Blob ? conteudo : new Blob([conteudo], { type: tipo });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = nome;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // ============================================================
  // Base de preços (vem do dados.js ou de uma planilha carregada no app)
  // ============================================================

  let base;
  let baseCarregadaNoApp = false; // true quando a base veio de uma planilha carregada pelo botão
  let indiceProdutos = [];
  let indiceMps = [];
  let indiceCotados = [];
  let indiceMontados = [];

  function carregarBase() {
    const padrao = window.BASE_PADRAO;
    const salva = ler(CHAVES.base, null);
    baseCarregadaNoApp = !!(salva && salva.produtos && (!padrao || salva.importadoEm > padrao.importadoEm));
    if (baseCarregadaNoApp) return salva;
    return padrao || { produtos: {}, materiais: [], arquivo: '', importadoEm: '' };
  }

  // Linha de estrutura: [código, descrição, unidade, qtd por unidade, valor unit., IPI, data última compra]
  function estruturaDe(sku) {
    const p = base.produtos[sku];
    if (!p) return [];
    return p.e.map(([im, q]) => {
      const m = base.materiais[im];
      return [m[0], m[1], m[2], q, m[3], m[4], m[5]];
    });
  }

  function custoEstrutura(estr) {
    let sem = 0, com = 0, semPreco = 0;
    for (const r of estr) {
      const v = r[3] * r[4];
      sem += v;
      com += v * (1 + (r[5] || 0));
      if (!r[4]) semPreco++;
    }
    return { sem, com, semPreco };
  }

  function montarIndice() {
    indiceProdutos = Object.keys(base.produtos).map(sku => {
      const p = base.produtos[sku];
      return {
        tipo: 'produto',
        codigo: sku,
        descricao: p.d,
        grupo: p.g,
        n: p.e.length,
        custo: custoEstrutura(estruturaDe(sku)),
        busca: normal(sku + ' ' + p.d + ' ' + p.g),
        cod: normal(sku),
      };
    });

    // Uma entrada por matéria-prima, com o preço da compra mais recente
    const mps = new Map();
    for (const m of base.materiais) {
      const k = m[0] || m[1];
      if (!k) continue;
      const atualM = mps.get(k);
      if (!atualM || (m[5] || '') > (atualM[5] || '')) mps.set(k, m);
    }
    indiceMps = Array.from(mps.values()).map(m => ({
      tipo: 'mp',
      codigo: m[0],
      descricao: m[1],
      un: m[2],
      preco: m[3],
      ipi: m[4],
      data: m[5],
      busca: normal(m[0] + ' ' + m[1]),
      cod: normal(m[0]),
    }));

    // Itens pesquisados que ainda não têm compra na planilha de custos (planilha de cotações)
    indiceCotados = (base.cotados || []).map(([descricao, un, preco, data]) => ({
      tipo: 'cotado',
      codigo: '',
      descricao,
      un,
      preco,
      ipi: 0,
      data,
      busca: normal(descricao),
      cod: '',
    }));

    // Itens avulsos montados e salvos na aba Estruturas da planilha de cotações, com os preços atuais das peças
    indiceMontados = (base.montados || []).map(m => {
      const estrutura = m.e.map(([tipo, cod, desc, un, qtd]) => {
        const achado = acharComponente([cod, desc, un, qtd, 0, 0, '', tipo]);
        return achado
          ? [achado.codigo, achado.descricao, achado.un, qtd, achado.preco, achado.ipi || 0, achado.data, tipo]
          : [cod, desc, un, qtd, 0, 0, '', tipo];
      });
      return {
        tipo: 'montado',
        codigo: '',
        descricao: m.d,
        estrutura,
        n: estrutura.length,
        custo: custoEstrutura(estrutura),
        busca: normal(m.d),
        cod: '',
      };
    });
  }

  function buscar(texto) {
    const q = normal(texto).trim();
    if (!q) return [];
    const termos = q.split(/\s+/);
    const pontuar = r => (r.cod === q ? 0 : r.cod.startsWith(q) ? 1 : 2);
    const filtrar = lista => lista
      .filter(r => termos.every(t => r.busca.includes(t)))
      .sort((a, b) => pontuar(a) - pontuar(b) || a.codigo.localeCompare(b.codigo, 'pt-BR', { numeric: true }));
    return filtrar(indiceProdutos).concat(filtrar(indiceMontados), filtrar(indiceMps), filtrar(indiceCotados));
  }

  // ============================================================
  // Orçamentos
  // ============================================================

  // Acesso ao Google gravado no app, para ninguém precisar configurar.
  // O ID do cliente não é segredo: o Google só aceita login vindo das origens autorizadas no Google Cloud.
  const GOOGLE_PADRAO = {
    googlePlanilha: 'https://docs.google.com/spreadsheets/d/1iG6U_Lq6tEuBozfaeMONddmkuN7h6BA2e645gdRrBBY/edit',
    googleCotacoes: 'https://docs.google.com/spreadsheets/d/1L-9XumZDNIIBqZYd6w7dymnYtLqnfLdBKAQP5zKXo2Q/edit',
    googleClientId: '770239984969-rqjgh1c2frtst0qgm324u2fekgb2u50j.apps.googleusercontent.com',
  };

  // Custeios compartilhados na nuvem (Firebase), quando o nuvem.js está configurado
  const nuvem = !!(window.Nuvem && window.Nuvem.configurada);

  let orcs = nuvem ? [] : ler(CHAVES.orcs, []);
  let config = Object.assign({
    proximoNumero: 1,
    markupPadrao: 1,
    baseCustoPadrao: 'sem',
    ...GOOGLE_PADRAO,
    ultimoId: null,
  }, ler(CHAVES.config, {}));
  // Campo deixado vazio numa configuração salva antes volta para o valor gravado no app
  for (const k of Object.keys(GOOGLE_PADRAO)) {
    if (!String(config[k] || '').trim()) config[k] = GOOGLE_PADRAO[k];
  }
  // Campo apagado nesta sessão: usa o valor gravado no app
  const configGoogle = k => config[k].trim() || GOOGLE_PADRAO[k];

  let atual = null;
  const expandidos = new Set();
  let vista = 'itens';

  function salvarConfig() {
    gravar(CHAVES.config, config);
  }

  let timerSalvar = null;
  function salvar() {
    if (atual) {
      atual.atualizadoEm = new Date().toISOString();
      if (nuvem) sujos.add(atual.id);
    }
    $('#statusSalvo').textContent = 'Salvando…';
    clearTimeout(timerSalvar);
    timerSalvar = setTimeout(salvarAgora, nuvem ? 700 : 300);
  }
  function salvarAgora() {
    clearTimeout(timerSalvar);
    timerSalvar = null;
    if (nuvem) enviarSujos();
    else if (gravar(CHAVES.orcs, orcs)) $('#statusSalvo').textContent = 'Salvo neste computador';
  }
  window.addEventListener('beforeunload', e => {
    if (timerSalvar) salvarAgora();
    // Na nuvem: avisa se ainda há mudança que não saiu deste computador
    if (nuvem && usuario && (sujos.size || (enviando && navigator.onLine))) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // ============================================================
  // Nuvem (Firebase): custeios compartilhados com a equipe
  // ============================================================
  // Cada mudança marca o custeio como "sujo"; salvarAgora envia os sujos. O que chega de outras pessoas
  // entra em receberCusteios. Se duas pessoas mexem no mesmo custeio ao mesmo tempo, vale quem salvou por último.

  let usuario = null;               // { uid, email, nome } de quem entrou
  let carregou = false;             // já recebeu a primeira lista de custeios da nuvem
  const sujos = new Set();          // ids com mudança ainda não enviada
  const minhasRevs = new Set();     // versões gravadas por este navegador (a confirmação delas não é mudança de outra pessoa)
  const autores = new Map();        // id → { email, nome } de quem salvou por último
  const numerando = new Set();      // ids esperando número
  let enviando = 0;                 // gravações que o servidor ainda não confirmou
  let presencas = [];               // quem mais está com o app aberto, e em qual custeio
  let avisoLocaisFechado = false;
  const PRESENCA_INTERVALO = 2 * 60000;
  const PRESENCA_VALIDADE = 5 * 60000 + 30000;

  const maiorNumero = () => Math.max(0, ...orcs.map(o => o.numero || 0));
  const nomeDe = p => (p && (p.nome || p.email)) || 'Outra pessoa';

  function statusNuvem() {
    if (sujos.size || timerSalvar) return 'Salvando…';
    if (enviando) return navigator.onLine ? 'Enviando…' : 'Sem internet: guardado neste computador, vai para a nuvem quando a conexão voltar';
    return 'Salvo na nuvem';
  }
  const mostrarStatus = () => { $('#statusSalvo').textContent = nuvem ? statusNuvem() : 'Salvo neste computador'; };

  function enviarSujos() {
    if (!usuario) return;
    for (const id of Array.from(sujos)) {
      const o = orcs.find(x => x.id === id);
      if (!o) { sujos.delete(id); continue; }
      // Custeio novo: primeiro pega o número, depois grava (numerar grava no fim)
      if (o.numero == null && navigator.onLine) { numerar(id); continue; }
      sujos.delete(id);
      gravarNaNuvem(o);
    }
    mostrarStatus();
  }

  function gravarNaNuvem(o) {
    const rev = novoId();
    minhasRevs.add(rev);
    autores.set(o.id, { email: usuario.email, nome: usuario.nome });
    enviando++;
    window.Nuvem.salvarCusteio(o, rev)
      .catch(e => avisar(`Não consegui salvar o custeio nº ${numOrc(o.numero)} na nuvem: ${window.Nuvem.explicar(e)}`, 'erro'))
      .finally(() => { enviando--; mostrarStatus(); });
  }

  async function numerar(id) {
    if (numerando.has(id)) return;
    numerando.add(id);
    let n = null;
    try {
      n = await window.Nuvem.reservarNumero(maiorNumero() + 1);
    } catch (e) {
      // Sem conexão: grava sem número agora e tenta de novo na próxima mudança
    }
    numerando.delete(id);
    const o = orcs.find(x => x.id === id);
    if (!o || !usuario) return;
    if (n != null && o.numero == null) o.numero = n;
    sujos.delete(id);
    gravarNaNuvem(o);
    if (o === atual) renderTitulo();
    if (!$('#tela-lista').hidden) renderLista();
    mostrarStatus();
  }

  // Mudanças que chegam da nuvem (de outras pessoas, de outra aba ou, na primeira vez, a lista toda)
  function receberCusteios(mudancas) {
    let atualMudouPor = null;
    let atualSumiu = false;
    for (const m of mudancas) {
      if (m.tipo !== 'removed' && m.por) autores.set(m.id, m.por);
      if (m.local) continue; // o que este navegador acabou de gravar
      const i = orcs.findIndex(o => o.id === m.id);
      if (m.tipo === 'removed') {
        if (i >= 0) {
          if (orcs[i] === atual) atualSumiu = true;
          orcs.splice(i, 1);
        }
        sujos.delete(m.id);
        autores.delete(m.id);
        continue;
      }
      if (!m.dados || minhasRevs.has(m.rev)) continue; // gravação deste navegador, confirmada
      if (i < 0) { orcs.push(m.dados); continue; }
      if (sujos.has(m.id)) {
        // Mudança feita aqui e ainda não enviada: ela vai por cima da outra
        if (orcs[i] === atual && carregou) avisar(`${nomeDe(m.por)} também alterou este custeio agora há pouco. Ficou valendo a sua versão.`, 'erro');
        continue;
      }
      if (orcs[i] === atual) { atual = m.dados; atualMudouPor = m.por; }
      orcs[i] = m.dados;
    }

    if (!carregou) {
      carregou = true;
      $('#portao').hidden = true;
      abrirInicial();
      return;
    }
    if (atualSumiu) {
      avisar('O custeio que estava aberto foi excluído por outra pessoa.', 'erro');
      abrir(maisRecente() || criarOrcamento());
    } else if (atualMudouPor) {
      redesenharMantendoFoco();
      avisar(`Custeio atualizado por ${nomeDe(atualMudouPor)}.`);
    }
    if (!$('#tela-lista').hidden) renderLista();
    renderEquipe();
  }

  const maisRecente = () => orcs.slice().sort((a, b) => (b.atualizadoEm || '').localeCompare(a.atualizadoEm || ''))[0];

  // Redesenha o custeio aberto sem tirar o cursor do campo em que a pessoa está
  function redesenharMantendoFoco() {
    const el = document.activeElement;
    let seletor = null, ini = null, fim = null;
    if (el && el.closest && el.closest('#vistaItens')) {
      const det = el.closest('tr[data-detalhe]');
      const comp = el.closest('tr[data-comp]');
      const tr = el.closest('tr[data-id]');
      const linha = det ? `tr[data-detalhe="${det.dataset.detalhe}"]${comp ? ` tr[data-comp="${comp.dataset.comp}"]` : ''}`
        : tr ? `tr[data-id="${tr.dataset.id}"]` : null;
      const proprio = el.dataset.edita ? `[data-edita="${el.dataset.edita}"]`
        : el.dataset.editaComp ? `[data-edita-comp="${el.dataset.editaComp}"]`
        : el.classList.contains('campo-busca') ? '.campo-busca'
        : el.classList.contains('campo-qtd-comp') ? '.campo-qtd-comp' : null;
      if (linha && proprio) seletor = `#vistaItens ${linha} ${proprio}`;
      try { ini = el.selectionStart; fim = el.selectionEnd; } catch (e) { /* campo sem cursor */ }
    }
    renderEditor();
    const novo = seletor && $(seletor);
    if (novo) {
      novo.focus();
      try { if (ini != null) novo.setSelectionRange(ini, fim); } catch (e) { /* campo sem cursor */ }
    }
  }

  // Quem mais está com este custeio aberto agora (fora a própria pessoa)
  function outrosNoCusteio(id) {
    const agora = Date.now();
    const nomes = presencas.filter(p => p.custeio === id && agora - p.em < PRESENCA_VALIDADE).map(nomeDe);
    return Array.from(new Set(nomes));
  }

  function avisarPresenca() {
    if (!nuvem || !usuario || document.visibilityState !== 'visible') return;
    window.Nuvem.marcarPresenca(atual ? atual.id : null).catch(() => {});
  }

  function renderEquipe() {
    const el = $('#infoEquipe');
    if (!nuvem || !usuario || !atual) { el.hidden = true; return; }
    const partes = [];
    const outros = outrosNoCusteio(atual.id);
    if (outros.length) partes.push(`<span class="aberto-por">Aberto agora também por ${esc(outros.join(', '))}</span>`);
    const autor = autores.get(atual.id);
    if (autor && autor.email !== usuario.email) {
      partes.push(`Última alteração por ${esc(nomeDe(autor))}${atual.atualizadoEm ? ' em ' + dataHora(atual.atualizadoEm) : ''}`);
    }
    el.innerHTML = partes.join(' · ');
    el.hidden = !partes.length;
  }

  function renderUsuario() {
    $('#usuario').hidden = !usuario;
    $('#usuarioNome').textContent = usuario ? usuario.nome : '';
    $('#usuarioNome').title = usuario ? usuario.email : '';
  }

  function mostrarPortao(texto, botoes) {
    botoes = botoes || {};
    $('#portao').hidden = false;
    $('#portaoTexto').textContent = texto;
    $('#btnEntrar').hidden = !botoes.entrar;
    $('#btnTrocarConta').hidden = !botoes.trocar;
  }

  // Envia custeios (deste computador ou de uma cópia .json) para a nuvem.
  // Já existe lá: fica a versão alterada por último. Número que já é de outro custeio: recebe um número novo.
  async function enviarParaNuvem(lista) {
    if (!navigator.onLine) throw new Error('sem conexão com a internet');
    const usados = new Set(orcs.map(o => o.numero).filter(n => n != null));
    const r = { novos: 0, atualizados: 0, iguais: 0, renumerados: [] };
    for (const orig of lista) {
      if (!orig || !orig.id || !Array.isArray(orig.itens) || vazio(orig)) continue;
      const o = JSON.parse(JSON.stringify(orig));
      const i = orcs.findIndex(x => x.id === o.id);
      if (i >= 0) {
        const existente = orcs[i];
        if ((o.atualizadoEm || '') <= (existente.atualizadoEm || '')) { r.iguais++; continue; }
        o.numero = existente.numero;
        orcs[i] = o;
        if (existente === atual) atual = o;
        r.atualizados++;
      } else {
        if (o.numero == null || usados.has(o.numero)) {
          const antigo = o.numero;
          o.numero = await window.Nuvem.reservarNumero(maiorNumero() + 1);
          if (antigo != null) r.renumerados.push(`${numOrc(antigo)} → ${numOrc(o.numero)}`);
        }
        usados.add(o.numero);
        orcs.push(o);
        r.novos++;
      }
      gravarNaNuvem(o);
    }
    if (r.novos) await window.Nuvem.ajustarContador(maiorNumero() + 1);
    return r;
  }

  const textoEnvio = r => [
    `${r.novos} novo(s)`,
    r.atualizados ? `${r.atualizados} atualizado(s)` : '',
    r.iguais ? `${r.iguais} já estava(m) na nuvem` : '',
  ].filter(Boolean).join(', ') + '.' + (r.renumerados.length ? ` Número já usado na nuvem, trocado: ${r.renumerados.join(', ')}.` : '');

  // Custeios de antes do compartilhamento, que só existem neste navegador
  const custeiosLocais = () => ler(CHAVES.orcs, []).filter(o => o && Array.isArray(o.itens) && !vazio(o) && !orcs.some(x => x.id === o.id));

  function renderAvisoLocais() {
    const el = $('#avisoLocais');
    const n = nuvem && usuario && carregou && !avisoLocaisFechado ? custeiosLocais().length : 0;
    el.hidden = !n;
    if (!n) return;
    el.innerHTML = `<span>Este computador tem <strong>${n} custeio(s)</strong> de antes do compartilhamento, que só existem aqui.
      Envie para a nuvem para a equipe ver.</span>
      <span class="linha-botoes">
        <button type="button" class="btn pequeno primario" data-acao="enviarLocais">Enviar para a nuvem</button>
        <button type="button" class="btn pequeno" data-acao="fecharLocais">Agora não</button>
      </span>`;
  }

  async function enviarLocais(botao) {
    botao.disabled = true;
    try {
      const r = await enviarParaNuvem(custeiosLocais());
      // Guarda os originais à parte (por segurança) e tira da lista deste navegador, para não oferecer de novo
      try {
        localStorage.setItem(CHAVES.orcs + '.enviados', localStorage.getItem(CHAVES.orcs) || '[]');
        localStorage.removeItem(CHAVES.orcs);
      } catch (e) { /* sem acesso ao armazenamento */ }
      avisar('Custeios enviados para a nuvem: ' + textoEnvio(r), 'ok');
      renderAvisoLocais();
      if (!$('#tela-lista').hidden) renderLista();
    } catch (e) {
      avisar('Não consegui enviar: ' + window.Nuvem.explicar(e), 'erro');
      botao.disabled = false;
    }
  }

  // ---------- cadastro de itens cotados e montados (na nuvem, no lugar da planilha de cotações) ----------
  // Cada item é um documento cujo ID sai do nome: o mesmo nome (sem diferença de acento, maiúscula ou espaços)
  // é sempre o mesmo item. Os itens entram em base.cotados / base.montados, no mesmo formato que vinha da planilha.

  const cadastro = { cotados: new Map(), montados: new Map(), carregado: false, erro: '' };
  const montadosAbertos = new Set();
  let dialogoCotado = null; // { idAntigo, aoSalvar, voltar } enquanto a janela de item cotado está aberta

  const idItem = nome => normal(nome).replace(/\s+/g, ' ').trim().replace(/\//g, '|').slice(0, 500);
  const quandoFoi = t => (t && typeof t.toDate === 'function' ? t.toDate().toLocaleDateString('pt-BR') : '');

  function explicarCadastro(e) {
    if (e && e.code === 'permission-denied') {
      return 'o banco recusou. Confira se as regras novas (arquivo firestore.rules) foram publicadas no console do Firebase, em Firestore Database → Regras';
    }
    return window.Nuvem.explicar(e);
  }

  // Passa os itens do cadastro para a base de preços (busca, custos dos montados, aviso de preço mudado)
  function aplicarCadastro() {
    const porNome = (a, b) => String(a.descricao).localeCompare(String(b.descricao), 'pt-BR');
    base.cotados = Array.from(cadastro.cotados.values()).sort(porNome)
      .map(c => [c.descricao, c.un || 'UN', Number(c.preco) || 0, c.data || '']);
    base.montados = Array.from(cadastro.montados.values()).sort(porNome).map(m => ({
      d: m.descricao,
      e: (m.pecas || []).map(p => [p.tipo === 'cotado' ? 'cotado' : 'mp', p.cod || '', p.desc || '', p.un || '', Number(p.qtd) || 0]),
    }));
    montarIndice();
    if (!$('#tela-cadastro').hidden) renderCadastro();
    if (!$('#tela-base').hidden) renderBase();
    if (atual) renderAvisoPrecos();
  }

  function ouvirCadastro() {
    const erro = e => {
      cadastro.erro = 'Não consegui ler os itens cadastrados: ' + explicarCadastro(e) + '.';
      if (!$('#tela-cadastro').hidden) renderCadastro();
    };
    const parar = [
      window.Nuvem.ouvirItens('cotados', lista => {
        cadastro.cotados = new Map(lista.map(x => [x.id, x]));
        cadastro.carregado = true;
        cadastro.erro = '';
        aplicarCadastro();
      }, erro),
      window.Nuvem.ouvirItens('montados', lista => {
        cadastro.montados = new Map(lista.map(x => [x.id, x]));
        aplicarCadastro();
      }, erro),
    ];
    return () => parar.forEach(p => p());
  }

  // Janela de item cotado: novo (opcoes.descricao sugere o nome) ou edição (opcoes.item).
  // opcoes.aoSalvar recebe o item no formato da busca; opcoes.voltar recebe o cursor quando a janela fecha.
  function abrirDialogoCotado(opcoes) {
    const c = opcoes.item;
    const f = $('#formCotado');
    dialogoCotado = { idAntigo: c ? c.id : null, aoSalvar: opcoes.aoSalvar, voltar: opcoes.voltar };
    $('#dlgCotadoTitulo').textContent = c ? 'Editar item cotado' : 'Novo item cotado';
    f.descricao.value = c ? c.descricao : (opcoes.descricao || '');
    f.un.value = c ? c.un || 'UN' : 'UN';
    f.preco.value = c ? fmt2.format(Number(c.preco) || 0) : '';
    f.data.value = c ? c.data || hoje() : hoje();
    $('#dlgCotadoErro').textContent = '';
    $('#dlgCotado').showModal();
    const primeiro = c ? f.preco : opcoes.descricao ? f.un : f.descricao;
    primeiro.focus();
    primeiro.select();
  }

  function salvarDialogoCotado(e) {
    e.preventDefault();
    const f = $('#formCotado');
    const erro = (msg, campo) => { $('#dlgCotadoErro').textContent = msg; campo.focus(); };
    const descricao = f.descricao.value.replace(/\s+/g, ' ').trim();
    const un = f.un.value.trim().toUpperCase() || 'UN';
    const preco = numero(f.preco.value);
    const data = f.data.value || hoje();
    if (!descricao) { erro('Escreva a descrição do item.', f.descricao); return; }
    if (preco == null || preco < 0) { erro('Digite o valor da última análise (ex.: 20,50).', f.preco); return; }
    const id = idItem(descricao);
    if (!id) { erro('A descrição precisa ter letras ou números.', f.descricao); return; }
    const { idAntigo, aoSalvar } = dialogoCotado;
    const outro = cadastro.cotados.get(id);
    if (outro && id !== idAntigo
      && !confirm(`Já existe o item cotado “${outro.descricao}” (${moeda(outro.preco)} / ${outro.un}, análise de ${dataBR(outro.data)}). Trocar pelos valores novos?`)) return;
    const comprado = !idAntigo && indiceMps.find(m => idItem(m.descricao) === id);
    if (comprado && !confirm(`“${comprado.descricao}” já está na planilha de custos como matéria-prima (última compra ${moeda(comprado.preco)}). Cadastrar como item cotado mesmo assim?`)) return;
    window.Nuvem.gravarItem('cotados', id, { descricao, un, preco, data }, idAntigo)
      .catch(err => avisar('Não consegui salvar o item cotado: ' + explicarCadastro(err), 'erro'));
    $('#dlgCotado').close();
    avisar(`Item cotado “${descricao}” salvo. Ele já aparece na busca para toda a equipe.`, 'ok');
    if (aoSalvar) aoSalvar({ tipo: 'cotado', codigo: '', descricao, un, preco, ipi: 0, data });
  }

  function excluirCotado(c) {
    if (!confirm(`Excluir o item cotado “${c.descricao}”? Ele sai da busca para toda a equipe. Os custeios que já usam este item continuam com o preço que têm.`)) return;
    window.Nuvem.excluirItem('cotados', c.id).catch(e => avisar('Não consegui excluir: ' + explicarCadastro(e), 'erro'));
  }

  function excluirMontado(m) {
    if (!confirm(`Excluir o item montado “${m.descricao}”? Ele sai da busca para toda a equipe. Os custeios que já usam este item continuam como estão.`)) return;
    window.Nuvem.excluirItem('montados', m.id).catch(e => avisar('Não consegui excluir: ' + explicarCadastro(e), 'erro'));
  }

  function renderCadastro() {
    $('#avisoCadastro').hidden = !cadastro.erro;
    $('#avisoCadastro').textContent = cadastro.erro;
    const quem = x => (x.atualizadoPor ? `${esc(nomeDe(x.atualizadoPor))}<div class="sub">${quandoFoi(x.atualizadoEm)}</div>` : '');
    const porNome = (a, b) => String(a.descricao).localeCompare(String(b.descricao), 'pt-BR');

    // Itens cotados
    const q = normal($('#filtroCotados').value).trim();
    const termos = q ? q.split(/\s+/) : [];
    const cotados = Array.from(cadastro.cotados.values())
      .filter(c => termos.every(t => normal(c.descricao).includes(t))).sort(porNome);
    $('#listaCotados').innerHTML = !cadastro.carregado ? '<div class="vazio">Carregando…</div>'
      : !cadastro.cotados.size ? '<div class="vazio">Nenhum item cotado cadastrado ainda. Use “+ Novo item cotado” ou traga os itens da planilha de cotações (no fim desta página).</div>'
        : !cotados.length ? '<div class="vazio">Nenhum item cotado com esse filtro.</div>'
          : `<div class="tabela-rolagem"><table class="tabela lista">
        <thead><tr><th>Descrição</th><th>Un</th><th class="num">Valor</th><th>Última análise</th><th>Alterado por</th><th></th></tr></thead>
        <tbody>${cotados.map(c => `<tr data-cotado="${esc(c.id)}">
          <td>${esc(c.descricao)}</td>
          <td>${esc(c.un)}</td>
          <td class="num">${moeda(c.preco)}</td>
          <td>${dataBR(c.data)}</td>
          <td>${quem(c)}</td>
          <td class="acoes">
            <button type="button" class="btn pequeno" data-acao="addCadastro" title="Pôr no custeio aberto">+ Custeio</button>
            <button type="button" class="btn pequeno" data-acao="editarCotado">Editar</button>
            <button type="button" class="btn-icone perigo" data-acao="excluirCotado" title="Excluir" aria-label="Excluir">✕</button>
          </td>
        </tr>`).join('')}</tbody>
      </table></div>
      <p class="nota-tabela">${cotados.length} item(ns) cotado(s).</p>`;

    // Itens montados, com o custo calculado pelos preços atuais das peças
    const montados = Array.from(cadastro.montados.values()).sort(porNome);
    $('#listaMontados').innerHTML = !cadastro.carregado ? '<div class="vazio">Carregando…</div>'
      : !montados.length ? '<div class="vazio">Nenhum item montado ainda.</div>'
        : `<div class="tabela-rolagem"><table class="tabela lista catalogo">
        <thead><tr><th class="col-exp"></th><th>Item</th><th class="num">Peças</th><th class="num">Custo s/ IPI</th><th class="num">Custo c/ IPI</th><th>Alterado por</th><th></th></tr></thead>
        <tbody>${montados.map(m => {
          const ix = indiceMontados.find(x => x.descricao === m.descricao);
          const aberto = montadosAbertos.has(m.id);
          return `<tr class="linha-produto" data-montado="${esc(m.id)}">
            <td class="col-exp">${aberto ? '▾' : '▸'}</td>
            <td>${esc(m.descricao)}${ix && ix.custo.semPreco ? `<div class="alerta">⚠ ${ix.custo.semPreco} peça(s) sem preço</div>` : ''}</td>
            <td class="num">${(m.pecas || []).length}</td>
            <td class="num">${ix ? moeda(ix.custo.sem) : '—'}</td>
            <td class="num">${ix ? moeda(ix.custo.com) : '—'}</td>
            <td>${quem(m)}</td>
            <td class="acoes">
              <button type="button" class="btn pequeno" data-acao="addCadastro" title="Pôr no custeio aberto">+ Custeio</button>
              <button type="button" class="btn-icone perigo" data-acao="excluirMontado" title="Excluir" aria-label="Excluir">✕</button>
            </td>
          </tr>${aberto && ix ? `<tr class="detalhe"><td colspan="7">${htmlEstrutura({ estrutura: ix.estrutura, qtd: 1 })}</td></tr>` : ''}`;
        }).join('')}</tbody>
      </table></div>`;
  }

  // Traz da planilha de cotações (uma vez) os itens que ainda não estão no cadastro
  async function importarCotacoes(botao) {
    const status = $('#statusImportarCotacoes');
    botao.disabled = true;
    status.className = 'status-import';
    try {
      const lido = await window.PlanilhaGoogle.lerCotacoes({
        clientId: configGoogle('googleClientId'),
        planilha: configGoogle('googleCotacoes'),
        importador: window.ImportarPlanilha,
        aoAndar: t => { status.textContent = t; },
      });
      const envios = [];
      const vistos = new Set();
      const r = { cotados: 0, montados: 0, jaTinha: 0 };
      for (const [descricao, un, preco, data] of lido.cotados || []) {
        const id = idItem(descricao);
        if (!id || vistos.has('c' + id)) continue;
        vistos.add('c' + id);
        if (cadastro.cotados.has(id)) { r.jaTinha++; continue; }
        envios.push(window.Nuvem.gravarItem('cotados', id, { descricao, un: un || 'UN', preco: Number(preco) || 0, data: data || '' }));
        r.cotados++;
      }
      for (const m of lido.montados || []) {
        const id = idItem(m.d);
        if (!id || vistos.has('m' + id)) continue;
        vistos.add('m' + id);
        if (cadastro.montados.has(id)) { r.jaTinha++; continue; }
        const pecas = m.e.map(([tipo, cod, desc, un, qtd]) => ({ tipo: tipo === 'cotado' ? 'cotado' : 'mp', cod: cod || '', desc: desc || '', un: un || '', qtd: Number(qtd) || 0 }));
        envios.push(window.Nuvem.gravarItem('montados', id, { descricao: m.d, pecas }));
        r.montados++;
      }
      status.textContent = 'Enviando para a nuvem…';
      await Promise.all(envios);
      status.className = 'status-import ok';
      status.textContent = `Pronto: ${r.cotados} item(ns) cotado(s) e ${r.montados} item(ns) montado(s) trazidos da planilha.`
        + (r.jaTinha ? ` ${r.jaTinha} já estavam cadastrados e ficaram como estão.` : '')
        + ' Daqui para a frente, cadastre e altere os itens aqui no app.';
    } catch (e) {
      status.className = 'status-import erro';
      status.textContent = 'Não consegui importar: ' + explicarCadastro(e) + '.';
    } finally {
      botao.disabled = false;
    }
  }

  function ligarCadastro() {
    $('#filtroCotados').addEventListener('input', renderCadastro);
    $('#btnNovoCotado').addEventListener('click', () => abrirDialogoCotado({}));
    $('#formCotado').addEventListener('submit', salvarDialogoCotado);
    $('#dlgCotadoCancelar').addEventListener('click', () => $('#dlgCotado').close());
    $('#dlgCotado').addEventListener('close', () => {
      const voltar = dialogoCotado && dialogoCotado.voltar;
      dialogoCotado = null;
      if (voltar && document.contains(voltar)) voltar.focus();
    });
    $('#listaCotados').addEventListener('click', e => {
      const b = e.target.closest('[data-acao]');
      const tr = e.target.closest('tr[data-cotado]');
      const c = tr && cadastro.cotados.get(tr.dataset.cotado);
      if (!b || !c) return;
      if (b.dataset.acao === 'editarCotado') abrirDialogoCotado({ item: c });
      else if (b.dataset.acao === 'excluirCotado') excluirCotado(c);
      else if (b.dataset.acao === 'addCadastro') {
        const r = indiceCotados.find(x => x.descricao === c.descricao);
        if (r && atual) adicionar(r, 1, true);
      }
    });
    $('#listaMontados').addEventListener('click', e => {
      const tr = e.target.closest('tr[data-montado]');
      const m = tr && cadastro.montados.get(tr.dataset.montado);
      if (!m) return;
      const b = e.target.closest('[data-acao]');
      if (b && b.dataset.acao === 'excluirMontado') { excluirMontado(m); return; }
      if (b && b.dataset.acao === 'addCadastro') {
        const r = indiceMontados.find(x => x.descricao === m.descricao);
        if (r && atual) adicionar(r, 1, true);
        return;
      }
      if (montadosAbertos.has(m.id)) montadosAbertos.delete(m.id); else montadosAbertos.add(m.id);
      renderCadastro();
    });
    $('#btnImportarCotacoes').addEventListener('click', e => importarCotacoes(e.currentTarget));
  }

  async function iniciarNuvem() {
    if (location.protocol === 'file:') {
      mostrarPortao('Os custeios da equipe ficam na nuvem. Para entrar, feche esta aba e abra o app pelo atalho “ObraCusto” (ou “Abrir ObraCusto.bat”).');
      return;
    }
    mostrarPortao('Conectando…');
    try {
      await window.Nuvem.iniciar();
    } catch (e) {
      mostrarPortao(`Não consegui carregar o Firebase (${e.message}). Confira a internet e recarregue a página.`);
      return;
    }
    let pararCusteios = null;
    let pararPresenca = null;
    let pararCadastro = null;
    window.Nuvem.aoMudarUsuario(u => {
      if (pararCusteios) pararCusteios();
      if (pararPresenca) pararPresenca();
      if (pararCadastro) pararCadastro();
      pararCusteios = pararPresenca = pararCadastro = null;
      cadastro.carregado = false;
      cadastro.erro = '';
      usuario = u;
      carregou = false;
      orcs = [];
      atual = null;
      sujos.clear();
      minhasRevs.clear();
      autores.clear();
      presencas = [];
      renderUsuario();
      if (!u) {
        mostrarPortao('Entre com a sua conta Google da empresa para ver e editar os custeios da equipe.', { entrar: true });
        return;
      }
      mostrarPortao(`Carregando os custeios… (${u.email})`);
      pararCusteios = window.Nuvem.ouvirCusteios(receberCusteios, e => {
        if (e && e.code === 'permission-denied') {
          mostrarPortao(`A conta ${u.email} não está na lista de acesso do ObraCusto. Peça ao responsável para incluir o seu e-mail.`, { trocar: true });
        } else {
          mostrarPortao('Não consegui carregar os custeios: ' + window.Nuvem.explicar(e), { trocar: true });
        }
      });
      pararCadastro = ouvirCadastro();
      pararPresenca = window.Nuvem.ouvirPresenca(lista => {
        presencas = lista;
        renderEquipe();
        if (!$('#tela-lista').hidden) renderLista();
      });
    });

    $('#btnEntrar').addEventListener('click', () => {
      window.Nuvem.entrar().catch(e => mostrarPortao('Não consegui entrar: ' + window.Nuvem.explicar(e) + '.', { entrar: true }));
    });
    $('#btnTrocarConta').addEventListener('click', () => window.Nuvem.sair());
    // Sair apaga a cópia guardada neste navegador: antes, espera as últimas mudanças chegarem à nuvem
    $('#btnSair').addEventListener('click', async () => {
      salvarAgora();
      for (let i = 0; i < 30 && (enviando || sujos.size); i++) await new Promise(r => setTimeout(r, 100));
      if ((enviando || sujos.size)
        && !confirm('Algumas mudanças ainda não chegaram à nuvem (falta internet?). Se sair agora, elas se perdem. Sair mesmo assim?')) return;
      window.Nuvem.marcarPresenca(null).catch(() => {}).then(() => window.Nuvem.sair());
    });

    setInterval(() => { avisarPresenca(); renderEquipe(); }, PRESENCA_INTERVALO);
    document.addEventListener('visibilitychange', avisarPresenca);
    window.addEventListener('pagehide', () => { if (usuario) window.Nuvem.marcarPresenca(null).catch(() => {}); });
    window.addEventListener('online', () => {
      // Custeio criado sem internet foi gravado sem número: pega o número agora
      for (const o of orcs) if (o.numero == null && autores.has(o.id)) sujos.add(o.id);
      if (sujos.size) salvarAgora();
      mostrarStatus();
    });
    window.addEventListener('offline', mostrarStatus);
  }

  function criarOrcamento() {
    const agora = new Date().toISOString();
    const o = {
      id: novoId(),
      numero: nuvem ? null : config.proximoNumero++,
      criadoEm: agora,
      atualizadoEm: agora,
      cliente: '',
      obra: '',
      contato: '',
      data: hoje(),
      obs: '',
      baseCusto: config.baseCustoPadrao,
      markup: config.markupPadrao,
      itens: [],
      precosDe: base.importadoEm,
    };
    orcs.unshift(o);
    salvarConfig();
    return o;
  }

  // Item avulso montado com matérias-primas e itens cotados (a composição usa o formato da estrutura dos produtos)
  const temComposicao = it => it.tipo === 'avulso' && !!(it.estrutura && it.estrutura.length);

  function custoItem(it) {
    if (it.tipo === 'produto' || temComposicao(it)) return custoEstrutura(it.estrutura);
    if (it.tipo === 'mp' || it.tipo === 'cotado') return { sem: it.preco, com: it.preco * (1 + (it.ipi || 0)), semPreco: it.preco ? 0 : 1 };
    return { sem: it.preco || 0, com: it.preco || 0, semPreco: 0 };
  }

  // custo = custo considerado (s/ ou c/ IPI, conforme o custeio); preco = preço sugerido de referência
  function calcular(o) {
    const t = { custoSem: 0, custoCom: 0, custo: 0, preco: 0 };
    const linhas = o.itens.map(it => {
      const c = custoItem(it);
      const custoUnit = o.baseCusto === 'com' ? c.com : c.sem;
      const precoUnit = it.precoManual != null ? it.precoManual : custoUnit * (o.markup || 0);
      const l = { it, c, custoUnit, custoTotal: custoUnit * it.qtd, precoUnit, precoTotal: precoUnit * it.qtd };
      t.custoSem += c.sem * it.qtd;
      t.custoCom += c.com * it.qtd;
      t.custo += l.custoTotal;
      t.preco += l.precoTotal;
      return l;
    });
    t.ipi = t.custoCom - t.custoSem;
    t.margem = t.preco - t.custo;
    t.margemPct = t.preco ? t.margem / t.preco : 0;
    return { linhas, t };
  }

  // Soma as matérias-primas de todos os itens (produtos, avulsos com composição, matérias-primas avulsas e itens cotados)
  function consolidar(o) {
    const mapa = new Map();
    const somar = (cod, desc, un, qtd, preco, ipi, data) => {
      const k = (cod || desc) + '|' + un;
      let m = mapa.get(k);
      if (!m) mapa.set(k, m = { cod, desc, un, qtd: 0, sem: 0, com: 0, data: '', precos: new Set() });
      m.qtd += qtd;
      m.sem += qtd * preco;
      m.com += qtd * preco * (1 + (ipi || 0));
      m.precos.add(preco);
      if ((data || '') > m.data) m.data = data;
    };
    for (const it of o.itens) {
      if (it.tipo === 'produto' || temComposicao(it)) {
        for (const r of it.estrutura) somar(r[0], r[1], r[2], r[3] * it.qtd, r[4], r[5], r[6]);
      } else if (it.tipo === 'mp' || it.tipo === 'cotado') {
        somar(it.codigo, it.descBase || it.descricao, it.un, it.qtd, it.preco, it.ipi, it.data);
      }
    }
    return Array.from(mapa.values()).sort((a, b) => a.desc.localeCompare(b.desc, 'pt-BR'));
  }

  function abrir(o) {
    // Na nuvem, custeio novo deixado em branco não fica na lista (ele nunca foi gravado)
    if (nuvem && atual && atual !== o && atual.numero == null && !autores.has(atual.id) && !sujos.has(atual.id) && vazio(atual)) {
      orcs = orcs.filter(x => x !== atual);
    }
    atual = o;
    config.ultimoId = o.id;
    salvarConfig();
    expandidos.clear();
    renderEditor();
    avisarPresenca();
  }

  // Ao iniciar: o último custeio aberto neste computador, ou o alterado mais recentemente, ou um novo
  function abrirInicial() {
    const ultimo = orcs.find(o => o.id === config.ultimoId) || (nuvem ? maisRecente() : orcs[0]);
    if (ultimo) abrir(ultimo);
    else { abrir(criarOrcamento()); if (!nuvem) salvarAgora(); }
  }

  function adicionar(r, qtd, confirmar) {
    if (!atual) return;
    if (!(qtd > 0)) qtd = 1;
    const chaveItem = it => it.tipo + '|' + (it.codigo || it.descBase || it.descricao);
    // Item montado vira um item avulso já com a composição; montado = nome dele na aba Estruturas
    let item = r.tipo === 'montado'
      ? atual.itens.find(it => it.tipo === 'avulso' && it.montado === r.descricao)
      : atual.itens.find(it => it.tipo !== 'avulso' && chaveItem(it) === chaveItem(r));
    if (item) {
      item.qtd += qtd;
    } else if (r.tipo === 'montado') {
      item = {
        id: novoId(), tipo: 'avulso', codigo: '', descricao: r.descricao, un: 'UN', qtd, preco: 0, precoManual: null,
        montado: r.descricao, estrutura: r.estrutura.map(c => c.slice()),
      };
      atual.itens.push(item);
    } else if (r.tipo === 'produto') {
      item = {
        id: novoId(), tipo: 'produto', codigo: r.codigo, descricao: r.descricao, grupo: r.grupo,
        qtd, estrutura: estruturaDe(r.codigo), precoManual: null,
      };
      atual.itens.push(item);
    } else {
      item = {
        id: novoId(), tipo: r.tipo, codigo: r.codigo, descricao: r.descricao, descBase: r.descricao,
        un: r.un, qtd, preco: r.preco, ipi: r.ipi, data: r.data, precoManual: null,
      };
      atual.itens.push(item);
    }
    salvar();
    renderItens();
    renderResumo();
    destacar(item.id);
    if (confirmar) avisar(`${r.codigo || r.descricao}: ${qtdFmt(item.qtd)} no custeio nº ${numOrc(atual.numero)}`, 'ok');
  }

  // Põe uma matéria-prima ou item cotado na composição de um item avulso (qtd = quantidade por unidade do avulso)
  function adicionarComponente(it, r, qtd) {
    if (!it.estrutura) it.estrutura = [];
    const chave = c => c[7] + '|' + (c[0] || c[1]);
    const nova = [r.codigo, r.descricao, r.un, qtd, r.preco, r.ipi || 0, r.data || '', r.tipo];
    const igual = it.estrutura.find(c => chave(c) === chave(nova));
    if (igual) igual[3] += qtd;
    else it.estrutura.push(nova);
    salvar();
    renderItens();
    renderResumo();
    renderAvisoPrecos();
    const campo = $(`#vistaItens tr[data-detalhe="${it.id}"] .campo-busca`);
    if (campo) campo.focus();
  }

  // Grava a composição de um item avulso como item montado, com o nome da descrição: no cadastro da nuvem
  // ou, sem a nuvem, na aba Estruturas da planilha de cotações. Depois ele aparece na busca como "Montado".
  async function salvarEstrutura(it, botao) {
    const nome = String(it.descricao || '').replace(/\s+/g, ' ').trim();
    if (!nome) {
      avisar('Escreva a descrição do item antes de salvar: é com esse nome que ele vai aparecer na busca.', 'erro');
      const campo = $(`#vistaItens tr[data-id="${it.id}"] [data-edita="descricao"]`);
      if (campo) campo.focus();
      return;
    }
    if (nuvem) {
      const id = idItem(nome);
      const existe = cadastro.montados.get(id);
      if (existe && !confirm(`Já existe um item montado chamado “${existe.descricao}” (${(existe.pecas || []).length} peça(s)). Trocar pela composição deste item?`)) return;
      const pecas = it.estrutura.map(r => ({ tipo: r[7] === 'cotado' ? 'cotado' : 'mp', cod: r[0] || '', desc: r[1], un: r[2], qtd: r[3] }));
      window.Nuvem.gravarItem('montados', id, { descricao: nome, pecas })
        .catch(e => avisar('Não consegui salvar o item montado: ' + explicarCadastro(e), 'erro'));
      it.montado = nome;
      salvar();
      avisar(`Item montado “${nome}” salvo. Ele já aparece na busca como “Montado” para toda a equipe.`, 'ok');
      return;
    }
    if (location.protocol === 'file:') {
      avisar('Para gravar na planilha, abra o app pelo atalho “ObraCusto” (ou “Abrir ObraCusto.bat”).', 'erro');
      return;
    }
    const texto = botao.textContent;
    botao.disabled = true;
    try {
      const gravou = await window.PlanilhaGoogle.gravarEstrutura({
        clientId: configGoogle('googleClientId'),
        planilha: configGoogle('googleCotacoes'),
        importador: window.ImportarPlanilha,
        aoAndar: t => { botao.textContent = t; },
        item: nome,
        linhas: it.estrutura.map(r => [nome, r[0] || '', r[1], r[2], r[3], r[7] === 'cotado' ? 'Cotado' : 'Matéria-prima', dataBR(hoje())]),
        confirmarTroca: n => confirm(`A planilha já tem uma estrutura chamada “${nome}” (${n} linha(s)). Trocar pela composição deste item?`),
      });
      if (!gravou) return;
      const k = normal(nome);
      base.montados = (base.montados || []).filter(m => normal(m.d).trim() !== k)
        .concat([{ d: nome, e: it.estrutura.map(r => [r[7] || 'mp', r[0] || '', r[1], r[2], r[3]]) }]);
      gravar(CHAVES.base, base);
      montarIndice();
      it.montado = nome;
      salvar();
      avisar(`Estrutura “${nome}” salva na planilha de cotações. Ela já aparece na busca como “Montado”.`, 'ok');
    } catch (e) {
      avisar('Não consegui salvar na planilha: ' + e.message, 'erro');
    } finally {
      botao.disabled = false;
      botao.textContent = texto;
    }
  }

  // Matéria-prima ou item cotado da base atual que corresponde a uma linha da composição
  function acharComponente(r) {
    return r[7] === 'cotado'
      ? indiceCotados.find(x => x.descricao === r[1])
      : indiceMps.find(x => (x.codigo || x.descricao) === (r[0] || r[1]));
  }

  function destacar(id) {
    const tr = $(`#vistaItens tr[data-id="${id}"]`);
    if (!tr) return;
    tr.classList.add('destaque');
    tr.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    setTimeout(() => tr.classList.remove('destaque'), 1300);
  }

  // Traz os preços e estruturas da base atual para o orçamento aberto
  function atualizarPrecos() {
    let naoEncontrados = 0;
    for (const it of atual.itens) {
      if (it.tipo === 'produto') {
        if (base.produtos[it.codigo]) it.estrutura = estruturaDe(it.codigo);
        else naoEncontrados++;
      } else if (it.tipo === 'mp') {
        const m = indiceMps.find(x => (x.codigo || x.descricao) === (it.codigo || it.descBase));
        if (m) Object.assign(it, { preco: m.preco, ipi: m.ipi, data: m.data, un: m.un });
        else naoEncontrados++;
      } else if (it.tipo === 'cotado') {
        const m = indiceCotados.find(x => x.descricao === it.descBase);
        if (m) Object.assign(it, { preco: m.preco, data: m.data, un: m.un });
        else naoEncontrados++;
      } else if (temComposicao(it)) {
        for (const r of it.estrutura) {
          const m = acharComponente(r);
          if (m) Object.assign(r, { 2: m.un, 4: m.preco, 5: m.ipi || 0, 6: m.data });
          else naoEncontrados++;
        }
      }
    }
    atual.precosDe = base.importadoEm;
    salvar();
    renderEditor();
    avisar(naoEncontrados
      ? `Preços atualizados. ${naoEncontrados} item(ns) não existem mais na planilha e mantiveram o preço antigo.`
      : 'Preços atualizados com a planilha atual.', 'ok');
  }

  // ============================================================
  // Tela: editor
  // ============================================================

  function renderEditor() {
    if (!atual) return;
    for (const el of $$('#tela-editor [data-campo]')) {
      const k = el.dataset.campo;
      let v = atual[k];
      if (k === 'markup') v = fmtQtd.format(v || 0);
      v = v == null ? '' : String(v);
      if (el.value !== v) el.value = v; // sem mexer no cursor de quem está no campo
      el.classList.remove('invalido');
    }
    renderTitulo();
    renderAvisoPrecos();
    renderItens();
    renderResumo();
    mostrarStatus();
    if (nuvem) { renderEquipe(); renderAvisoLocais(); }
  }

  function renderTitulo() {
    $('#tituloOrc').textContent = (atual.numero == null ? 'Custeio novo' : `Custeio nº ${numOrc(atual.numero)}`) + (atual.cliente ? ` · ${atual.cliente}` : '');
  }

  // Itens cotados do custeio (soltos ou dentro de composições) cujo preço ou unidade mudou no cadastro
  function cotadosMudaram(o) {
    const difere = (desc, preco, un) => {
      const c = indiceCotados.find(x => x.descricao === desc);
      return !!c && (c.preco !== preco || c.un !== un);
    };
    let n = 0;
    for (const it of o.itens) {
      if (it.tipo === 'cotado' && difere(it.descBase || it.descricao, it.preco, it.un)) n++;
      else if (temComposicao(it)) n += it.estrutura.filter(r => r[7] === 'cotado' && difere(r[1], r[4], r[2])).length;
    }
    return n;
  }

  function renderAvisoPrecos() {
    const el = $('#avisoPrecos');
    const temCatalogo = atual.itens.some(it => it.tipo !== 'avulso' || temComposicao(it));
    const planilhaMudou = temCatalogo && !!atual.precosDe && atual.precosDe !== base.importadoEm;
    const nCotados = nuvem ? cotadosMudaram(atual) : 0;
    if (!planilhaMudou && !nCotados) {
      el.hidden = true;
      return;
    }
    const textoCotados = nCotados ? `${nCotados} item(ns) cotado(s) deste custeio ${nCotados > 1 ? 'mudaram' : 'mudou'} de preço no cadastro.` : '';
    el.hidden = false;
    el.innerHTML = `<span>${planilhaMudou ? `Este custeio usa os preços da planilha carregada em <strong>${dataBR(atual.precosDe)}</strong>.
      A planilha atual foi carregada em <strong>${dataBR(base.importadoEm)}</strong>. ` : ''}${textoCotados}</span>
      <button type="button" class="btn pequeno" data-acao="atualizarPrecos">Atualizar preços</button>`;
  }

  function htmlEstrutura(it) {
    const linhas = it.estrutura.map(r => {
      const total = r[3] * it.qtd;
      return `<tr class="${r[4] ? '' : 'sem-preco'}">
        <td class="codigo">${esc(r[0] || '—')}</td>
        <td>${esc(r[1])}</td>
        <td>${esc(r[2])}</td>
        <td class="num">${qtdFmt(r[3])}</td>
        <td class="num">${qtdFmt(total)}</td>
        <td class="num">${r[4] ? moeda(r[4]) : '<span class="alerta">sem preço</span>'}</td>
        <td class="num">${fmtIpi.format(r[5] || 0)}</td>
        <td class="num">${moeda(total * r[4])}</td>
        <td class="num">${moeda(total * r[4] * (1 + (r[5] || 0)))}</td>
        <td class="num">${dataBR(r[6])}</td>
      </tr>`;
    }).join('');
    const c = custoEstrutura(it.estrutura);
    return `<table class="estrutura">
      <thead><tr>
        <th>Código</th><th>Matéria-prima</th><th>Un</th><th class="num">Qtd / unid.</th><th class="num">Qtd total</th>
        <th class="num">Valor unit.</th><th class="num">IPI</th><th class="num">Total s/ IPI</th><th class="num">Total c/ IPI</th>
        <th class="num">Última compra</th>
      </tr></thead>
      <tbody>${linhas || '<tr><td colspan="10">Produto sem matérias-primas na planilha.</td></tr>'}</tbody>
      <tfoot><tr><td colspan="7">Total para ${qtdFmt(it.qtd)} unidade(s)</td>
        <td class="num">${moeda(c.sem * it.qtd)}</td><td class="num">${moeda(c.com * it.qtd)}</td><td></td></tr></tfoot>
    </table>`;
  }

  // ---------- composição de item avulso ----------
  // Linha da composição: [código, descrição, unidade, qtd por unidade, valor unit., IPI, data, tipo ('mp' | 'cotado')]

  const numerosComposicao = (r, qtd) => {
    const total = r[3] * qtd;
    return { qtdTotal: qtdFmt(total), sem: moeda(total * r[4]), com: moeda(total * r[4] * (1 + (r[5] || 0))) };
  };

  const totaisComposicao = it => {
    const c = custoEstrutura(it.estrutura || []);
    return { rotulo: `Total para ${qtdFmt(it.qtd)} unidade(s)`, totSem: moeda(c.sem * it.qtd), totCom: moeda(c.com * it.qtd) };
  };

  // Igual à estrutura dos produtos, mas com a quantidade editável, botão de tirar
  // e uma busca própria para acrescentar matérias-primas e itens cotados
  function htmlComposicao(it) {
    const estr = it.estrutura || [];
    const linhas = estr.map((r, i) => {
      const n = numerosComposicao(r, it.qtd);
      return `<tr class="${r[4] ? '' : 'sem-preco'}" data-comp="${i}">
        <td class="codigo">${r[7] === 'cotado'
          ? `${r[0] ? esc(r[0]) + ' ' : ''}<span class="tag tag-cotado">Cotado</span>`
          : esc(r[0] || '—')}</td>
        <td>${esc(r[1])}</td>
        <td>${esc(r[2])}</td>
        <td class="num"><input class="campo-tabela num" data-edita-comp="qtd" value="${qtdFmt(r[3])}" inputmode="decimal" aria-label="Quantidade por unidade"></td>
        <td class="num" data-calc="qtdTotal">${n.qtdTotal}</td>
        <td class="num">${r[4] ? moeda(r[4]) : '<span class="alerta">sem preço</span>'}</td>
        <td class="num">${fmtIpi.format(r[5] || 0)}</td>
        <td class="num" data-calc="sem">${n.sem}</td>
        <td class="num" data-calc="com">${n.com}</td>
        <td class="num">${dataBR(r[6])}</td>
        <td><button type="button" class="btn-icone perigo" data-acao="removerComp" title="Tirar da composição" aria-label="Tirar da composição">✕</button></td>
      </tr>`;
    }).join('');
    const t = totaisComposicao(it);
    return `<table class="estrutura">
      <thead><tr>
        <th>Código</th><th>Matéria-prima / item</th><th>Un</th><th class="num editavel">Qtd / unid.</th><th class="num">Qtd total</th>
        <th class="num">Valor unit.</th><th class="num">IPI</th><th class="num">Total s/ IPI</th><th class="num">Total c/ IPI</th>
        <th class="num">Última compra / análise</th><th></th>
      </tr></thead>
      <tbody>${linhas || `<tr><td colspan="11">Nenhuma matéria-prima ainda. Use a busca abaixo para montar este item.
        Enquanto ele estiver vazio, vale o custo unitário digitado na linha do item.</td></tr>`}</tbody>
      ${estr.length ? `<tfoot><tr><td colspan="7" data-calc="rotulo">${t.rotulo}</td>
        <td class="num" data-calc="totSem">${t.totSem}</td><td class="num" data-calc="totCom">${t.totCom}</td><td colspan="2"></td></tr></tfoot>` : ''}
    </table>
    <div class="composicao-busca">
      <div class="busca">
        <input type="search" class="campo-busca" autocomplete="off"
               placeholder="Acrescentar matéria-prima ou item cotado a este item (código ou descrição)" aria-label="Acrescentar à composição">
        <div class="resultados" role="listbox" hidden></div>
      </div>
      <label class="qtd-nova">Qtd / unid. <input class="campo-qtd-comp" value="1" inputmode="decimal"></label>
    </div>
    ${estr.length ? `<div class="composicao-acoes">
      ${nuvem
        ? `<button type="button" class="btn pequeno" data-acao="salvarEstrutura"
            title="Guarda esta composição no Cadastro de itens, com o nome da descrição do item. Depois ela aparece na busca como “Montado” para toda a equipe.">Salvar como item montado</button>`
        : `<button type="button" class="btn pequeno" data-acao="salvarEstrutura"
            title="Grava esta composição na aba Estruturas da planilha de cotações, com o nome da descrição do item. Depois ela aparece na busca como “Montado”.">Salvar estrutura na planilha de cotações</button>`}
    </div>` : ''}`;
  }

  // Só os números da composição, sem redesenhar (para não perder o campo em edição)
  function atualizarComposicao(d, it) {
    const preencher = (el, valores) => {
      for (const [k, v] of Object.entries(valores)) {
        const c = el.querySelector(`[data-calc="${k}"]`);
        if (c) c.textContent = v;
      }
    };
    for (const tr of $$('tr[data-comp]', d)) {
      const r = it.estrutura[Number(tr.dataset.comp)];
      if (r) preencher(tr, numerosComposicao(r, it.qtd));
    }
    const tf = $('tfoot', d);
    if (tf) preencher(tf, totaisComposicao(it));
  }

  function htmlDetalhe(it) {
    return it.tipo === 'avulso' ? htmlComposicao(it) : htmlEstrutura(it);
  }

  // Liga a busca da composição de um avulso aberto (os campos são recriados a cada desenho da tabela)
  function ligarComposicao(it) {
    const d = $(`#vistaItens tr[data-detalhe="${it.id}"]`);
    if (!d) return;
    ligarCampoBusca($('.campo-busca', d), $('.resultados', d), $('.campo-qtd-comp', d), {
      tipos: ['mp', 'cotado'],
      escolher: (r, q) => adicionarComponente(it, r, q),
    });
  }

  // Linha da composição a partir de um elemento dentro dela: { it, i }
  function componenteDe(el) {
    const tr = el.closest('tr[data-comp]');
    const d = el.closest('tr[data-detalhe]');
    const it = d && atual.itens.find(x => x.id === d.dataset.detalhe);
    return { it, i: tr ? Number(tr.dataset.comp) : -1 };
  }

  const ROTULO_TIPO = { produto: 'Produto', mp: 'Matéria-prima', cotado: 'Cotado', montado: 'Montado', avulso: 'Avulso' };

  // i = posição do item na lista. Cada item leva um número, a etiqueta do tipo e uma faixa colorida
  // à esquerda (tipo-*); o detalhe aberto (▸) repete a faixa e o número, para não se misturar com o item de baixo.
  function htmlLinhaItem(l, i) {
    const it = l.it;
    const aberto = expandidos.has(it.id);
    const composto = temComposicao(it);
    const n = i + 1;
    const sub = [];
    if (it.grupo) sub.push(esc(it.grupo));
    if (it.tipo === 'mp') sub.push(`${esc(it.un)} · última compra ${dataBR(it.data)}`);
    if (it.tipo === 'cotado') sub.push(`${esc(it.un)} · última análise ${dataBR(it.data)}`);
    if (composto) sub.push(`${it.estrutura.length} item(ns) na composição`);
    if (l.c.semPreco) sub.push(`<span class="alerta">⚠ ${l.c.semPreco} matéria(s)-prima(s) sem preço na planilha</span>`);

    // Avulso sem composição: custo digitado. Com composição: soma das matérias-primas, como um produto.
    const custoUnit = it.tipo === 'avulso' && !composto
      ? `<input class="campo-tabela num" data-edita="preco" value="${fmt2.format(it.preco || 0)}" inputmode="decimal" aria-label="Custo unitário">`
      : `<span data-calc="custoUnit">${moeda(l.custoUnit)}</span>`;

    let h = `<tr data-id="${it.id}" class="tipo-${it.tipo} ${aberto ? 'aberto' : ''} ${it.precoManual != null ? 'preco-manual' : ''}">
      <td class="col-exp"><div class="col-exp-dentro">
        <span class="n-item" title="Item ${n}">${n}</span>
        ${it.tipo === 'produto' || it.tipo === 'avulso'
        ? `<button type="button" class="btn-icone" data-acao="expandir" aria-expanded="${aberto}"
            title="${it.tipo === 'avulso' ? 'Ver e montar a composição' : 'Ver matérias-primas'}">${aberto ? '▾' : '▸'}</button>`
        : ''}</div></td>
      <td class="col-cod"><span class="tag tag-${it.tipo}">${ROTULO_TIPO[it.tipo] || it.tipo}</span>
        ${it.codigo ? `<span class="codigo">${esc(it.codigo)}</span>` : ''}</td>
      <td class="desc">
        <textarea class="campo-tabela campo-desc" data-edita="descricao" rows="2" aria-label="Descrição"
          placeholder="${it.tipo === 'avulso' ? 'Descreva o item (ex.: frete, instalação)' : 'Sem descrição na planilha — digite uma'}">${esc(it.descricao)}</textarea>
        ${sub.length ? `<div class="sub">${sub.join(' · ')}</div>` : ''}
      </td>
      <td class="num"><span class="campo-qtd">
        <input class="campo-tabela num" data-edita="qtd" value="${qtdFmt(it.qtd)}" inputmode="decimal" aria-label="Quantidade">
      </span></td>
      <td class="num">${custoUnit}</td>
      <td class="num" data-calc="custoTotal">${moeda(l.custoTotal)}</td>
      <td class="num ini-preco"><span class="campo-preco">
        <input class="campo-tabela num" data-edita="precoManual" value="${fmt2.format(l.precoUnit)}" inputmode="decimal"
          aria-label="Preço sugerido unitário" title="Calculado como custo × markup. Digite um valor para testar um preço e ver a margem.">
        <button type="button" class="btn-icone" data-acao="precoAuto" title="Voltar ao preço calculado (custo × markup)">↺</button>
      </span></td>
      <td class="num" data-calc="precoTotal">${moeda(l.precoTotal)}</td>
      <td><button type="button" class="btn-icone perigo" data-acao="remover" title="Remover item" aria-label="Remover item">✕</button></td>
    </tr>`;
    if (aberto) {
      const titulo = it.tipo === 'avulso'
        ? `Composição do item ${n}<span class="detalhe-nota">peças por unidade; o total já considera a quantidade do item</span>`
        : `Matérias-primas do item ${n}${it.codigo ? ` · <span class="codigo">${esc(it.codigo)}</span>` : ''}<span class="detalhe-nota">quantidade por unidade e total para a quantidade do item</span>`;
      h += `<tr class="detalhe tipo-${it.tipo}" data-detalhe="${it.id}"><td colspan="9">
        <div class="detalhe-caixa"><div class="detalhe-titulo">${titulo}</div>
        <div class="detalhe-conteudo">${htmlDetalhe(it)}</div></div></td></tr>`;
    }
    return h;
  }

  function renderItens() {
    $$('.segmentado [data-vista]').forEach(b => b.classList.toggle('ativa', b.dataset.vista === vista));
    $('#vistaItens').hidden = vista !== 'itens';
    $('#vistaMp').hidden = vista !== 'mp';

    if (vista === 'mp') {
      $('#vistaMp').innerHTML = htmlConsolidado();
      return;
    }
    if (!atual.itens.length) {
      $('#vistaItens').innerHTML = `<div class="vazio">Nenhum item ainda.<br>
        Busque acima um produto pelo código (ex.: <span class="codigo">F900FDGF</span>) ou pela descrição (ex.: <em>churrasqueira</em>).</div>`;
      return;
    }
    const { linhas, t } = calcular(atual);
    $('#vistaItens').innerHTML = `<div class="tabela-rolagem"><table class="tabela itens">
      <thead>
        <tr class="grupos">
          <th class="col-exp" rowspan="2">Nº</th><th rowspan="2">Tipo / código</th><th class="editavel" rowspan="2">Descrição</th>
          <th class="num editavel" rowspan="2">Qtd</th>
          <th class="grupo" colspan="2">Custo</th><th class="grupo ini-preco" colspan="2">Preço sugerido</th><th rowspan="2"></th>
        </tr>
        <tr><th class="num">Unit.</th><th class="num">Total</th><th class="num editavel ini-preco">Unit.</th><th class="num">Total</th></tr>
      </thead>
      <tbody>${linhas.map(htmlLinhaItem).join('')}</tbody>
      <tfoot><tr><td></td><td colspan="4">${linhas.length} item(ns)</td>
        <td class="num" data-calc="tCusto">${moeda(t.custo)}</td><td class="ini-preco"></td>
        <td class="num" data-calc="tPreco">${moeda(t.preco)}</td><td></td></tr></tfoot>
    </table></div>`;
    for (const l of linhas) if (l.it.tipo === 'avulso' && expandidos.has(l.it.id)) ligarComposicao(l.it);
  }

  function htmlConsolidado() {
    const lista = consolidar(atual);
    if (!lista.length) {
      return `<div class="vazio">Adicione produtos para ver o total de matéria-prima necessária.</div>`;
    }
    let sem = 0, com = 0;
    const linhas = lista.map(m => {
      sem += m.sem;
      com += m.com;
      const unit = m.qtd ? m.sem / m.qtd : 0;
      const varia = m.precos.size > 1;
      return `<tr class="${unit ? '' : 'sem-preco'}">
        <td class="codigo">${esc(m.cod || '—')}</td>
        <td>${esc(m.desc)}</td>
        <td>${esc(m.un)}</td>
        <td class="num">${qtdFmt(m.qtd)}</td>
        <td class="num">${unit ? moeda(unit) + (varia ? ' <span class="alerta" title="A planilha tem preços diferentes para este código em produtos diferentes; este é o valor médio.">(média)</span>' : '') : '<span class="alerta">sem preço</span>'}</td>
        <td class="num">${moeda(m.sem)}</td>
        <td class="num">${moeda(m.com)}</td>
        <td class="num">${dataBR(m.data)}</td>
      </tr>`;
    }).join('');
    const avulsos = atual.itens.filter(it => it.tipo === 'avulso' && !temComposicao(it)).length;
    return `<div class="tabela-rolagem"><table class="tabela">
      <thead><tr><th>Código</th><th>Matéria-prima</th><th>Un</th><th class="num">Qtd total</th><th class="num">Valor unit.</th>
        <th class="num">Total s/ IPI</th><th class="num">Total c/ IPI</th><th class="num">Última compra</th></tr></thead>
      <tbody>${linhas}</tbody>
      <tfoot><tr><td colspan="5">${lista.length} matéria(s)-prima(s)</td><td class="num">${moeda(sem)}</td><td class="num">${moeda(com)}</td><td></td></tr></tfoot>
    </table></div>
    <p class="nota-tabela">Soma de todas as matérias-primas dos produtos do custeio, já multiplicadas pelas quantidades.${avulsos ? ` Os ${avulsos} item(ns) avulso(s) não entram nesta lista.` : ''}</p>`;
  }

  // Atualiza só os números (sem redesenhar a tabela, para não perder o campo em edição)
  function atualizarNumeros() {
    const { linhas, t } = calcular(atual);
    // "> tbody" / "> tfoot": as tabelas de matérias-primas abertas (▸) também têm tbody e tfoot
    const tbody = $('#vistaItens table.itens > tbody');
    if (tbody && vista === 'itens') {
      for (const l of linhas) {
        const tr = tbody.querySelector(`tr[data-id="${l.it.id}"]`);
        if (!tr) continue;
        const set = (k, v) => { const el = tr.querySelector(`[data-calc="${k}"]`); if (el) el.textContent = v; };
        set('custoUnit', moeda(l.custoUnit));
        set('custoTotal', moeda(l.custoTotal));
        set('precoTotal', moeda(l.precoTotal));
        const ip = tr.querySelector('[data-edita="precoManual"]');
        if (ip && document.activeElement !== ip) ip.value = fmt2.format(l.precoUnit);
        tr.classList.toggle('preco-manual', l.it.precoManual != null);
        if (expandidos.has(l.it.id)) {
          const d = tbody.querySelector(`tr[data-detalhe="${l.it.id}"] .detalhe-conteudo`);
          if (d && l.it.tipo === 'avulso') atualizarComposicao(d, l.it);
          else if (d) d.innerHTML = htmlEstrutura(l.it);
        }
      }
      const tf = $('#vistaItens table.itens > tfoot');
      if (tf) {
        tf.querySelector('[data-calc="tCusto"]').textContent = moeda(t.custo);
        tf.querySelector('[data-calc="tPreco"]').textContent = moeda(t.preco);
      }
    }
    if (vista === 'mp') $('#vistaMp').innerHTML = htmlConsolidado();
    renderResumo(t);
  }

  function renderResumo(t) {
    t = t || calcular(atual).t;
    $('#rCustoSem').textContent = moeda(t.custoSem);
    $('#rIpi').textContent = moeda(t.ipi);
    $('#rCustoCom').textContent = moeda(t.custoCom);
    $('#rCustoRotulo').textContent = `Custo total (${atual.baseCusto === 'com' ? 'c/' : 's/'} IPI)`;
    $('#rCusto').textContent = moeda(t.custo);
    $('#rPreco').textContent = moeda(t.preco);
    $('#rMargem').textContent = t.preco ? `${moeda(t.margem)} (${fmtPct.format(t.margemPct)})` : '—';
  }

  function ligarEditor() {
    // Campos do cabeçalho e do resumo
    $('#tela-editor').addEventListener('input', e => {
      const el = e.target;
      const k = el.dataset.campo;
      if (!k || !atual) return;
      if (k === 'markup') {
        const v = numero(el.value);
        const ok = v != null && v >= 0;
        el.classList.toggle('invalido', !ok);
        if (!ok) return;
        atual[k] = v;
      } else {
        atual[k] = el.value;
      }
      if (k === 'cliente') renderTitulo();
      if (k === 'markup' || k === 'baseCusto') atualizarNumeros();
      salvar();
    });
    $('#tela-editor').addEventListener('change', e => {
      const k = e.target.dataset.campo;
      if (k === 'baseCusto') { atual.baseCusto = e.target.value; atualizarNumeros(); salvar(); }
      if (k === 'markup' && atual) {
        e.target.value = fmtQtd.format(atual[k] || 0);
        e.target.classList.remove('invalido');
      }
    });

    // Tabela de itens
    const vi = $('#vistaItens');
    vi.addEventListener('input', e => {
      const el = e.target;
      if (el.dataset.editaComp) {
        const { it, i } = componenteDe(el);
        const v = numero(el.value);
        el.classList.toggle('invalido', v == null || v < 0);
        if (!it || !it.estrutura[i] || v == null || v < 0) return;
        it.estrutura[i][3] = v;
        atualizarNumeros();
        salvar();
        return;
      }
      const campo = el.dataset.edita;
      if (!campo) return;
      const it = itemDaLinha(el);
      if (!it) return;
      if (campo === 'descricao') {
        it.descricao = el.value;
      } else if (campo === 'precoManual') {
        if (!el.value.trim()) {
          it.precoManual = null;
        } else {
          const v = numero(el.value);
          el.classList.toggle('invalido', v == null || v < 0);
          if (v == null || v < 0) return;
          it.precoManual = v;
        }
        atualizarNumeros();
      } else {
        const v = numero(el.value);
        el.classList.toggle('invalido', v == null || v < 0);
        if (v == null || v < 0) return;
        it[campo] = v;
        atualizarNumeros();
      }
      salvar();
    });
    vi.addEventListener('change', e => {
      const el = e.target;
      if (el.dataset.editaComp) {
        const { it, i } = componenteDe(el);
        el.classList.remove('invalido');
        if (it && it.estrutura[i]) el.value = qtdFmt(it.estrutura[i][3]);
        return;
      }
      const campo = el.dataset.edita;
      const it = itemDaLinha(el);
      if (!it) return;
      el.classList.remove('invalido');
      if (campo === 'qtd') el.value = qtdFmt(it.qtd);
      if (campo === 'preco') el.value = fmt2.format(it.preco || 0);
      if (campo === 'precoManual') atualizarNumeros();
    });
    vi.addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.target.matches('.campo-tabela')) {
        e.preventDefault();
        e.target.blur();
      }
    });
    vi.addEventListener('click', e => {
      const b = e.target.closest('[data-acao]');
      if (!b) return;
      if (b.dataset.acao === 'salvarEstrutura') {
        const { it } = componenteDe(b);
        if (it) salvarEstrutura(it, b);
        return;
      }
      if (b.dataset.acao === 'removerComp') {
        const { it, i } = componenteDe(b);
        if (!it) return;
        it.estrutura.splice(i, 1);
        salvar();
        renderItens();
        renderResumo();
        renderAvisoPrecos();
        return;
      }
      const it = itemDaLinha(b);
      if (!it) return;
      if (b.dataset.acao === 'expandir') {
        if (expandidos.has(it.id)) expandidos.delete(it.id); else expandidos.add(it.id);
        renderItens();
      } else if (b.dataset.acao === 'remover') {
        atual.itens = atual.itens.filter(x => x !== it);
        expandidos.delete(it.id);
        salvar();
        renderItens();
        renderResumo();
        renderAvisoPrecos();
      } else if (b.dataset.acao === 'precoAuto') {
        it.precoManual = null;
        atualizarNumeros();
        salvar();
      }
    });

    $$('.segmentado [data-vista]').forEach(b => b.addEventListener('click', () => {
      vista = b.dataset.vista;
      renderItens();
    }));

    $('#btnAvulso').addEventListener('click', () => {
      const it = { id: novoId(), tipo: 'avulso', codigo: '', descricao: '', un: 'UN', qtd: 1, preco: 0, precoManual: null };
      atual.itens.push(it);
      vista = 'itens';
      salvar();
      renderItens();
      renderResumo();
      const inp = $(`#vistaItens tr[data-id="${it.id}"] [data-edita="descricao"]`);
      if (inp) inp.focus();
    });

    $('#tela-editor').addEventListener('click', e => {
      const b = e.target.closest('[data-acao]');
      if (!b || b.closest('#vistaItens')) return;
      const acao = b.dataset.acao;
      if (acao === 'atualizarPrecos') atualizarPrecos();
      else if (acao === 'imprimir') imprimir();
      else if (acao === 'exportarExcel') exportarExcel(b);
      else if (acao === 'duplicar') duplicar(atual);
      else if (acao === 'excluir') excluir(atual);
      else if (acao === 'enviarLocais') enviarLocais(b);
      else if (acao === 'fecharLocais') { avisoLocaisFechado = true; renderAvisoLocais(); }
    });

    ligarBusca();
  }

  function itemDaLinha(el) {
    const tr = el.closest('tr[data-id]');
    return tr && atual.itens.find(it => it.id === tr.dataset.id);
  }

  // ---------- busca ----------
  // A busca do topo põe o item escolhido no custeio
  function ligarBusca() {
    const busca = $('#busca');
    ligarCampoBusca(busca, $('#resultados'), $('#qtdNova'), {
      escolher: (r, q) => {
        adicionar(r, q);
        busca.focus();
      },
    });
  }

  // Liga um campo de busca à sua lista de resultados (setas, Enter ou clique escolhem o item).
  // opcoes.tipos: tipos aceitos (todos, se omitido); opcoes.escolher(r, qtd): o que fazer com o item escolhido
  function ligarCampoBusca(busca, caixa, qtdNova, opcoes) {
    let resultados = [];
    let sel = 0;
    const LIMITE = 40;

    const fechar = () => { caixa.hidden = true; };

    // Na nuvem, o item que não existe pode ser cadastrado ali mesmo como item cotado
    const podeCadastrar = () => nuvem && !!usuario && (!opcoes.tipos || opcoes.tipos.includes('cotado'));
    const opcaoCadastrar = sel => (podeCadastrar()
      ? `<div class="res res-cadastrar ${sel ? 'sel' : ''}" data-cadastrar>+ Cadastrar “${esc(busca.value.replace(/\s+/g, ' ').trim())}” como item cotado novo</div>`
      : '');

    function cadastrar() {
      const texto = busca.value.replace(/\s+/g, ' ').trim();
      if (!texto || !podeCadastrar()) return;
      const q = numero(qtdNova.value);
      fechar();
      abrirDialogoCotado({
        descricao: texto,
        voltar: busca,
        aoSalvar: r => {
          busca.value = '';
          qtdNova.value = '1';
          resultados = [];
          opcoes.escolher(r, q && q > 0 ? q : 1);
        },
      });
    }

    function render() {
      if (!busca.value.trim()) { fechar(); return; }
      caixa.hidden = false;
      if (!resultados.length) {
        caixa.innerHTML = `<div class="res-vazio">Nada encontrado para “${esc(busca.value)}”.</div>` + opcaoCadastrar(true);
        return;
      }
      const vis = resultados.slice(0, LIMITE);
      caixa.innerHTML = vis.map((r, i) => {
        const custo = r.tipo === 'produto' || r.tipo === 'montado'
          ? `custo ${moeda(r.custo.sem)}<br>${r.n} ${r.tipo === 'produto' ? 'matéria(s)-prima(s)' : 'item(ns) na composição'}`
          : `${moeda(r.preco)} / ${esc(r.un)}` + (r.tipo === 'cotado' ? `<br>análise ${dataBR(r.data)}` : '');
        const tag = r.tipo === 'produto'
          ? (r.grupo ? `<span class="tag">${esc(r.grupo)}</span>` : '')
          : `<span class="tag tag-${r.tipo}">${ROTULO_TIPO[r.tipo]}</span>`;
        return `<div class="res ${i === sel ? 'sel' : ''}" data-i="${i}" role="option" aria-selected="${i === sel}">
          <div class="linha1"><span class="codigo">${esc(r.codigo || '—')}</span>${tag}</div>
          <div class="desc">${esc(r.descricao) || '<em>sem descrição na planilha</em>'}</div>
          <div class="custo">${custo}</div>
        </div>`;
      }).join('') + (resultados.length > LIMITE
        ? `<div class="res-mais">Mostrando ${LIMITE} de ${resultados.length}. Digite mais para refinar.</div>` : '')
        + opcaoCadastrar(false);
      const s = caixa.querySelector('.res.sel');
      if (s) s.scrollIntoView({ block: 'nearest' });
    }

    function escolher(i) {
      const r = resultados[i];
      if (!r) return;
      const q = numero(qtdNova.value);
      busca.value = '';
      qtdNova.value = '1';
      resultados = [];
      fechar();
      opcoes.escolher(r, q && q > 0 ? q : 1);
    }

    busca.addEventListener('input', () => {
      resultados = buscar(busca.value).filter(r => !opcoes.tipos || opcoes.tipos.includes(r.tipo));
      sel = 0;
      render();
    });
    busca.addEventListener('focus', () => { if (busca.value.trim()) render(); });
    busca.addEventListener('blur', () => setTimeout(fechar, 150));
    busca.addEventListener('keydown', e => {
      const max = Math.min(resultados.length, LIMITE) - 1;
      if (e.key === 'ArrowDown') { sel = Math.min(sel + 1, max); render(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { sel = Math.max(sel - 1, 0); render(); e.preventDefault(); }
      else if (e.key === 'Enter') {
        if (resultados.length) escolher(sel); else cadastrar();
        e.preventDefault();
      } else if (e.key === 'Escape') fechar();
    });
    qtdNova.addEventListener('keydown', e => {
      if (e.key === 'Enter' && resultados.length) { escolher(sel); e.preventDefault(); }
    });
    caixa.addEventListener('mousedown', e => {
      if (e.target.closest('[data-cadastrar]')) { e.preventDefault(); cadastrar(); return; }
      const el = e.target.closest('[data-i]');
      if (!el) return;
      e.preventDefault();
      escolher(Number(el.dataset.i));
    });
  }

  // ---------- ações do orçamento ----------
  function duplicar(o) {
    const copia = JSON.parse(JSON.stringify(o));
    const agora = new Date().toISOString();
    Object.assign(copia, { id: novoId(), numero: nuvem ? null : config.proximoNumero++, criadoEm: agora, atualizadoEm: agora, data: hoje() });
    copia.itens.forEach(it => { it.id = novoId(); });
    orcs.unshift(copia);
    if (nuvem) sujos.add(copia.id); // o número vem da nuvem ao gravar
    salvarConfig();
    salvarAgora();
    abrir(copia);
    mostrarTela('editor');
    avisar(copia.numero == null ? 'Cópia criada.' : `Cópia criada: custeio nº ${numOrc(copia.numero)}`, 'ok');
  }

  function excluir(o) {
    const nome = o.numero == null ? 'novo' : `nº ${numOrc(o.numero)}${o.cliente ? ' (' + o.cliente + ')' : ''}`;
    const aviso = nuvem ? 'Ele some para toda a equipe e não pode ser desfeito.' : 'Isso não pode ser desfeito.';
    if (!confirm(`Excluir o custeio ${nome}? ${aviso}`)) return;
    orcs = orcs.filter(x => x !== o);
    if (nuvem) {
      sujos.delete(o.id);
      if (autores.has(o.id)) {
        window.Nuvem.excluirCusteio(o.id).catch(e => avisar('Não consegui excluir na nuvem: ' + window.Nuvem.explicar(e), 'erro'));
      }
    } else {
      salvarAgora();
    }
    if (atual === o) abrir((nuvem ? maisRecente() : orcs[0]) || criarOrcamento());
    if (!$('#tela-lista').hidden) renderLista();
    avisar(`Custeio ${nome} excluído.`);
  }

  // ---------- impressão ----------
  // Relatório de custeio (documento interno). detalhar = incluir as matérias-primas de cada produto.
  function htmlImpressao(detalhar) {
    const o = atual;
    const { linhas, t } = calcular(o);
    const ipi = o.baseCusto === 'com' ? 'c/' : 's/';
    const cli = [['Cliente', o.cliente], ['Obra / projeto', o.obra], ['Contato', o.contato]]
      .filter(([, v]) => v)
      .map(([k, v]) => `<tr><th>${k}</th><td>${esc(v)}</td></tr>`).join('');

    const itens = linhas.map((l, i) => `<tr>
      <td>${i + 1}</td>
      <td>${esc(l.it.codigo)}</td>
      <td>${esc(l.it.descricao || l.it.codigo)}</td>
      <td class="num">${qtdFmt(l.it.qtd)}${l.it.tipo !== 'produto' && l.it.un ? ' ' + esc(l.it.un) : ''}</td>
      <td class="num">${moeda(l.custoUnit)}</td>
      <td class="num">${moeda(l.custoTotal)}</td>
      <td class="num">${moeda(l.precoUnit)}</td>
      <td class="num">${moeda(l.precoTotal)}</td>
    </tr>`).join('');

    let h = `<div class="imp-cabecalho">
      <div class="imp-marca">
        <img src="img/logo.png" alt="" class="imp-logo">
        <div>
          <div class="imp-empresa">Relatório de custeio</div>
          <div class="imp-app">ObraCusto</div>
          <div class="imp-interno">Uso interno</div>
        </div>
      </div>
      <div class="imp-num">
        <div class="imp-titulo">Custeio nº ${numOrc(o.numero)}</div>
        <div>Data: ${dataBR(o.data)}</div>
        <div>Preços da planilha de ${dataBR(o.precosDe)}</div>
      </div>
    </div>
    ${cli ? `<table class="imp-cliente">${cli}</table>` : ''}
    <table class="imp-tabela">
      <thead><tr><th>#</th><th>Código</th><th>Descrição</th><th class="num">Qtd</th>
        <th class="num">Custo unit.</th><th class="num">Custo total</th>
        <th class="num">Preço sug. unit.</th><th class="num">Preço sug. total</th></tr></thead>
      <tbody>${itens || '<tr><td colspan="8">Sem itens.</td></tr>'}</tbody>
    </table>
    <table class="imp-totais">
      <tr><td>Custo s/ IPI</td><td class="num">${moeda(t.custoSem)}</td></tr>
      <tr><td>IPI</td><td class="num">${moeda(t.ipi)}</td></tr>
      <tr><td>Custo c/ IPI</td><td class="num">${moeda(t.custoCom)}</td></tr>
      <tr class="total"><td>Custo total (${ipi} IPI)</td><td class="num">${moeda(t.custo)}</td></tr>
    </table>
    <table class="imp-totais imp-pequena">
      <tr><td>Markup de referência</td><td class="num">× ${fmtQtd.format(o.markup)}</td></tr>
      <tr class="destaque"><td>Preço sugerido</td><td class="num">${moeda(t.preco)}</td></tr>
      <tr><td>Margem sobre o preço</td><td class="num">${moeda(t.margem)} (${fmtPct.format(t.margemPct)})</td></tr>
    </table>`;

    const produtos = o.itens.filter(it => it.tipo === 'produto' || temComposicao(it));
    if (detalhar && produtos.length) {
      h += `<div class="imp-secao">Matérias-primas por produto</div>` + produtos.map(it => `
        <div class="imp-produto-titulo">${it.codigo ? esc(it.codigo) + ' — ' : ''}${esc(it.descricao)} · ${qtdFmt(it.qtd)} un. · custo unit. ${moeda(custoEstrutura(it.estrutura).sem)} s/ IPI</div>
        <table class="imp-tabela imp-pequena">
          <thead><tr><th>Código</th><th>Matéria-prima</th><th>Un</th><th class="num">Qtd / unid.</th><th class="num">Qtd total</th>
            <th class="num">Valor unit.</th><th class="num">Total s/ IPI</th></tr></thead>
          <tbody>${it.estrutura.map(r => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td><td>${esc(r[2])}</td>
            <td class="num">${qtdFmt(r[3])}</td><td class="num">${qtdFmt(r[3] * it.qtd)}</td>
            <td class="num">${r[4] ? moeda(r[4]) : 'sem preço'}</td><td class="num">${moeda(r[3] * it.qtd * r[4])}</td></tr>`).join('')}</tbody>
        </table>`).join('');
    }

    const mps = consolidar(o);
    if (mps.length) {
      h += `<div class="imp-secao">Matéria-prima total</div>
      <table class="imp-tabela imp-pequena">
        <thead><tr><th>Código</th><th>Matéria-prima</th><th>Un</th><th class="num">Qtd total</th><th class="num">Valor unit.</th><th class="num">Total s/ IPI</th><th class="num">Total c/ IPI</th></tr></thead>
        <tbody>${mps.map(m => `<tr><td>${esc(m.cod)}</td><td>${esc(m.desc)}</td><td>${esc(m.un)}</td>
          <td class="num">${qtdFmt(m.qtd)}</td><td class="num">${moeda(m.qtd ? m.sem / m.qtd : 0)}</td>
          <td class="num">${moeda(m.sem)}</td><td class="num">${moeda(m.com)}</td></tr>`).join('')}</tbody>
      </table>`;
    }

    if (o.obs) h += `<div class="imp-secao">Observações internas</div><div class="imp-obs">${esc(o.obs)}</div>`;
    h += `<div class="imp-rodape">ObraCusto · Emitido em ${dataBR(hoje())} · Documento interno de custeio, não enviar ao cliente</div>`;
    return h;
  }

  async function imprimir() {
    if (!atual.itens.length) { avisar('Adicione itens antes de imprimir.', 'erro'); return; }
    $('#impressao').innerHTML = htmlImpressao($('#impDetalhe').checked);
    // Espera o ícone do cabeçalho carregar, senão ele sai em branco na impressão
    await Promise.all($$('#impressao img').map(img => (img.complete ? null : new Promise(ok => { img.onload = img.onerror = ok; }))));
    const titulo = document.title;
    document.title = `ObraCusto - Custeio ${numOrc(atual.numero)}${atual.cliente ? ' - ' + atual.cliente : ''}`;
    window.print();
    document.title = titulo;
  }

  // ---------- exportação para Excel no formato do Modelo.xlsx ----------
  // Um bloco por produto e por item avulso com composição (como no Modelo.xlsx); matérias-primas avulsas,
  // itens cotados e avulsos sem composição vão juntos num bloco "OUTROS ITENS". Peso e dimensões ficam
  // em branco para preencher no Excel.
  async function exportarExcel(botao) {
    const o = atual;
    if (!o.itens.length) { avisar('Adicione itens antes de exportar.', 'erro'); return; }
    botao.disabled = true;
    try {
      const JSZip = await carregarScript('lib/jszip.min.js', 'JSZip');
      const blocos = o.itens.filter(it => it.tipo === 'produto' || temComposicao(it)).map(it => ({
        ref: it.codigo,
        descricao: it.descricao,
        qtd: it.qtd,
        itens: it.estrutura.map(r => ({ codigo: r[0], descricao: r[1], un: r[2], qtd: r[3], preco: r[4], ipi: r[5], data: r[6] })),
      }));
      const outros = o.itens.filter(it => it.tipo !== 'produto' && !temComposicao(it));
      if (outros.length) {
        blocos.push({
          ref: '',
          descricao: 'OUTROS ITENS (matérias-primas avulsas e custos extras)',
          qtd: 1,
          itens: outros.map(it => ({
            codigo: it.codigo, descricao: it.descricao, un: it.un, qtd: it.qtd,
            preco: it.preco || 0, ipi: it.ipi || 0, data: it.data || '',
          })),
        });
      }
      const nome = [o.cliente, o.obra].filter(Boolean).join(' – ') || `Nº ${numOrc(o.numero)}`;
      const arquivo = await window.ExportarModelo.gerar(JSZip, window.MODELO_XLSX, {
        titulo: `CUSTEIO "${nome.toUpperCase()}"`,
        blocos,
        totalGeral: true,
      }, 'blob');
      const nomeArquivo = `Custeio ${numOrc(o.numero)}${o.cliente ? ' - ' + o.cliente : ''}`.replace(/[\\/:*?"<>|]+/g, ' ').trim();
      baixar(nomeArquivo + '.xlsx', arquivo);
    } catch (e) {
      avisar('Não consegui gerar a planilha: ' + e.message, 'erro');
    } finally {
      botao.disabled = false;
    }
  }

  // ============================================================
  // Tela: lista de orçamentos
  // ============================================================

  function renderLista() {
    const q = normal($('#filtroLista').value).trim();
    const lista = orcs
      .filter(o => !q || normal(`${numOrc(o.numero)} ${o.cliente} ${o.obra}`).includes(q))
      .sort((a, b) => (b.atualizadoEm || '').localeCompare(a.atualizadoEm || ''));
    if (!lista.length) {
      $('#lista').innerHTML = `<div class="vazio">${orcs.length ? 'Nenhum custeio com esse filtro.' : 'Nenhum custeio salvo ainda.'}</div>`;
      return;
    }
    $('#lista').innerHTML = `<div class="tabela-rolagem"><table class="tabela lista">
      <thead><tr><th>Nº</th><th>Data</th><th>Cliente</th><th>Obra / projeto</th><th class="num">Itens</th><th class="num">Custo total</th><th class="num">Preço sugerido</th><th>Alterado em</th><th></th></tr></thead>
      <tbody>${lista.map(o => {
        const { t } = calcular(o);
        const outros = nuvem ? outrosNoCusteio(o.id) : [];
        const autor = nuvem && autores.get(o.id);
        return `<tr data-orc="${o.id}" class="${o === atual ? 'atual' : ''}">
        <td class="codigo">${numOrc(o.numero)}</td>
        <td>${dataBR(o.data)}</td>
        <td>${esc(o.cliente) || '<span class="alerta">sem cliente</span>'}
          ${outros.length ? `<div class="sub aberto-por">aberto agora por ${esc(outros.join(', '))}</div>` : ''}</td>
        <td>${esc(o.obra)}</td>
        <td class="num">${o.itens.length}</td>
        <td class="num">${moeda(t.custo)}</td>
        <td class="num">${moeda(t.preco)}</td>
        <td>${dataBR(o.atualizadoEm)}${autor ? `<div class="sub">por ${esc(nomeDe(autor))}</div>` : ''}</td>
        <td class="acoes">
          <button type="button" class="btn pequeno" data-acao="abrir">Abrir</button>
          <button type="button" class="btn pequeno" data-acao="duplicar">Duplicar</button>
          <button type="button" class="btn-icone perigo" data-acao="excluir" title="Excluir" aria-label="Excluir">✕</button>
        </td>
      </tr>`;
      }).join('')}</tbody>
    </table></div>`;
  }

  function ligarLista() {
    $('#filtroLista').addEventListener('input', renderLista);
    $('#lista').addEventListener('click', e => {
      const tr = e.target.closest('tr[data-orc]');
      if (!tr) return;
      const o = orcs.find(x => x.id === tr.dataset.orc);
      if (!o) return;
      const b = e.target.closest('[data-acao]');
      const acao = b ? b.dataset.acao : 'abrir';
      if (acao === 'abrir') { abrir(o); mostrarTela('editor'); }
      else if (acao === 'duplicar') duplicar(o);
      else if (acao === 'excluir') excluir(o);
    });

    $('#btnBackup').addEventListener('click', () => {
      salvarAgora();
      const dados = { app: 'orcamentos', versao: 1, exportadoEm: new Date().toISOString(), orcamentos: orcs.filter(o => !vazio(o)), config };
      baixar(`custeios-backup-${hoje()}.json`, JSON.stringify(dados, null, 1), 'application/json');
    });
    $('#btnRestaurar').addEventListener('click', () => $('#arquivoBackup').click());
    $('#arquivoBackup').addEventListener('change', async e => {
      const f = e.target.files[0];
      e.target.value = '';
      if (!f) return;
      try {
        const dados = JSON.parse(await f.text());
        if (!dados || !Array.isArray(dados.orcamentos)) throw new Error('arquivo não é uma cópia deste app');
        if (nuvem) {
          salvarAgora();
          const r = await enviarParaNuvem(dados.orcamentos);
          if (atual && !orcs.includes(atual)) abrir(maisRecente() || criarOrcamento());
          else renderEditor();
          renderLista();
          avisar('Cópia enviada para a nuvem: ' + textoEnvio(r), 'ok');
          return;
        }
        // Descarta orçamentos em branco (criados automaticamente) para não duplicar numeração
        orcs = orcs.filter(o => !vazio(o));
        let novos = 0, substituidos = 0;
        for (const o of dados.orcamentos) {
          const i = orcs.findIndex(x => x.id === o.id);
          if (i >= 0) { orcs[i] = o; substituidos++; } else { orcs.push(o); novos++; }
        }
        const maior = Math.max(0, ...orcs.map(o => o.numero || 0));
        config.proximoNumero = Math.max(config.proximoNumero, maior + 1);
        salvarConfig();
        salvarAgora();
        abrir(orcs.find(o => atual && o.id === atual.id) || orcs[0] || criarOrcamento());
        renderLista();
        avisar(`Cópia importada: ${novos} novo(s), ${substituidos} atualizado(s).`, 'ok');
      } catch (err) {
        avisar('Não consegui importar: ' + err.message, 'erro');
      }
    });
  }

  // ============================================================
  // Tela: base de preços
  // ============================================================

  function renderBase() {
    const produtos = Object.keys(base.produtos).length;
    const semDesc = indiceProdutos.filter(p => !p.descricao).length;
    const comSemPreco = indiceProdutos.filter(p => p.custo.semPreco).length;
    const hora = base.importadoEm ? new Date(base.importadoEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
    $('#infoBase').innerHTML = `<dl class="info-base">
      <dt>Origem</dt><dd>${esc(base.arquivo) || '—'}</dd>
      <dt>Carregada em</dt><dd>${dataBR(base.importadoEm)}${hora ? ' às ' + hora : ''}${baseCarregadaNoApp ? '' : ' (base que veio com o app)'}</dd>
      <dt>Produtos</dt><dd>${produtos.toLocaleString('pt-BR')}</dd>
      <dt>Matérias-primas</dt><dd>${indiceMps.length.toLocaleString('pt-BR')}</dd>
      <dt>Itens cotados</dt><dd>${indiceCotados.length.toLocaleString('pt-BR')} ${nuvem ? '(Cadastro de itens, no app)' : '(da planilha de cotações)'}</dd>
      <dt>Itens montados</dt><dd>${indiceMontados.length.toLocaleString('pt-BR')} ${nuvem ? '(Cadastro de itens, no app)' : '(aba Estruturas da planilha de cotações)'}</dd>
      <dt>Sem descrição</dt><dd>${semDesc} produto(s) não têm descrição nas abas Aux / IR_Produção</dd>
      <dt>Sem preço</dt><dd>${comSemPreco} produto(s) usam alguma matéria-prima sem preço de compra</dd>
    </dl>`;
    $('#btnBaseOriginal').hidden = !baseCarregadaNoApp || !window.BASE_PADRAO;

    for (const el of $$('[data-config]')) {
      const k = el.dataset.config;
      el.value = k === 'markupPadrao' ? fmtQtd.format(config[k]) : config[k];
    }

    // Login Google só funciona com o app aberto pelo atalho (http://localhost:8765)
    const arquivoLocal = location.protocol === 'file:';
    $('#avisoArquivoLocal').hidden = !arquivoLocal;
    if (!config.googleClientId) $('#configGoogle').open = true;
    if (!arquivoLocal && config.googleClientId) window.PlanilhaGoogle.carregarGis().catch(() => {});

    const sel = $('#grupoCatalogo');
    const grupos = Array.from(new Set(indiceProdutos.map(p => p.grupo).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const atualG = sel.value;
    sel.innerHTML = '<option value="">Todos os grupos</option>' + grupos.map(g => `<option>${esc(g)}</option>`).join('');
    sel.value = grupos.includes(atualG) ? atualG : '';
    renderCatalogo();
  }

  const abertosCatalogo = new Set();

  function renderCatalogo() {
    const q = normal($('#filtroCatalogo').value).trim();
    const termos = q ? q.split(/\s+/) : [];
    const g = $('#grupoCatalogo').value;
    const soSemPreco = $('#soSemPreco').checked;
    const lista = indiceProdutos
      .filter(p => (!g || p.grupo === g) && (!soSemPreco || p.custo.semPreco) && termos.every(t => p.busca.includes(t)))
      .sort((a, b) => a.codigo.localeCompare(b.codigo, 'pt-BR', { numeric: true }));
    const LIM = 200;
    if (!lista.length) { $('#catalogo').innerHTML = '<div class="vazio">Nenhum produto encontrado.</div>'; return; }
    $('#catalogo').innerHTML = `<div class="tabela-rolagem"><table class="tabela catalogo">
      <thead><tr><th class="col-exp"></th><th>Código</th><th>Descrição</th><th>Grupo</th><th class="num">Matérias-primas</th>
        <th class="num">Custo s/ IPI</th><th class="num">Custo c/ IPI</th><th></th></tr></thead>
      <tbody>${lista.slice(0, LIM).map(p => {
        const aberto = abertosCatalogo.has(p.codigo);
        return `<tr class="linha-produto" data-sku="${esc(p.codigo)}">
          <td class="col-exp">${aberto ? '▾' : '▸'}</td>
          <td class="codigo">${esc(p.codigo)}</td>
          <td>${esc(p.descricao) || '<span class="alerta">sem descrição</span>'}
            ${p.custo.semPreco ? `<div class="alerta">⚠ ${p.custo.semPreco} sem preço</div>` : ''}</td>
          <td>${esc(p.grupo)}</td>
          <td class="num">${p.n}</td>
          <td class="num">${moeda(p.custo.sem)}</td>
          <td class="num">${moeda(p.custo.com)}</td>
          <td><button type="button" class="btn pequeno" data-acao="addCatalogo">+ Custeio</button></td>
        </tr>${aberto ? `<tr class="detalhe"><td colspan="8">${htmlEstrutura({ estrutura: estruturaDe(p.codigo), qtd: 1 })}</td></tr>` : ''}`;
      }).join('')}</tbody>
    </table></div>
    <p class="nota-tabela">${lista.length > LIM ? `Mostrando ${LIM} de ${lista.length} produtos. Use o filtro para encontrar os demais.` : `${lista.length} produto(s).`}</p>`;
  }

  // Carrega uma biblioteca da pasta lib/ só quando ela for usada
  async function carregarScript(src, global) {
    if (window[global]) return window[global];
    await new Promise((ok, falha) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = ok;
      s.onerror = () => falha(new Error(`não encontrei o arquivo ${src} na pasta do app`));
      document.head.appendChild(s);
    });
    return window[global];
  }

  // Passa a usar a base recém-lida (do arquivo .xlsx ou do Google)
  function aplicarBaseNova(nova, status) {
    const n = Object.keys(nova.produtos).length;
    if (!n) throw new Error('nenhum produto encontrado na aba BD_Estruturas');
    if (!gravar(CHAVES.base, nova)) throw new Error('o navegador não deixou salvar a base');
    base = nova;
    baseCarregadaNoApp = true;
    montarIndice();
    renderBase();
    if (atual) renderAvisoPrecos();
    status.className = 'status-import ok';
    status.textContent = `Pronto: ${n} produtos, ${indiceMps.length} matérias-primas, ${indiceCotados.length} itens cotados e ${indiceMontados.length} itens montados carregados. Os novos itens já usam estes preços; custeios antigos podem ser atualizados pelo aviso no topo do custeio.`;
  }

  async function importarPlanilha(arquivo) {
    const status = $('#statusImport');
    const botao = $('#btnImportar');
    status.className = 'status-import';
    status.textContent = `Lendo “${arquivo.name}”… isso leva alguns segundos.`;
    botao.disabled = true;
    await new Promise(r => setTimeout(r, 50));
    try {
      const XLSX = await carregarScript('lib/xlsx.full.min.js', 'XLSX');
      const nova = window.ImportarPlanilha.importar(XLSX, await arquivo.arrayBuffer(), arquivo.name);
      // O .xlsx é só a planilha de custos: os itens cotados e montados continuam os que já estavam carregados
      nova.cotados = base.cotados || [];
      nova.montados = base.montados || [];
      aplicarBaseNova(nova, status);
    } catch (e) {
      status.className = 'status-import erro';
      status.textContent = 'Não consegui ler a planilha: ' + e.message;
    } finally {
      botao.disabled = false;
    }
  }

  async function atualizarDoGoogle() {
    const status = $('#statusGoogle');
    if (location.protocol === 'file:') {
      status.className = 'status-import erro';
      status.textContent = 'Para entrar com a conta Google, abra o app pelo atalho “ObraCusto” (ou “Abrir ObraCusto.bat”), na pasta do app.';
      return;
    }
    const botao = $('#btnGoogle');
    botao.disabled = true;
    status.className = 'status-import';
    try {
      const opcoes = {
        clientId: configGoogle('googleClientId'),
        importador: window.ImportarPlanilha,
        aoAndar: t => { status.textContent = t; },
      };
      const nova = await window.PlanilhaGoogle.ler({ ...opcoes, planilha: configGoogle('googlePlanilha') });
      let erroCotacoes = '';
      if (nuvem) {
        // Na nuvem, os itens cotados e montados vêm do Cadastro de itens do app, não da planilha de cotações
        nova.cotados = base.cotados || [];
        nova.montados = base.montados || [];
      } else {
        try {
          Object.assign(nova, await window.PlanilhaGoogle.lerCotacoes({ ...opcoes, planilha: configGoogle('googleCotacoes') }));
        } catch (e) {
          // A planilha de custos vale mesmo sem a de cotações; ficam os itens cotados e montados que já estavam carregados
          nova.cotados = base.cotados || [];
          nova.montados = base.montados || [];
          erroCotacoes = e.message;
        }
      }
      aplicarBaseNova(nova, status);
      if (erroCotacoes) {
        status.className = 'status-import erro';
        status.textContent += ` Mas não consegui ler a planilha de cotações: ${erroCotacoes}. Ficaram os itens cotados e montados que já estavam carregados.`;
      }
    } catch (e) {
      status.className = 'status-import erro';
      status.textContent = 'Não consegui ler a planilha do Google: ' + e.message;
    } finally {
      botao.disabled = false;
    }
  }

  function ligarBase() {
    $('#btnGoogle').addEventListener('click', atualizarDoGoogle);
    $('#btnImportar').addEventListener('click', () => $('#arquivoXlsx').click());
    $('#arquivoXlsx').addEventListener('change', e => {
      const f = e.target.files[0];
      e.target.value = '';
      if (f) importarPlanilha(f);
    });
    $('#btnBaseOriginal').addEventListener('click', () => {
      if (!confirm('Voltar a usar a base que veio com o app? A planilha carregada será descartada.')) return;
      try { localStorage.removeItem(CHAVES.base); } catch (e) { /* sem acesso ao armazenamento */ }
      base = carregarBase();
      montarIndice();
      renderBase();
      $('#statusImport').textContent = '';
      $('#statusGoogle').textContent = '';
      avisar('Usando a base original.', 'ok');
    });

    $('#tela-base').addEventListener('input', e => {
      const k = e.target.dataset.config;
      if (!k) return;
      if (k === 'markupPadrao') {
        const v = numero(e.target.value);
        e.target.classList.toggle('invalido', v == null || v < 0);
        if (v == null || v < 0) return;
        config[k] = v;
      } else {
        config[k] = e.target.value;
      }
      salvarConfig();
    });
    $('#tela-base').addEventListener('change', e => {
      const k = e.target.dataset.config;
      if (k === 'baseCustoPadrao') { config[k] = e.target.value; salvarConfig(); }
    });

    $('#filtroCatalogo').addEventListener('input', renderCatalogo);
    $('#grupoCatalogo').addEventListener('change', renderCatalogo);
    $('#soSemPreco').addEventListener('change', renderCatalogo);
    $('#catalogo').addEventListener('click', e => {
      const tr = e.target.closest('tr[data-sku]');
      if (!tr) return;
      const sku = tr.dataset.sku;
      if (e.target.closest('[data-acao="addCatalogo"]')) {
        const p = indiceProdutos.find(x => x.codigo === sku);
        if (p && atual) adicionar(p, 1, true);
        return;
      }
      if (abertosCatalogo.has(sku)) abertosCatalogo.delete(sku); else abertosCatalogo.add(sku);
      renderCatalogo();
    });
  }

  // ============================================================
  // Navegação e início
  // ============================================================

  function mostrarTela(nome) {
    for (const s of $$('.tela')) s.hidden = s.id !== 'tela-' + nome;
    $$('.abas [data-tela]').forEach(b => b.classList.toggle('ativa', b.dataset.tela === nome));
    if (nome === 'lista') renderLista();
    if (nome === 'base') renderBase();
    if (nome === 'cadastro') renderCadastro();
    if (nome === 'editor') renderEditor();
    window.scrollTo(0, 0);
  }

  // Aberto pelo atalho (http://localhost), avisa o servidor local a cada 30 s que o app está em uso.
  // Quando todas as janelas do app fecham, os avisos param e o servidor se encerra sozinho (servidor.py).
  // No site publicado (GitHub Pages) não há servidor local, então não faz nada.
  function manterServidor() {
    if (location.protocol !== 'http:' || !/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return;
    const faixa = $('#avisoServidor');
    const sinal = () => fetch('/__vivo', { cache: 'no-store' })
      .then(() => { faixa.hidden = true; })
      .catch(() => { faixa.hidden = false; });
    sinal();
    setInterval(sinal, 30000);
  }

  function iniciar() {
    manterServidor();
    base = carregarBase();
    montarIndice();

    $$('.abas [data-tela]').forEach(b => b.addEventListener('click', () => mostrarTela(b.dataset.tela)));
    $('#btnNovo').addEventListener('click', () => {
      if (nuvem && !carregou) return;
      salvarAgora();
      abrir(criarOrcamento());
      salvarAgora();
      mostrarTela('editor');
      $('[data-campo="cliente"]').focus();
    });

    ligarEditor();
    ligarLista();
    ligarBase();

    if (nuvem) {
      // Os custeios chegam depois do login (receberCusteios abre o primeiro)
      ligarCadastro();
      $('[data-tela="cadastro"]').hidden = false;
      $('[data-tela="lista"]').textContent = 'Custeios';
      $('#tituloLista').textContent = 'Custeios da equipe';
      $('#ajudaBackup').textContent = 'Os custeios ficam na nuvem e aparecem para toda a equipe. A cópia (.json) é uma segurança a mais: '
        + 'guarda todos os custeios num arquivo. “Importar cópia” envia os custeios do arquivo para a nuvem.';
      iniciarNuvem();
    } else {
      abrirInicial();
    }

    // Primeiro acesso (ex.: no site publicado, que não traz preços embutidos): vai direto para a base
    if (!Object.keys(base.produtos).length) {
      mostrarTela('base');
      const status = $('#statusGoogle');
      status.className = 'status-import';
      status.textContent = 'Para começar, clique em “Atualizar da planilha do Google” e entre com a sua conta da empresa.';
    }
  }

  iniciar();
})();
