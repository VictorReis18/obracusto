/*
 * ObraCusto — custeios compartilhados com a equipe, no Firebase (login Google + banco Firestore).
 *
 * Fica DESLIGADO enquanto FIREBASE_CONFIG estiver vazio: aí cada pessoa guarda os custeios só no
 * próprio navegador, como antes. Preenchido, cada custeio vira um documento no Firestore e aparece
 * em tempo real para todos da lista de acesso.
 *
 * Quem pode ver e editar é decidido pelas regras do banco (firestore.rules): só quem entrou com a
 * conta Google e tem o e-mail na coleção "permitidos". A configuração abaixo não é segredo (o Firebase
 * foi feito para ela ficar no site); o que protege os dados são o login e as regras.
 *
 * Documentos no Firestore:
 *   custeios/{id}        { dados: custeio em JSON, numero, cliente, obra, rev, atualizadoPor: {email, nome}, salvoEm }
 *   contadores/custeios  { proximo }  — numeração única entre todos
 *   presenca/{uid}       { email, nome, custeio, em }  — quem está com qual custeio aberto
 *   cotados/{id}         { descricao, un, preco, data 'AAAA-MM-DD', atualizadoPor, atualizadoEm }  — itens ainda não comprados
 *   montados/{id}        { descricao, pecas: [{ tipo 'mp' | 'cotado', cod, desc, un, qtd }], atualizadoPor, atualizadoEm }
 *   permitidos/{email}   — lista de acesso, mantida pelo console do Firebase
 */
