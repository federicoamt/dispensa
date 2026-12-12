/**
 * Dispensa — script da incollare nel Google Sheet (Estensioni → Apps Script).
 *
 * Fa da "ponte" tra l'app sul telefono e il foglio:
 * l'app manda una richiesta, lo script controlla la chiave segreta
 * e poi legge o modifica il foglio.
 *
 * La chiave segreta NON è scritta qui: viene creata dalla funzione "configura"
 * e conservata nelle proprietà dello script (visibili solo al proprietario).
 *
 * Versione script: 4
 *
 * @OnlyCurrentDoc  (chiede a Google il permesso di usare SOLO questo foglio)
 */

var VERSIONE_SCRIPT = 4;

var FOGLI = {
  Dispensa: ['ID', 'CodiceBarre', 'Nome', 'Scadenza', 'DataEntrata'],
  Storico: ['ID', 'CodiceBarre', 'Nome', 'Scadenza', 'DataEntrata', 'DataUscita'],
  Prodotti: ['CodiceBarre', 'Nome', 'Categoria'],
  Categorie: ['Categoria'],
};

// Categorie iniziali: scritte nella scheda "Categorie" solo se è vuota.
// Poi si cambiano direttamente nel foglio (una per riga; l'ordine è quello della lista nell'app).
var CATEGORIE_INIZIALI = ['Frigo', 'Congelatore', 'Scatolame', 'Snack', 'Colazione', 'Altro'];

// ============================================================
// 1) CONFIGURAZIONE — da eseguire UNA volta a mano dall'editor
// ============================================================

/**
 * Crea i fogli con le intestazioni (se mancano) e genera la chiave segreta.
 * La chiave compare nel "Registro di esecuzione" in basso.
 * Si può rieseguire senza problemi: non cancella nulla e non cambia la chiave.
 */
function configura() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(FOGLI).forEach(function (nome) {
    var foglio = ss.getSheetByName(nome) || ss.insertSheet(nome);
    var intestazioni = FOGLI[nome];
    foglio.getRange(1, 1, 1, intestazioni.length).setValues([intestazioni]).setFontWeight('bold');
    foglio.setFrozenRows(1);
    // Codice a barre come testo (altrimenti diventa 8,00E+12 o perde gli zeri iniziali)
    var colCodice = intestazioni.indexOf('CodiceBarre') + 1;
    if (colCodice > 0) foglio.getRange(2, colCodice, foglio.getMaxRows() - 1, 1).setNumberFormat('@');
    // Date in formato italiano
    intestazioni.forEach(function (titolo, i) {
      if (titolo.indexOf('Data') === 0 || titolo === 'Scadenza') {
        foglio.getRange(2, i + 1, foglio.getMaxRows() - 1, 1).setNumberFormat('dd/mm/yyyy');
      }
    });
  });
  // Categorie iniziali, solo se la scheda è ancora vuota
  var categorie = ss.getSheetByName('Categorie');
  if (categorie.getLastRow() < 2) {
    categorie.getRange(2, 1, CATEGORIE_INIZIALI.length, 1)
      .setValues(CATEGORIE_INIZIALI.map(function (c) { return [c]; }));
  }

  // Elimina il "Foglio1" vuoto creato da Google, se c'è
  ['Foglio1', 'Sheet1'].forEach(function (nome) {
    var f = ss.getSheetByName(nome);
    if (f && f.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(f);
  });

  var proprieta = PropertiesService.getScriptProperties();
  var chiave = proprieta.getProperty('CHIAVE');
  if (!chiave) {
    chiave = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
    proprieta.setProperty('CHIAVE', chiave);
  }
  Logger.log('Configurazione completata.');
  Logger.log('LA TUA CHIAVE SEGRETA (copiala nell\'app): ' + chiave);
}

/**
 * Da usare solo se la chiave è finita in mani sbagliate:
 * ne crea una nuova (poi va reinserita nell'app su ogni telefono).
 */
