// Dispensa — LISTA dei prodotti in dispensa, ordinati per scadenza e colorati.
// Uso: Lista.carica()  (scarica dal foglio)   Lista.mostra(prodotti)  (disegna una lista già ricevuta)
// Toccando una riga si apre la modifica (apriModifica, in app.js).
// La lista è divisa in sezioni per categoria (ordine della scheda "Categorie"), "Senza categoria" in fondo.

const Lista = (() => {
  // Soglie dei colori (giorni mancanti alla scadenza)
  const SOGLIA_ARANCIONE = 3; // da oggi a 3 giorni
  const SOGLIA_GIALLO = 7;    // da 4 a 7 giorni
  const MEMORIA = 'ultimaLista';
  const MEMORIA_CATEGORIE = 'ultimeCategorie';
  const SENZA_CATEGORIA = 'Senza categoria';

  const elLista = document.getElementById('lista-prodotti');
  const elTitolo = document.getElementById('lista-titolo');
  const elRiepilogo = document.getElementById('lista-riepilogo');
  const elStato = document.getElementById('lista-stato');
  const btnAggiorna = document.getElementById('btn-aggiorna');

  let inCaricamento = false;
  let ultimi = []; // gli ultimi prodotti mostrati (servono a OUT)
  let categorie = []; // elenco delle categorie (scheda "Categorie" del foglio)
  let filtro = '';    // testo della ricerca (🔍): mostra solo i prodotti che lo contengono nel nome
  let statoDaRicerca = false;

  /** 'scaduto' | 'arancione' | 'giallo' | '' */
  function livello(giorni) {
    if (giorni === null) return '';
    if (giorni < 0) return 'scaduto';
    if (giorni <= SOGLIA_ARANCIONE) return 'arancione';
    if (giorni <= SOGLIA_GIALLO) return 'giallo';
    return '';
  }

  /** Unisce i pezzi uguali (stesso codice, nome e scadenza) in una riga "×N". */
  function raggruppa(prodotti) {
    const gruppi = [];
    const indice = {};
    for (const p of prodotti) {
      const chiave = p.codice + '|' + p.nome + '|' + p.scadenza;
      if (indice[chiave] === undefined) {
        indice[chiave] = gruppi.length;
        gruppi.push({ ...p, pezzi: 0, ids: [], tutti: [] });
      }
      const g = gruppi[indice[chiave]];
      g.pezzi++;
      g.ids.push(p.id);
      g.tutti.push(p);
    }
    // Prima chi scade prima; senza data in fondo; a parità, in ordine alfabetico
    return gruppi.sort((a, b) =>
      (a.scadenza || '9999').localeCompare(b.scadenza || '9999') || a.nome.localeCompare(b.nome, 'it'));
  }

  /**
   * Divide le righe in sezioni: prima le categorie nell'ordine del foglio, poi eventuali
   * categorie non più in elenco, infine "Senza categoria". Le sezioni vuote non compaiono.
   */
  function sezioni(gruppi) {
    const perCategoria = {};
    for (const g of gruppi) {
      const c = g.categoria || '';
      (perCategoria[c] = perCategoria[c] || []).push(g);
    }
    const ordine = categorie.filter((c) => perCategoria[c]);
    for (const c of Object.keys(perCategoria)) {
      if (c && ordine.indexOf(c) === -1) ordine.push(c);
    }
    const risultato = ordine.map((c) => ({ titolo: c, gruppi: perCategoria[c] }));
    if (perCategoria['']) risultato.push({ titolo: SENZA_CATEGORIA, gruppi: perCategoria[''] });
    return risultato;
  }

  /** Disegna la lista. "nuoveCategorie" arriva dallo script (se manca resta l'elenco già noto). */
  /** Minuscolo e senza accenti: "Caffè" e "caffe" diventano uguali. */
  function semplifica(testo) {
    return String(testo || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  /** Vero se il nome contiene tutte le parole cercate (in qualsiasi ordine). */
  function corrisponde(nome, parole) {
    const n = semplifica(nome);
    return parole.every((parola) => n.indexOf(parola) !== -1);
  }

  /** Imposta il testo della ricerca e ridisegna la lista. */
  function cerca(testo) {
    filtro = testo;
    disegna();
  }

  function mostra(prodotti, nuoveCategorie) {
    ultimi = prodotti;
    if (Array.isArray(nuoveCategorie)) categorie = nuoveCategorie;
    salvaInMemoria(prodotti);
    disegna();
  }

  function disegna() {
    const prodotti = ultimi;
    const parole = semplifica(filtro).split(/\s+/).filter(Boolean);
    const cercando = parole.length > 0;
    const gruppi = raggruppa(cercando ? prodotti.filter((p) => corrisponde(p.nome, parole)) : prodotti);
    elLista.innerHTML = '';

    // Titoli delle sezioni solo se almeno un prodotto ha una categoria
    const conTitoli = gruppi.some((g) => g.categoria);
    const elenco = conTitoli ? sezioni(gruppi) : [{ titolo: '', gruppi }];

    const conteggi = { scaduto: 0, arancione: 0, giallo: 0 };
    for (const sezione of elenco) {
      if (sezione.titolo) {
        const titolo = document.createElement('li');
        titolo.className = 'sezione';
        titolo.textContent = sezione.titolo;
        const quanti = sezione.gruppi.reduce((n, g) => n + g.pezzi, 0);
        const numero = document.createElement('span');
        numero.className = 'sezione-numero';
        numero.textContent = String(quanti);
        titolo.appendChild(numero);
        elLista.appendChild(titolo);
      }
      for (const g of sezione.gruppi) {
        const giorni = Data.giorniMancanti(g.scadenza);
        const liv = livello(giorni);
        if (liv) conteggi[liv] += g.pezzi;

        const li = document.createElement('li');
        li.className = 'prodotto' + (liv ? ' ' + liv : '');

        const sinistra = document.createElement('div');
        sinistra.className = 'prodotto-nome';
        sinistra.textContent = g.nome || '(senza nome)';
        if (g.pezzi > 1) {
          const quanti = document.createElement('span');
          quanti.className = 'quanti';
          quanti.textContent = '×' + g.pezzi;
          sinistra.appendChild(quanti);
        }

        const destra = document.createElement('div');
        destra.className = 'prodotto-data';
        const data = document.createElement('span');
        data.className = 'data';
        data.textContent = g.scadenza ? Data.breve(g.scadenza) : 'senza data';
        destra.appendChild(data);
        // "tra 2 giorni", "scaduto da…": solo per le righe colorate (scadute o in scadenza)
        if (liv) {
          const distanza = document.createElement('span');
          distanza.className = 'distanza';
          distanza.textContent = Data.distanza(g.scadenza);
          destra.appendChild(distanza);
        }

        li.append(sinistra, destra);
        // Toccando la riga si apre la schermata "Modifica" (in app.js)
        li.addEventListener('click', () => { if (window.apriModifica) window.apriModifica(g); });
        elLista.appendChild(li);
      }
    }

    const totale = prodotti.length;
    const pezzi = (n) => (n === 1 ? '1 pezzo' : n + ' pezzi');
    if (cercando) {
      const trovati = gruppi.reduce((n, g) => n + g.pezzi, 0);
      elTitolo.textContent = trovati ? 'Trovati · ' + pezzi(trovati) : 'Trovati · nessuno';
    } else {
      elTitolo.textContent = 'In dispensa' + (totale ? ' · ' + pezzi(totale) : '');
    }

    const parti = [];
    if (conteggi.scaduto) parti.push('🔴 ' + conteggi.scaduto + (conteggi.scaduto === 1 ? ' scaduto' : ' scaduti'));
    if (conteggi.arancione) parti.push('🟠 ' + conteggi.arancione + ' entro 3 giorni');
    if (conteggi.giallo) parti.push('🟡 ' + conteggi.giallo + ' entro 7 giorni');
    elRiepilogo.innerHTML = '';
    for (const parte of parti) {
      const span = document.createElement('span');
      span.textContent = parte;
      elRiepilogo.appendChild(span);
    }
    elRiepilogo.hidden = parti.length === 0;

    if (statoDaRicerca) { stato(''); statoDaRicerca = false; }
    if (!totale) {
      stato('La dispensa è vuota. Aggiungi il primo prodotto con + Aggiungi');
    } else if (cercando && !gruppi.length) {
      stato('Nessun prodotto contiene "' + filtro.trim() + '".');
      statoDaRicerca = true;
    }
  }

  function stato(testo, errore = false) {
    elStato.textContent = testo;
    elStato.classList.toggle('errore', errore);
  }

  /** Scarica la lista dal foglio. Nel frattempo resta visibile l'ultima lista conosciuta. */
  async function carica() {
    if (!Collegamento.eConfigurato()) {
      elLista.innerHTML = '';
      elRiepilogo.hidden = true;
      elTitolo.textContent = 'In dispensa';
      stato('');
      return;
    }
    if (inCaricamento) return;
    inCaricamento = true;
    btnAggiorna.disabled = true;
    stato('Aggiorno la lista…');
    try {
      const r = await Collegamento.chiama('lista');
      stato('');
      mostra(r.prodotti || [], r.categorie);
    } catch (err) {
      stato('❌ Lista non aggiornata: ' + err.message, true);
    } finally {
      inCaricamento = false;
      btnAggiorna.disabled = false;
    }
  }

  function salvaInMemoria(prodotti) {
    try {
      localStorage.setItem(MEMORIA, JSON.stringify(prodotti));
      localStorage.setItem(MEMORIA_CATEGORIE, JSON.stringify(categorie));
    } catch (e) { /* ignora */ }
  }

  /** Mostra subito l'ultima lista salvata nel telefono (se c'è), senza aspettare Google. */
  function mostraDallaMemoria() {
    if (!Collegamento.eConfigurato()) return;
    try {
      const salvata = JSON.parse(localStorage.getItem(MEMORIA) || 'null');
      const salvateCategorie = JSON.parse(localStorage.getItem(MEMORIA_CATEGORIE) || 'null');
      if (Array.isArray(salvata)) mostra(salvata, salvateCategorie);
    } catch (e) { /* ignora */ }
  }

  btnAggiorna.addEventListener('click', carica);

  // ---------- Ricerca (🔍) ----------
  const btnCerca = document.getElementById('btn-cerca');
  const barraRicerca = document.getElementById('barra-ricerca');
  const campoRicerca = document.getElementById('campo-ricerca');

  function apriRicerca() {
    barraRicerca.hidden = false;
    btnCerca.hidden = true;
    campoRicerca.focus(); // apre la tastiera (deve succedere subito dopo il tocco)
  }

  function chiudiRicerca() {
    campoRicerca.value = '';
    campoRicerca.blur();
    barraRicerca.hidden = true;
    btnCerca.hidden = false;
    cerca('');
  }

  btnCerca.addEventListener('click', apriRicerca);
  document.getElementById('btn-chiudi-ricerca').addEventListener('click', chiudiRicerca);
  campoRicerca.addEventListener('input', () => cerca(campoRicerca.value));
  // Tasto "Cerca" della tastiera: chiude la tastiera e lascia la lista filtrata
  barraRicerca.addEventListener('submit', (e) => { e.preventDefault(); campoRicerca.blur(); });
  // Mentre si scrive, la barra in basso si nasconde per non coprire i risultati
  campoRicerca.addEventListener('focus', () => document.body.classList.add('cerco'));
  campoRicerca.addEventListener('blur', () => document.body.classList.remove('cerco'));

  return { carica, mostra, mostraDallaMemoria, livello, raggruppa, prodotti: () => ultimi, categorie: () => categorie };
})();