(function () {
  'use strict';

  // Cole aqui o firebaseConfig do app da Web (console do Firebase → Configurações do projeto → Seus apps)
  const FIREBASE_CONFIG = {
    apiKey: 'AIzaSyCqdOCJAdmMzFtzzVbhbTuxDTEZsDe9RuI',
    authDomain: 'custeio-512414.firebaseapp.com',
    projectId: 'custeio-512414',
    storageBucket: 'custeio-512414.firebasestorage.app',
    messagingSenderId: '770239984969',
    appId: '1:770239984969:web:2652b682f2422f7ba95698',
  };

  const VERSAO_SDK = '13.5.0';
  const sdk = nome => import(`https://www.gstatic.com/firebasejs/${VERSAO_SDK}/firebase-${nome}.js`);

  // O Firestore recusa documentos acima de 1 MiB; o custeio vai como texto JSON dentro do documento
  const TAMANHO_MAXIMO = 900 * 1024;

  let fb = null;
  let auth = null;
  let db = null;
  let usuario = null;

  async function iniciar() {
    if (fb) return;
    const [app, au, fs] = await Promise.all([sdk('app'), sdk('auth'), sdk('firestore')]);
    const f = Object.assign({}, app, au, fs);
    const a = f.initializeApp(FIREBASE_CONFIG);
    auth = f.getAuth(a);
    try {
      // Guarda uma cópia no computador: abre rápido, funciona sem internet e envia quando a conexão voltar
      db = f.initializeFirestore(a, { localCache: f.persistentLocalCache({ tabManager: f.persistentMultipleTabManager() }) });
    } catch (e) {
      db = f.getFirestore(a);
    }
    fb = f;
  }

  function aoMudarUsuario(cb) {
    return fb.onAuthStateChanged(auth, u => {
      usuario = u ? { uid: u.uid, email: String(u.email || '').toLowerCase(), nome: u.displayName || u.email || '' } : null;
      cb(usuario);
    });
  }

  function entrar() {
    const p = new fb.GoogleAuthProvider();
    p.setCustomParameters({ prompt: 'select_account' });
    return fb.signInWithPopup(auth, p);
  }

  // Sai e apaga a cópia dos custeios guardada neste navegador (computador compartilhado não fica com os dados).
  // Depois de apagar, o banco precisa ser aberto de novo: a página recarrega.
  async function sair() {
    await fb.signOut(auth);
    try {
      await fb.terminate(db);
      await fb.clearIndexedDbPersistence(db);
    } catch (e) {
      // Com outra aba do app aberta, a cópia não pode ser apagada agora (fica até sair com só uma aba aberta)
    }
    location.reload();
  }

  // aoMudar recebe a lista de mudanças: na primeira vez, todos os custeios como "added".
  // local = true quando é a gravação que este navegador acabou de fazer (ainda indo para o servidor).
  function ouvirCusteios(aoMudar, aoErro) {
    return fb.onSnapshot(fb.collection(db, 'custeios'), snap => {
      aoMudar(snap.docChanges().map(m => {
        const d = m.doc.data();
        let dados = null;
        try { dados = typeof d.dados === 'string' ? JSON.parse(d.dados) : null; } catch (e) { dados = null; }
        return {
          tipo: m.type,
          id: m.doc.id,
          dados,
          rev: d.rev || '',
          por: d.atualizadoPor || null,
          local: m.doc.metadata.hasPendingWrites,
        };
      }));
    }, aoErro);
  }

  // A promessa só se cumpre quando o servidor confirma; sem internet, o Firestore guarda e envia depois
  function salvarCusteio(o, rev) {
    const dados = JSON.stringify(o);
    if (dados.length > TAMANHO_MAXIMO) {
      return Promise.reject(new Error('o custeio ficou grande demais para a nuvem (limite de cerca de 900 mil caracteres). Divida em dois custeios'));
    }
    return fb.setDoc(fb.doc(db, 'custeios', o.id), {
      dados,
      numero: o.numero == null ? null : o.numero,
      cliente: o.cliente || '',
      obra: o.obra || '',
      rev,
      atualizadoPor: { email: usuario.email, nome: usuario.nome },
      salvoEm: fb.serverTimestamp(),
    });
  }

  const excluirCusteio = id => fb.deleteDoc(fb.doc(db, 'custeios', id));

  // Próximo número de custeio, igual para todos: a transação garante que duas pessoas nunca recebam o mesmo.
  // minimo = maior número já usado + 1 (vale quando o contador ainda não existe ou ficou para trás).
  function reservarNumero(minimo) {
    const ref = fb.doc(db, 'contadores', 'custeios');
    return fb.runTransaction(db, async t => {
      const s = await t.get(ref);
      const n = Math.max(Number(s.exists() && s.data().proximo) || 1, minimo || 1);
      t.set(ref, { proximo: n + 1 });
      return n;
    });
  }

  // Faz o contador passar de "minimo" sem gastar número (depois de enviar custeios que já tinham número)
  function ajustarContador(minimo) {
    const ref = fb.doc(db, 'contadores', 'custeios');
    return fb.runTransaction(db, async t => {
      const s = await t.get(ref);
      const atual = Number(s.exists() && s.data().proximo) || 1;
      if (minimo > atual) t.set(ref, { proximo: minimo });
    });
  }

  // ---------- cadastros (coleções "cotados" e "montados") ----------
  // O ID de cada documento vem do nome do item (o app calcula), então o mesmo nome nunca aparece duas vezes.

  // cb recebe a lista inteira a cada mudança: [{ id, ...campos }]
  function ouvirItens(colecao, cb, aoErro) {
    return fb.onSnapshot(fb.collection(db, colecao), snap => {
      cb(snap.docs.map(d => Object.assign({ id: d.id }, d.data({ serverTimestamps: 'estimate' }))));
    }, aoErro || (() => {}));
  }

  // Grava um item; idAntigo diferente = o nome mudou, então apaga o documento antigo na mesma operação
  function gravarItem(colecao, id, dados, idAntigo) {
    const lote = fb.writeBatch(db);
    if (idAntigo && idAntigo !== id) lote.delete(fb.doc(db, colecao, idAntigo));
    lote.set(fb.doc(db, colecao, id), Object.assign({}, dados, {
      atualizadoPor: { email: usuario.email, nome: usuario.nome },
      atualizadoEm: fb.serverTimestamp(),
    }));
    return lote.commit();
  }

  const excluirItem = (colecao, id) => fb.deleteDoc(fb.doc(db, colecao, id));

  function marcarPresenca(custeio) {
    if (!usuario) return Promise.resolve();
    return fb.setDoc(fb.doc(db, 'presenca', usuario.uid), {
      email: usuario.email,
      nome: usuario.nome,
      custeio: custeio || null,
      em: fb.serverTimestamp(),
    });
  }

  // cb recebe quem mais está com o app aberto (menos a própria pessoa): [{ email, nome, custeio, em (ms) }]
  function ouvirPresenca(cb) {
    return fb.onSnapshot(fb.collection(db, 'presenca'), snap => {
      cb(snap.docs.filter(d => !usuario || d.id !== usuario.uid).map(d => {
        const x = d.data({ serverTimestamps: 'estimate' });
        return { email: x.email || '', nome: x.nome || x.email || '', custeio: x.custeio || null, em: x.em ? x.em.toMillis() : 0 };
      }));
    }, () => { /* sem acesso à presença: o app funciona sem ela */ });
  }

  // Mensagens de erro do Firebase em português
  function explicar(e) {
    const c = (e && e.code) || '';
    const m = {
      'auth/popup-closed-by-user': 'a janela de login foi fechada antes de terminar',
      'auth/cancelled-popup-request': 'a janela de login foi fechada antes de terminar',
      'auth/popup-blocked': 'o navegador bloqueou a janela de login. Permita pop-ups para este site e tente de novo',
      'auth/unauthorized-domain': `o endereço ${location.hostname} não está liberado no Firebase (Authentication → Configurações → Domínios autorizados)`,
      'auth/operation-not-allowed': 'o login com Google não está ativado no Firebase (Authentication → Método de login → Google)',
      'auth/network-request-failed': 'sem conexão com a internet',
      'permission-denied': 'sem permissão (o seu e-mail precisa estar na lista de acesso)',
      unavailable: 'sem conexão com o servidor',
    }[c];
    return m || (e && e.message) || String(e);
  }

  window.Nuvem = {
    configurada: !!(FIREBASE_CONFIG.apiKey && FIREBASE_CONFIG.projectId),
    iniciar,
    aoMudarUsuario,
    entrar,
    sair,
    ouvirCusteios,
    salvarCusteio,
    excluirCusteio,
    reservarNumero,
    ajustarContador,
    ouvirItens,
    gravarItem,
    excluirItem,
    marcarPresenca,
    ouvirPresenca,
    explicar,
  };
})();