function cambiaChiave() {
  PropertiesService.getScriptProperties().deleteProperty('CHIAVE');
  configura();
}

// ============================================================
// 2) RICHIESTE DALL'APP
// ============================================================

/** Aprendo l'indirizzo dello script nel browser si vede solo questo messaggio. */
function doGet() {
  return rispondi({ ok: true, messaggio: 'Script Dispensa attivo. I dati sono accessibili solo dall\'app con la chiave.' });
}

/** Tutte le richieste dell'app arrivano qui. */
function doPost(e) {
  var richiesta;
  try {
    richiesta = JSON.parse(e.postData.contents);
  } catch (err) {
    return rispondi({ ok: false, errore: 'richiesta_non_valida' });
  }

  var chiaveGiusta = PropertiesService.getScriptProperties().getProperty('CHIAVE');
  if (!chiaveGiusta) return rispondi({ ok: false, errore: 'non_configurato' });
  if (!richiesta || richiesta.chiave !== chiaveGiusta) {
    Utilities.sleep(1000); // rallenta chi prova a indovinare la chiave
    return rispondi({ ok: false, errore: 'chiave_sbagliata' });
  }

  // Un'operazione alla volta, così due telefoni insieme non si pestano i piedi
  var lucchetto = LockService.getScriptLock();
  try {
    lucchetto.waitLock(15000);
  } catch (err) {
    return rispondi({ ok: false, errore: 'occupato' });
  }
  try {
    var azioni = {
      ping: azionePing,
      lista: azioneLista,
      aggiungi: azioneAggiungi,
      rimuovi: azioneRimuovi,
      ripristina: azioneRipristina,
      modifica: azioneModifica,
      nome: azioneNome,
    };
    var azione = azioni[richiesta.azione];
    if (!azione) return rispondi({ ok: false, errore: 'azione_sconosciuta' });
    return rispondi(azione(richiesta));
  } catch (err) {
    return rispondi({ ok: false, errore: 'errore_script', dettaglio: String(err && err.message || err) });
  } finally {
    lucchetto.releaseLock();
  }
}

// ---------- Azioni ----------

function azionePing() {
  return { ok: true, versioneScript: VERSIONE_SCRIPT, pezzi: leggiDispensa().length };
}

function azioneLista() {
  return rispostaConLista({});
}

/** Aggiunge alla risposta la lista aggiornata dei prodotti e l'elenco delle categorie. */
function rispostaConLista(risposta) {
  risposta.ok = true;
  risposta.prodotti = leggiDispensa();
  risposta.categorie = leggiCategorie();
  return risposta;
}

/** Aggiunge "pezzi" righe uguali e ricorda nome (e categoria, se indicata) per quel codice a barre. */
function azioneAggiungi(r) {
  var codice = pulisciCodice(r.codice);
  var nome = String(r.nome || '').trim();
  var scadenza = daTestoAData(r.scadenza);
  var pezzi = Math.max(1, Math.min(50, parseInt(r.pezzi, 10) || 1));
  if (!codice) return { ok: false, errore: 'codice_mancante' };
  if (!nome) return { ok: false, errore: 'nome_mancante' };
  if (!scadenza) return { ok: false, errore: 'scadenza_non_valida' };

  var oggi = oggiSenzaOra();
  var righe = [];
  for (var i = 0; i < pezzi; i++) {
    righe.push([nuovoId(), codice, nome, scadenza, oggi]);
  }
  var foglio = foglioDa('Dispensa');
  foglio.getRange(foglio.getLastRow() + 1, 1, righe.length, righe[0].length).setValues(righe);
  ricordaProdotto(codice, nome, r.categoria);
  return rispostaConLista({ aggiunti: pezzi });
}

/**
 * Toglie UN pezzo con quel codice: quello con la scadenza più vicina
 * (a parità di scadenza, quello entrato prima). Lo sposta nello Storico.
 * In alternativa si può indicare direttamente l'ID della riga.
 */
function azioneRimuovi(r) {
  var codice = pulisciCodice(r.codice);
  var id = String(r.id || '');
  var foglio = foglioDa('Dispensa');
  var dati = valoriDati(foglio);

  var scelta = -1;
  for (var i = 0; i < dati.length; i++) {
    var riga = dati[i];
    if (id ? String(riga[0]) !== id : pulisciCodice(riga[1]) !== codice) continue;
    if (scelta === -1 || confrontaPezzi(riga, dati[scelta]) < 0) scelta = i;
  }
  if (scelta === -1) return { ok: false, errore: 'non_trovato' };

  var rimossa = dati[scelta];
  foglioDa('Storico').appendRow(rimossa.slice(0, 5).concat([oggiSenzaOra()]));
  foglio.deleteRow(scelta + 2); // +2: intestazione e conteggio da 1
  return rispostaConLista({ rimosso: rigaInOggetto(rimossa) });
}

/**
 * "Annulla" dopo un OUT: riporta in Dispensa il pezzo con quell'ID tolto per ultimo
 * (lo cerca nello Storico, partendo dal fondo) e lo cancella dallo Storico.
 */
function azioneRipristina(r) {
  var id = String(r.id || '');
  if (!id) return { ok: false, errore: 'non_trovato' };
  var storico = foglioDa('Storico');
  var dati = valoriDati(storico);
  for (var i = dati.length - 1; i >= 0; i--) {
    if (String(dati[i][0]) !== id) continue;
    var riga = dati[i].slice(0, 5);
    var dispensa = foglioDa('Dispensa');
    dispensa.getRange(dispensa.getLastRow() + 1, 1, 1, 5).setValues([riga]);
    storico.deleteRow(i + 2);
    return rispostaConLista({ ripristinato: rigaInOggetto(riga) });
  }
  return { ok: false, errore: 'non_trovato' };
}

/**
 * Modifica una riga della lista (i pezzi indicati in "ids", tutti con lo stesso codice):
 * - nome: cambia il nome a TUTTI i pezzi con quel codice e nella memoria "Prodotti";
 * - scadenza: cambia la data ai pezzi indicati;
 * - quantita: porta i pezzi indicati a quel numero, aggiungendo pezzi uguali (entrati oggi)
 *   o cancellando quelli entrati per ultimi. È una CORREZIONE: i pezzi cancellati
 *   non vanno nello Storico (per "consumato" c'è l'azione rimuovi). 0 = cancella la riga;
 * - categoria: cambia la categoria del prodotto (scheda "Prodotti").
 * I campi non indicati restano come sono.
 */
function azioneModifica(r) {
  var ids = (r.ids || []).map(String);
  var foglio = foglioDa('Dispensa');
  var dati = valoriDati(foglio);
  var trovati = []; // indici delle righe (da 0) dei pezzi indicati
  for (var i = 0; i < dati.length; i++) {
    if (ids.indexOf(String(dati[i][0])) !== -1) trovati.push(i);
  }
  if (!trovati.length) return { ok: false, errore: 'non_trovato' };

  var codice = pulisciCodice(dati[trovati[0]][1]);
  var nome = String(dati[trovati[0]][2]);
  var scadenza = dati[trovati[0]][3];

  if (r.nome !== undefined) {
    var nuovoNome = String(r.nome || '').trim();
    if (!nuovoNome) return { ok: false, errore: 'nome_mancante' };
    if (nuovoNome !== nome) {
      for (var j = 0; j < dati.length; j++) {
        if (chiaveCodice(dati[j][1]) === chiaveCodice(codice)) foglio.getRange(j + 2, 3).setValue(nuovoNome);
      }
      nome = nuovoNome;
    }
  }
  if (r.scadenza !== undefined) {
    var nuovaScadenza = daTestoAData(r.scadenza);
    if (!nuovaScadenza) return { ok: false, errore: 'scadenza_non_valida' };
    trovati.forEach(function (k) { foglio.getRange(k + 2, 4).setValue(nuovaScadenza); });
    scadenza = nuovaScadenza;
  }
  ricordaProdotto(codice, nome, r.categoria);

  if (r.quantita !== undefined) {
    var voluti = Math.max(0, Math.min(50, parseInt(r.quantita, 10)));
    if (isNaN(voluti)) return { ok: false, errore: 'quantita_non_valida' };
    if (voluti > trovati.length) {
      var oggi = oggiSenzaOra(), nuove = [];
      for (var n = trovati.length; n < voluti; n++) nuove.push([nuovoId(), codice, nome, scadenza, oggi]);
      foglio.getRange(foglio.getLastRow() + 1, 1, nuove.length, 5).setValues(nuove);
    } else if (voluti < trovati.length) {
      // Cancella quelli entrati per ultimi; dal basso verso l'alto per non spostare le righe
      var daCancellare = trovati.slice().sort(function (a, b) {
        var ea = daDataATesto(dati[a][4]), eb = daDataATesto(dati[b][4]);
        return ea === eb ? b - a : (ea < eb ? 1 : -1);
      }).slice(0, trovati.length - voluti);
      daCancellare.sort(function (a, b) { return b - a; })
        .forEach(function (k) { foglio.deleteRow(k + 2); });
    }
  }
  return rispostaConLista({});
}

/** Restituisce nome e categoria ricordati per un codice a barre (o vuoti). */
function azioneNome(r) {
  var p = prodottoDa(r.codice);
  return { ok: true, nome: p ? p.nome : '', categoria: p ? p.categoria : '' };
}

// ---------- Funzioni di aiuto ----------

function rispondi(oggetto) {
  return ContentService.createTextOutput(JSON.stringify(oggetto)).setMimeType(ContentService.MimeType.JSON);
}

function foglioDa(nome) {
  var foglio = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(nome);
  if (!foglio) throw new Error('Manca il foglio "' + nome + '": esegui la funzione configura');
  return foglio;
}

/** Tutte le righe sotto l'intestazione, saltando quelle vuote. */
function valoriDati(foglio) {
  var ultima = foglio.getLastRow();
  if (ultima < 2) return [];
  return foglio.getRange(2, 1, ultima - 1, foglio.getLastColumn()).getValues();
}

function leggiDispensa() {
  // Categoria di ogni codice a barre, dalla scheda "Prodotti"
  // (se un codice compare su più righe, vale la prima categoria non vuota)
  var categoriaDi = {};
  valoriDati(foglioDa('Prodotti')).forEach(function (riga) {
    var k = chiaveCodice(riga[0]);
    if (!categoriaDi[k]) categoriaDi[k] = String(riga[2] === undefined ? '' : riga[2]).trim();
  });
  return valoriDati(foglioDa('Dispensa'))
    .filter(function (riga) { return riga[1] !== '' || riga[2] !== ''; })
    .map(function (riga) {
      var p = rigaInOggetto(riga);
      p.categoria = categoriaDi[chiaveCodice(p.codice)] || '';
      return p;
    })
    .sort(function (a, b) { return (a.scadenza || '9999').localeCompare(b.scadenza || '9999'); });
}

/** Elenco delle categorie, nell'ordine della scheda "Categorie" (vuoto se la scheda manca). */
function leggiCategorie() {
  var foglio = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Categorie');
  if (!foglio) return [];
  var visti = {};
  return valoriDati(foglio)
    .map(function (riga) { return String(riga[0]).trim(); })
    .filter(function (c) { return c && !visti[c] && (visti[c] = true); });
}

function rigaInOggetto(riga) {
  return {
    id: String(riga[0]),
    codice: pulisciCodice(riga[1]),
    nome: String(riga[2]),
    scadenza: daDataATesto(riga[3]),
    entrata: daDataATesto(riga[4]),
  };
}

/** Negativo se il pezzo "a" va tolto prima di "b". */
function confrontaPezzi(a, b) {
  var sa = daDataATesto(a[3]) || '9999', sb = daDataATesto(b[3]) || '9999';
  if (sa !== sb) return sa < sb ? -1 : 1;
  var ea = daDataATesto(a[4]) || '9999', eb = daDataATesto(b[4]) || '9999';
  return ea < eb ? -1 : ea > eb ? 1 : 0;
}

/**
 * Righe della scheda "Prodotti" per quel codice: { righe (numeri nel foglio), nome, categoria } o null.
 * Di solito è una riga sola; se il codice compare più volte (es. scritto a mano nel foglio,
 * o con/senza zeri iniziali) le considera tutte: nome e categoria sono i primi non vuoti.
 */
function prodottoDa(codice) {
  var k = chiaveCodice(codice);
  var dati = valoriDati(foglioDa('Prodotti'));
  var p = null;
  for (var i = 0; i < dati.length; i++) {
    if (chiaveCodice(dati[i][0]) !== k) continue;
    var nome = String(dati[i][1] || ''), categoria = String(dati[i][2] === undefined ? '' : dati[i][2]).trim();
    if (!p) p = { righe: [], nome: '', categoria: '', nomi: [], categorie: [] };
    p.righe.push(i + 2); p.nomi.push(nome); p.categorie.push(categoria);
    if (!p.nome) p.nome = nome;
    if (!p.categoria) p.categoria = categoria;
  }
  return p;
}

/** Ricorda nome e (se indicata, anche vuota) categoria di un codice a barre nella scheda "Prodotti". */
function ricordaProdotto(codice, nome, categoria) {
  var foglio = foglioDa('Prodotti');
  var p = prodottoDa(codice);
  var cat = categoria === undefined || categoria === null ? undefined : String(categoria).trim();
  if (!p) {
    foglio.appendRow([codice, nome, cat || '']);
    return;
  }
  // Aggiorna tutte le righe di quel codice, così restano d'accordo tra loro
  p.righe.forEach(function (riga, i) {
    if (p.nomi[i] !== nome) foglio.getRange(riga, 2).setValue(nome);
    if (cat !== undefined && cat !== p.categorie[i]) foglio.getRange(riga, 3).setValue(cat);
  });
}

/**
 * Codice per i confronti: senza zeri iniziali, così lo stesso prodotto letto come
 * UPC-A (12 cifre) o EAN-13 (13 cifre, con uno 0 davanti), o salvato come numero, combacia.
 */
function chiaveCodice(valore) {
  return pulisciCodice(valore).replace(/^0+/, '');
}

function pulisciCodice(valore) {
  return String(valore === undefined || valore === null ? '' : valore).replace(/[^0-9]/g, '');
}

function nuovoId() {
  return Utilities.getUuid().slice(0, 8);
}

function fusoOrario() {
  return SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
}

function oggiSenzaOra() {
  return daTestoAData(Utilities.formatDate(new Date(), fusoOrario(), 'yyyy-MM-dd'));
}

/** "2026-12-31" → data. Restituisce null se il testo non è una data valida. */
function daTestoAData(testo) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(testo || ''));
  if (!m) return null;
  // Mezzogiorno: così la data resta la stessa anche se i fusi orari di script e foglio differiscono
  var data = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
  return isNaN(data.getTime()) ? null : data;
}

/**
 * Valore di una cella → "2026-12-31".
 * Accetta date vere e anche testo scritto a mano tipo "31/12/2026".
 */
function daDataATesto(valore) {
  if (Object.prototype.toString.call(valore) === '[object Date]' && !isNaN(valore.getTime())) {
    return Utilities.formatDate(valore, fusoOrario(), 'yyyy-MM-dd');
  }
  var testo = String(valore || '').trim();
  var it = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/.exec(testo);
  if (it) return it[3] + '-' + ('0' + it[2]).slice(-2) + '-' + ('0' + it[1]).slice(-2);
  if (/^\d{4}-\d{2}-\d{2}$/.test(testo)) return testo;
  return '';
}
