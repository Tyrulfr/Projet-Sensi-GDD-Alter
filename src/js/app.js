/*
 * Application : pages, navigation et liaison moteur <-> interface.
 * window.GDD_CONFIG = { mode: 'web' } ou { mode: 'scorm', module: 'm01' }
 * window.GDD_CONTENU = { catalogue: {...}, modules: { m01: {...} } }
 */
(function (root) {
  'use strict';
  var GDD = root.GDD;
  var UI = GDD.ui, A = GDD.activites, h = UI.h;
  var config = root.GDD_CONFIG || { mode: 'web' };
  var contenu = root.GDD_CONTENU;
  var catalogue = contenu.catalogue;
  var modeScorm = config.mode === 'scorm';

  var etat = {
    moteurs: {},
    revele: {},          /* nombre de blocs affichés par leçon en cours */
    resultats: {},       /* résultat d'évaluation de la session */
    repasser: {},        /* évaluation en cours de nouvelle tentative */
    chrono: {},          /* nombre d'étapes affichées par chronologie */
    comparateur: {},     /* difficultés examinées et tableau « après » affiché, par comparateur */
    simulateur: {},      /* situation en cours et décisions prises, par simulateur */
    defi: {},            /* défi « une question à la fois » en cours : { i, codes, verifie } */
    final: {},           /* écran de synthèse affiché après le résultat, par évaluation */
    avertissement: null,
    session: null,       /* SCORM : 'terminee' après LMSFinish */
    focus: null,
    remarque: ''
  };

  var conteneur, annonces;

  /* ---------- Moteurs ---------- */

  function moteur(idModule) {
    if (etat.moteurs[idModule]) { return etat.moteurs[idModule]; }
    var module = contenu.modules[idModule];
    if (!module) { return null; }
    var m;
    if (modeScorm) {
      m = new GDD.Moteur(module, new GDD.TraceurScorm12({ debug: !!config.debug }));
      var info = m.demarrer();
      if (!info.ok) {
        m = new GDD.Moteur(module, new GDD.TraceurMemoire());
        m.demarrer();
        etat.avertissement = 'Aperçu hors plateforme : la connexion au LMS n\'a pas été trouvée. Votre progression ne sera pas enregistrée.';
      } else if (info.lectureSeule) {
        etat.avertissement = 'Mode consultation : la plateforme n\'enregistre pas de nouveaux résultats.';
      }
    } else {
      m = new GDD.Moteur(module, new GDD.TraceurLocal(catalogue.id, idModule, testeurActif()));
      var infoLocal = m.demarrer();
      if (!infoLocal.persistant) {
        etat.avertissement = 'Votre navigateur bloque l\'enregistrement local : la progression sera perdue à la fermeture.';
      }
    }
    etat.moteurs[idModule] = m;
    return m;
  }

  function infosModule(entree) {
    var m = entree.etat === 'disponible' ? contenu.modules[entree.id] : null;
    return m ? { id: m.id, numero: m.numero, titre: m.titre, duree: m.duree, objectif: m.objectif, disponible: true }
      : { id: entree.id, numero: entree.numero, titre: entree.titre, duree: entree.duree, objectif: entree.objectif, disponible: false };
  }

  /* ---------- Liens ---------- */

  function lienModule(id) { return modeScorm ? '#/' : '#/module/' + id; }
  function lienLecon(id, index) { return modeScorm ? '#/lecon/' + (index + 1) : '#/module/' + id + '/lecon/' + (index + 1); }
  function aller(lien) {
    if (root.location.hash === lien) { afficher(); } else { root.location.hash = lien; }
  }

  function lienFiche(mod) {
    var nom = 'fiche-memo-module-' + (mod.numero < 10 ? '0' : '') + mod.numero + '.html';
    return modeScorm ? nom : 'fiches/' + nom;
  }

  function blocFiche(mod) {
    return h('div', { class: 'bloc bloc-fiche' }, [
      h('p', { class: 'bloc-etiquette' }, [h('span', { 'aria-hidden': 'true', text: '📄 ' }), 'Fiche mémo']),
      h('h3', { text: mod.fiche.titre }),
      h('p', { text: 'À garder sous la main : les réflexes du module sur une page, à imprimer ou à enregistrer en PDF.' }),
      h('a', { class: 'bouton bouton-secondaire', href: lienFiche(mod), target: '_blank', rel: 'noopener' }, 'Ouvrir la fiche (nouvel onglet)')
    ]);
  }

  function lienBouton(texte, href, classe) {
    return h('a', { class: 'bouton ' + (classe || 'bouton-principal'), href: href }, texte);
  }

  function urlMedia(chemin) {
    var base = config.base || (modeScorm ? 'assets/' : 'src/');
    return base + String(chemin || '').replace(/^\//, '');
  }

  function modeAffichage(moduleId) {
    etat.affichage = etat.affichage || {};
    if (etat.affichage[moduleId]) { return etat.affichage[moduleId]; }
    var valeur = 'texte';
    try { valeur = root.localStorage.getItem('ups-gdd:v1:affichage:' + moduleId) || 'texte'; } catch (e) { valeur = 'texte'; }
    if (valeur !== 'video') { valeur = 'texte'; }
    etat.affichage[moduleId] = valeur;
    return valeur;
  }

  function choisirAffichage(moduleId, valeur) {
    etat.affichage = etat.affichage || {};
    etat.affichage[moduleId] = valeur === 'video' ? 'video' : 'texte';
    try { root.localStorage.setItem('ups-gdd:v1:affichage:' + moduleId, etat.affichage[moduleId]); } catch (e) { /* préférence non enregistrée */ }
    etat.focus = 'affichage-' + moduleId;
    annoncer(etat.affichage[moduleId] === 'video' ? 'Version vidéo.' : 'Version texte.');
    afficher();
  }

  function leconVideo(mod) {
    var trouve = null;
    (mod.lecons || []).some(function (l) {
      if (l.affichage && l.affichage.videos) { trouve = l; return true; }
      return false;
    });
    return trouve;
  }

  function interrupteurAffichage(moduleId, lecon, avecPortee) {
    var aff = (lecon && lecon.affichage) || {};
    var valeur = modeAffichage(moduleId);
    function bouton(id, libelle) {
      var actif = valeur === id;
      return h('button', {
        type: 'button',
        class: 'bouton ' + (actif ? 'bouton-principal' : 'bouton-secondaire'),
        'aria-pressed': actif ? 'true' : 'false',
        onclick: function () { if (!actif) { choisirAffichage(moduleId, id); } }
      }, libelle);
    }
    return h('div', { class: 'affichage', id: 'affichage-' + moduleId, tabindex: '-1' }, [
      h('div', { class: 'affichage-choix', role: 'group', 'aria-label': 'Choisir la version' }, [
        bouton('texte', aff.texte || 'Version texte'),
        bouton('video', aff.video || 'Version vidéo')
      ]),
      avecPortee && aff.portee ? h('p', { class: 'affichage-aide', text: aff.portee }) : null
    ]);
  }

  /* ---------- Carnet des données ---------- */

  function carnetOuvert() {
    if (etat.carnetOuvert === undefined) {
      try { etat.carnetOuvert = root.localStorage.getItem(CLE_CARNET) === '1'; }
      catch (e) { etat.carnetOuvert = false; }
    }
    return !!etat.carnetOuvert;
  }

  function basculerCarnet() {
    etat.carnetOuvert = !carnetOuvert();
    if (etat.carnetOuvert) { etat.carnetNouveau = false; }
    try { root.localStorage.setItem(CLE_CARNET, etat.carnetOuvert ? '1' : '0'); } catch (e) { /* préférence non enregistrée */ }
    etat.focus = etat.carnetOuvert ? 'carnet-titre' : 'carnet-interrupteur';
    afficher();
  }

  function sourcesCarnet() {
    var list = [];
    Object.keys(contenu.modules).forEach(function (id) {
      (contenu.modules[id].lecons || []).forEach(function (l) {
        (l.blocs || []).forEach(function (b) {
          if (b.type === 'decision') {
            var effets = {};
            (b.choix || []).forEach(function (c) {
              if (c.trace || c.etat) { effets[c.id] = { trace: c.trace || '', etat: c.etat || '' }; }
            });
            list.push({ id: b.id, donnee: b.donnee, effets: effets });
          } else if (b.type === 'activite' && b.carnet) {
            list.push({ id: b.ref, donnee: b.carnet.donnee, effets: b.carnet.effets || {} });
          } else if (b.type === 'simulateur') {
            (b.scenarios || []).forEach(function (s) {
              if (s.carnet) { list.push({ id: s.id, donnee: s.carnet.donnee, effets: s.carnet.effets || {} }); }
            });
          }
        });
      });
    });
    return list;
  }

  function contexteCarnet() {
    var vues = {};
    var choix = {};
    catalogue.modules.forEach(function (entree) {
      var brut = null;
      if (etat.moteurs[entree.id]) { brut = etat.moteurs[entree.id].etat; }
      else if (!modeScorm) {
        var sauve = GDD.TraceurLocal.lire(catalogue.id, entree.id, testeurActif());
        if (sauve && sauve.etat) {
          try { brut = JSON.parse(sauve.etat); } catch (e) { brut = null; }
        }
      }
      if (!brut) { return; }
      (brut.s || []).forEach(function (id) { vues[id] = true; });
      Object.keys(brut.c || {}).forEach(function (k) { choix[k] = brut.c[k]; });
    });
    var numero = modeScorm && contenu.modules[config.module] ? contenu.modules[config.module].numero : null;
    return { vues: vues, choix: choix, etabliesAvant: numero };
  }

  function marquerCarnetNouveau() {
    if (!carnetOuvert()) { etat.carnetNouveau = true; }
  }

  function optionsCarnet() {
    return {
      def: catalogue.carnet,
      ouvert: carnetOuvert(),
      nouveau: !!etat.carnetNouveau,
      entrees: GDD.carnet.assembler(catalogue.carnet, sourcesCarnet(), contexteCarnet()),
      basculer: basculerCarnet
    };
  }

  /* Bouton « Les données en jeu » retiré de l'écran. Copie et remise en route : archive/carnet-donnees/. */
  function avecCarnet(vue) {
    return vue;
  }

  function rafraichirCarnet() {
    var ancien = document.getElementById('carnet');
    if (!ancien || !catalogue.carnet) { return; }
    ancien.replaceWith(UI.carnet(optionsCarnet()));
  }

  function annoncer(texte) {
    annonces.textContent = '';
    root.setTimeout(function () { annonces.textContent = texte; }, 50);
  }

  /* ---------- Gabarit ---------- */

  /* ---------- Profils testeurs (site web uniquement) ---------- */

  var CLE_PROFIL = 'ups-gdd:v1:profil';
  var CLE_CARNET = 'ups-gdd:v1:carnet-ouvert';

  function testeurActif() {
    if (modeScorm) { return null; }
    try { return root.localStorage.getItem(CLE_PROFIL); } catch (e) { return null; }
  }

  function profilActif() {
    var id = testeurActif();
    return (catalogue.testeurs || []).filter(function (t) { return t.id === id; })[0] || null;
  }

  function oublierMoteurs() {
    etat.moteurs = {}; etat.revele = {}; etat.resultats = {}; etat.repasser = {};
    etat.chrono = {}; etat.comparateur = {}; etat.simulateur = {}; etat.defi = {}; etat.final = {};
  }

  function choisirTesteur(id) {
    if (testeurActif() === id) { return; }
    try { root.localStorage.setItem(CLE_PROFIL, id); } catch (e) { /* enregistrement indisponible */ }
    oublierMoteurs();
  }

  function bilanTesteur(id) {
    var commences = 0, termines = 0, total = 0;
    catalogue.modules.forEach(function (e) {
      if (e.etat !== 'disponible' || !contenu.modules[e.id]) { return; }
      total++;
      var s = GDD.TraceurLocal.lire(catalogue.id, e.id, id);
      var c = s && s.statut && s.statut.completion;
      if (c && c !== 'non-commence') { commences++; }
      if (c === 'termine') { termines++; }
    });
    return { commences: commences, termines: termines, total: total };
  }

  function reinitialiserTesteur(t) {
    if (!root.confirm('Réinitialiser l\'avancement de ' + t.nom + ' ? Les autres profils ne sont pas touchés.')) { return; }
    GDD.TraceurLocal.effacerTesteur(catalogue.id, t.id);
    if (testeurActif() === t.id) { oublierMoteurs(); }
    afficher();
    annoncer('Avancement de ' + t.nom + ' réinitialisé.');
  }

  function entete() {
    var titre = modeScorm
      ? h('span', { class: 'entete-titre', text: catalogue.titre })
      : h('a', { class: 'entete-titre', href: '#/', text: catalogue.titre });
    var profil = profilActif();
    var nav = modeScorm ? null : h('nav', { 'aria-label': 'Navigation principale' }, h('ul', null, [
      h('li', null, h('a', { href: '#/' }, 'Accueil')),
      h('li', null, h('a', { href: '#/testeurs' }, 'Testeurs')),
      h('li', null, h('a', { href: profil ? '#/parcours' : '#/testeurs' }, 'Parcours')),
      profil ? h('li', null, h('a', { href: '#/evaluation' }, 'Évaluation')) : null,
      profil ? h('li', null, h('span', { class: 'entete-profil', text: profil.nom })) : null
    ]));
    return h('div', { class: 'entete-inner' }, [
      h('div', null, [h('span', { class: 'entete-institution', text: catalogue.institution }), titre]),
      nav
    ]);
  }

  function avertissement() {
    if (etat.avertissement) {
      return h('p', { class: 'note note-alerte', role: 'note' }, etat.avertissement);
    }
    if (!modeScorm) {
      return h('p', { class: 'note', role: 'note' },
        'Version test');
    }
    return null;
  }

  /* ---------- Pages ---------- */

  function pageAccueil() {
    var modules = catalogue.modules.map(infosModule);
    var dureeTotale = modules.reduce(function (s, m) { return s + (m.duree || 0); }, 0);

    document.title = catalogue.titre;
    return [
      h('section', { class: 'hero' }, [
        h('p', { class: 'hero-surtitre', text: catalogue.sousTitre }),
        h('h1', { tabindex: '-1', text: catalogue.titre }),
        h('div', { class: 'hero-intro', html: GDD.util.richText(catalogue.introduction) }),
        h('ul', { class: 'hero-infos' }, [
          h('li', null, [h('strong', null, 'Durée : '), 'environ ' + dureeTotale + ' minutes']),
          h('li', null, [h('strong', null, 'Format : '), modules.length + ' modules courts, à suivre dans l\'ordre']),
          h('li', null, [h('strong', null, 'Public : '), catalogue.public])
        ]),
        h('div', { class: 'actions' }, lienBouton('Choisir un profil de bêta-test', '#/testeurs'))
      ]),
      avertissement(),
      h('section', { class: 'carte' }, [
        h('h2', { text: 'À l\'issue de la formation, vous saurez' }),
        h('ul', { class: 'liste-objectifs' }, catalogue.objectifs.map(function (o) { return h('li', { text: o }); }))
      ])
    ];
  }

  function listeModules(niveauTitre) {
    var liste = h('ol', { class: 'liste-modules' });
    catalogue.modules.map(infosModule).forEach(function (mi) {
      var st = mi.disponible ? moteur(mi.id).statut() : null;
      liste.appendChild(h('li', { class: 'carte carte-module' + (mi.disponible ? '' : ' est-a-venir') }, [
        h('div', { class: 'carte-module-entete' }, [
          h('span', { class: 'carte-module-numero', text: 'Module ' + mi.numero }),
          st ? UI.badge(st) : h('span', { class: 'badge badge-a-venir', text: 'En préparation' })
        ]),
        h(niveauTitre, { class: 'carte-module-titre', text: mi.titre }),
        h('p', { text: mi.objectif }),
        h('p', { class: 'carte-module-duree', text: 'Durée estimée : ' + mi.duree + ' min' }),
        st ? UI.barreProgression(st.progression, 'Progression du module ' + mi.numero) : null,
        st && st.score !== null ? h('p', { class: 'carte-module-score', text: st.seuil === null
          ? 'Résultat de l\'évaluation : ' + st.score + ' %. Il ne décide pas si le module est terminé.'
          : 'Meilleur score : ' + st.score + ' %' }) : null,
        mi.disponible ? h('div', { class: 'actions' }, lienBouton(st.completion === 'non-commence' ? 'Commencer' : 'Accéder au module', lienModule(mi.id))) : null
      ]));
    });
    return liste;
  }

  /* ---------- Parcours complet et reconnaissance (site web) ---------- */

  function infoModuleCatalogue(id) {
    var entree = catalogue.modules.filter(function (e) { return e.id === id; })[0] || {};
    var mod = contenu.modules[id];
    return {
      numero: entree.numero, titre: (mod && mod.titre) || entree.titre,
      accessible: !modeScorm && entree.etat === 'disponible' && !!mod
    };
  }

  function etatParcours() {
    var r = catalogue.reconnaissance || {};
    var conditions = r.conditions || {};
    var total = catalogue.modules.length, commences = 0, termines = 0;
    catalogue.modules.forEach(function (e) {
      if (e.etat !== 'disponible' || !contenu.modules[e.id]) { return; }
      var st = moteur(e.id).statut();
      if (st.completion !== 'non-commence') { commences++; }
      if (st.completion === 'termine') { termines++; }
    });
    var stFinal = r.moduleFinal && contenu.modules[r.moduleFinal] ? moteur(r.moduleFinal).statut() : null;
    var finalTermine = !!stFinal && stFinal.completion === 'termine';
    var finalReussi = finalTermine && (stFinal.seuil === null || stFinal.reussite === 'reussi');
    var tousOk = conditions.tousLesModules === false || termines === total;
    var finalOk = !r.moduleFinal || (conditions.reussiteModuleFinal === false ? finalTermine : finalReussi);
    return {
      total: total, commences: commences, termines: termines, final: stFinal,
      finalTermine: finalTermine, finalReussi: finalReussi, conditions: conditions,
      termine: tousOk && finalOk,
      enCours: commences > 0
    };
  }

  function texteMissionFinale(st) {
    if (!st || st.completion === 'non-commence') { return 'non commencée'; }
    if (st.completion !== 'termine') { return 'en cours'; }
    var score = ' (score retenu : ' + st.score + ' %)';
    if (st.reussite === 'reussi') { return 'seuil de réussite atteint' + score; }
    if (st.reussite === 'echoue') { return 'seuil de réussite non atteint' + score; }
    return 'terminée' + score;
  }

  function carteReconnaissance(p, niveauTitre) {
    var r = catalogue.reconnaissance;
    if (!r) { return null; }
    var finale = r.moduleFinal ? infoModuleCatalogue(r.moduleFinal) : null;
    var contenuCarte;
    if (p.termine) {
      contenuCarte = h('div', { class: 'reconnaissance-badge' }, [
        h('span', { class: 'reconnaissance-icone', 'aria-hidden': 'true', text: '★' }),
        h('div', null, [
          h('p', { class: 'reconnaissance-nom', text: r.titre }),
          h('p', { text: 'Parcours de sensibilisation terminé (selon les données de ce navigateur).' })
        ])
      ]);
    } else {
      contenuCarte = h('div', null, [
        h('p', { text: 'Pour afficher la reconnaissance « ' + r.titre + ' » :' }),
        h('ul', { class: 'liste-conditions' }, [
          p.conditions.tousLesModules === false ? null
            : h('li', null, [h('span', { 'aria-hidden': 'true', text: p.termines === p.total ? '✓ ' : '○ ' }),
              'terminer les ' + p.total + ' modules (' + p.termines + ' sur ' + p.total + ' pour l\'instant)']),
          finale ? h('li', null, [h('span', { 'aria-hidden': 'true', text: (p.conditions.reussiteModuleFinal === false ? p.finalTermine : p.finalReussi) ? '✓ ' : '○ ' }),
            p.conditions.reussiteModuleFinal === false ? 'terminer le cas de synthèse (module ' + finale.numero + ')'
              : 'atteindre le seuil de réussite du cas de synthèse (module ' + finale.numero + ')']) : null
        ])
      ]);
    }
    return h('div', { class: 'reconnaissance' + (p.termine ? ' est-obtenue' : '') }, [
      h(niveauTitre, { text: 'Reconnaissance du parcours' }),
      contenuCarte,
      r.mention ? h('p', { class: 'reconnaissance-mention', text: r.mention }) : null
    ]);
  }

  function carteParcours(niveauTitre) {
    if (modeScorm) { return null; }
    var p = etatParcours();
    var finale = catalogue.reconnaissance && catalogue.reconnaissance.moduleFinal;
    var sousTitre = niveauTitre === 'h2' ? 'h3' : 'h4';
    return h('section', { class: 'carte carte-parcours', 'aria-label': 'Ma progression dans la formation' }, [
      h(niveauTitre, { text: 'Ma progression dans la formation' }),
      h('ul', { class: 'parcours-etat' }, [
        h('li', null, [h('strong', null, 'Modules commencés : '), p.commences + ' sur ' + p.total]),
        h('li', null, [h('strong', null, 'Modules terminés : '), p.termines + ' sur ' + p.total]),
        finale ? h('li', null, [h('strong', null, 'Cas de synthèse (module ' + infoModuleCatalogue(finale).numero + ') : '), texteMissionFinale(p.final)]) : null,
        h('li', null, [h('strong', null, 'Parcours : '), p.termine ? 'terminé' : (p.enCours ? 'en cours' : 'non commencé')])
      ]),
      carteReconnaissance(p, sousTitre)
    ]);
  }

  function sectionTelechargements() {
    var exports = config.exports || {};
    var ids = Object.keys(exports);
    if (!ids.length) { return null; }
    return h('section', { class: 'carte' }, [
      h('h2', { text: 'Packages SCORM 1.2 (administrateurs de plateforme)' }),
      h('p', { text: 'Chaque module est disponible sous forme d\'archive à importer dans un LMS (Moodle, eCampus).' }),
      h('ul', null, ids.map(function (id) {
        var mod = contenu.modules[id];
        return h('li', null, h('a', { href: exports[id], download: '' }, 'Module ' + mod.numero + ' : ' + mod.titre + ' (ZIP)'));
      }))
    ]);
  }

  function pageTesteurs() {
    document.title = 'Testeurs - ' + catalogue.titre;
    var liste = h('ol', { class: 'liste-modules' });
    (catalogue.testeurs || []).forEach(function (t) {
      var bilan = bilanTesteur(t.id);
      var commence = bilan.commences > 0;
      liste.appendChild(h('li', { class: 'carte carte-module carte-testeur' + (profilActif() && profilActif().id === t.id ? ' est-actif' : '') }, [
        h('p', { class: 'carte-module-numero', text: 'Profil de bêta-test' }),
        h('h2', { class: 'carte-module-titre', text: t.nom }),
        h('p', { class: 'carte-module-duree', text: commence
          ? (bilan.termines
            ? bilan.termines + ' module' + (bilan.termines > 1 ? 's terminés' : ' terminé') + ' sur ' + bilan.total
            : bilan.commences + ' module' + (bilan.commences > 1 ? 's commencés' : ' commencé') + ' sur ' + bilan.total)
          : 'Pas encore commencé' }),
        UI.barreProgression(
          bilan.total ? Math.round((bilan.termines / bilan.total) * 100) : 0,
          'Avancement de ' + t.nom + ' : ' + bilan.termines + ' modules terminés sur ' + bilan.total,
          bilan.termines + ' / ' + bilan.total
        ),
        h('div', { class: 'actions' }, [
          h('button', {
            type: 'button', class: 'bouton bouton-principal',
            onclick: function () { choisirTesteur(t.id); aller('#/parcours'); }
          }, commence ? 'Reprendre le parcours' : 'Commencer le parcours'),
          h('button', {
            type: 'button', class: 'bouton bouton-secondaire',
            onclick: function () { reinitialiserTesteur(t); }
          }, 'Réinitialiser l\'avancement')
        ])
      ]));
    });
    return [
      h('h1', { tabindex: '-1', text: 'Choisissez votre profil de bêta-test' }),
      h('p', { class: 'chapo', text: 'Dix profils pour l\'essai. Chacun a sa propre progression, comme un apprenant distinct. Sur le parcours, suivez les modules dans l\'ordre proposé : chacun prépare le suivant. Vous pouvez aussi en ouvrir un sans avoir fini les précédents. Les modules 6 et 7 reprennent l\'ensemble.' }),
      h('p', { class: 'note', role: 'note' }, 'Ce n\'est pas une connexion : le profil est mémorisé dans ce navigateur. Réinitialiser un profil ne touche pas les autres. Dans un LMS, c\'est la plateforme qui distingue les apprenants ; les packages SCORM ne changent pas.'),
      liste
    ];
  }

  function pageParcours() {
    var profil = profilActif();
    document.title = 'Parcours - ' + catalogue.titre;
    return [
      h('p', { class: 'fil' }, h('a', { href: '#/testeurs' }, '← Testeurs')),
      h('h1', { tabindex: '-1', text: 'Parcours de formation' }),
      profil ? h('p', { class: 'chapo', text: 'Profil : ' + profil.nom + '. Vous bêta-testez cette version. Suivez les modules dans l\'ordre proposé : chacun prépare le suivant. Vous pouvez aussi en ouvrir un sans avoir fini les précédents ; votre progression reste sur ce profil. Les modules 6 et 7 reprennent l\'ensemble.' }) : null,
      avertissement(),
      carteParcours('h2'),
      listeModules('h2'),
      profil ? carteEvaluation(profil) : null,
      sectionTelechargements(),
      profil ? h('div', { class: 'actions actions-discretes' }, h('button', {
        type: 'button', class: 'bouton bouton-lien',
        onclick: function () { reinitialiserTesteur(profil); }
      }, 'Réinitialiser l\'avancement de ' + profil.nom)) : null
    ];
  }

  function evaluationDu(profil) {
    var sauve = GDD.evaluation.lire(catalogue.id, profil.id);
    return GDD.evaluation.noter(sauve && sauve.reponses);
  }

  function carteEvaluation(profil) {
    var note = evaluationDu(profil);
    return h('section', { class: 'carte' }, [
      h('h2', { text: 'Évaluation du dispositif' }),
      h('p', { text: 'Quatorze questions, en quatre volets : utilité, difficulté, navigation, suite que vous donneriez. Ce n\'est pas une note de réussite.' }),
      h('p', { text: note.complet ? 'Vos quatre moyennes sont enregistrées sur ce profil.' : 'Vous pouvez répondre en plusieurs fois : chaque réponse est gardée sur ce profil.' }),
      lienBouton(note.complet ? 'Revoir le questionnaire' : 'Répondre au questionnaire', '#/evaluation')
    ]);
  }

  function libellePoint(question, valeur) {
    var points = question.echelle.points;
    var mot = points ? points[valeur - question.echelle.min] : (valeur === question.echelle.min ? question.echelle.libelleMin : (valeur === question.echelle.max ? question.echelle.libelleMax : ''));
    return mot ? valeur + ', ' + mot : String(valeur);
  }

  function moyenneFr(n) {
    return n.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  }

  function blocResultats(note, reponses) {
    if (!note.complet) {
      var manquantes = GDD.evaluation.questions().filter(function (q) {
        var n = Number(reponses[q.id]);
        return !isFinite(n) || n < q.echelle.min || n > q.echelle.max;
      }).length;
      return h('p', { class: 'note', role: 'status', text: manquantes + ' question' + (manquantes > 1 ? 's' : '') + ' restante' + (manquantes > 1 ? 's' : '') + '. Les moyennes s\'affichent quand les quatre volets sont complets.' });
    }
    return h('section', { class: 'evaluation-resultats', 'aria-label': 'Moyennes par volet' }, note.dimensions.map(function (d) {
      return h('article', { class: 'carte evaluation-resultat' }, [
        h('h2', { text: d.titre }),
        h('p', { class: 'evaluation-moyenne', text: moyenneFr(d.moyenne) + ' / ' + d.max }),
        h('p', { class: 'evaluation-lecture', text: d.source + '. ' + d.lecture })
      ]);
    }));
  }

  function pageQuestionnaire() {
    var profil = profilActif();
    var sauve = GDD.evaluation.lire(catalogue.id, profil.id);
    var reponses = Object.assign({}, (sauve && sauve.reponses) || {});
    var bilan = h('div', { id: 'evaluation-bilan' });
    document.title = 'Évaluation - ' + catalogue.titre;

    function dessinerBilan() {
      var suivant = blocResultats(GDD.evaluation.noter(reponses), reponses);
      bilan.innerHTML = '';
      bilan.appendChild(suivant);
    }

    var formulaire = h('form', {
      onsubmit: function (e) { e.preventDefault(); }
    });
    GDD.evaluation.dimensions.forEach(function (d) {
      var champ = h('fieldset', { class: 'evaluation-dimension' }, [
        h('legend', { text: d.titre }),
        h('p', { class: 'evaluation-aide', text: 'De ' + d.echelle.min + ', ' + d.echelle.libelleMin + ', à ' + d.echelle.max + ', ' + d.echelle.libelleMax + '.' })
      ]);
      d.items.forEach(function (item) {
        var question = { echelle: d.echelle };
        var nom = 'evaluation-' + item.id;
        var choix = h('div', { class: 'echelle' });
        for (var v = d.echelle.min; v <= d.echelle.max; v++) {
          var coche = Number(reponses[item.id]) === v;
          choix.appendChild(h('label', { class: 'echelle-choix' }, [
            h('input', {
              type: 'radio', name: nom, value: String(v), checked: coche ? 'checked' : null,
              'aria-label': libellePoint(question, v),
              onchange: function (e) {
                reponses[item.id] = Number(e.target.value);
                var ok = GDD.evaluation.enregistrer(catalogue.id, profil.id, reponses);
                dessinerBilan();
                annoncer(ok ? 'Réponse enregistrée pour ' + profil.nom + '.' : 'Le navigateur n\'a pas enregistré la réponse.');
              }
            }),
            h('span', { class: 'echelle-note', 'aria-hidden': 'true', text: String(v) })
          ]));
        }
        champ.appendChild(h('fieldset', { class: 'evaluation-question' }, [
          h('legend', { text: item.enonce }),
          choix
        ]));
      });
      formulaire.appendChild(champ);
    });
    dessinerBilan();

    return [
      h('p', { class: 'fil' }, h('a', { href: '#/parcours' }, '← Parcours')),
      h('h1', { tabindex: '-1', text: 'Évaluation de la formation' }),
      h('p', { class: 'chapo', text: 'Profil : ' + profil.nom + '. Quatorze questions pour le bêta-test, sans bonne réponse. Ce questionnaire ne mesure pas ce que vous avez retenu : le module 7 s\'en charge.' }),
      h('p', { class: 'note', role: 'note' }, 'Réponses gardées dans ce navigateur, pour ce profil seulement. Elles ne sont pas envoyées à une plateforme.'),
      formulaire,
      bilan
    ];
  }

  function pageModule(m) {
    var mod = m.module;
    var st = m.statut();
    document.title = mod.titre + ' - ' + catalogue.titre;
    var position = m.etat.p;
    var libelleAction = st.completion === 'non-commence' ? 'Commencer le module'
      : (st.completion === 'termine' ? 'Revoir le module' : 'Reprendre où j\'en étais');
    var cible = st.completion === 'termine' ? 0 : position;

    var lecons = h('ol', { class: 'liste-lecons' });
    m.lecons.forEach(function (l, i) {
      var accessible = m.estAccessible(i);
      var vue = m.estVue(l.id);
      var res = l.type === 'evaluation' ? m.resultatEvaluation(l.id) : null;
      var etatTexte = vue ? (res ? 'Fait : meilleur score ' + res.b + ' %' : 'Terminée') : (accessible ? 'À faire' : 'Disponible après les leçons précédentes');
      lecons.appendChild(h('li', { class: 'lecon-item' + (vue ? ' est-vue' : '') + (accessible ? '' : ' est-verrouillee') }, [
        h('span', { class: 'lecon-icone', 'aria-hidden': 'true', text: vue ? '✓' : (accessible ? '○' : '🔒') }),
        h('span', { class: 'lecon-libelle' }, [
          accessible ? h('a', { href: lienLecon(mod.id, i), text: l.titre }) : h('span', { text: l.titre }),
          h('span', { class: 'lecon-etat', text: ' : ' + etatTexte })
        ])
      ]));
    });

    return [
      modeScorm ? null : h('p', { class: 'fil' }, h('a', { href: '#/parcours' }, '← Parcours')),
      h('p', { class: 'surtitre', text: 'Module ' + mod.numero }),
      h('h1', { tabindex: '-1', text: mod.titre }),
      leconVideo(mod) ? interrupteurAffichage(mod.id, leconVideo(mod), true) : null,
      mod.sousTitre ? h('p', { class: 'chapo', text: mod.sousTitre }) : null,
      h('p', { class: mod.sousTitre ? null : 'chapo', text: mod.objectif }),
      avertissement(),
      h('section', { class: 'carte carte-statut', 'aria-label': 'Ma progression' }, [
        h('div', { class: 'carte-statut-ligne' }, [UI.badge(st), h('span', { text: 'Durée estimée : ' + mod.duree + ' min' })]),
        UI.barreProgression(st.progression, 'Progression du module'),
        st.score !== null ? h('p', { text: st.seuil === null
          ? 'Résultat de l\'évaluation : ' + st.score + ' %. Il ne décide pas si le module est terminé.'
          : 'Meilleur score : ' + st.score + ' % (seuil de réussite : ' + st.seuil + ' %)' }) : null,
        h('div', { class: 'actions' }, lienBouton(libelleAction, lienLecon(mod.id, cible)))
      ]),
      h('section', { class: 'carte' }, [
        h('h2', { text: 'Dans ce module, vous allez apprendre à' }),
        h('ul', { class: 'liste-objectifs' }, mod.objectifsSpecifiques.map(function (o) { return h('li', { text: o.texte }); }))
      ]),
      h('section', { class: 'carte' }, [h('h2', { text: 'Étapes du module' }), lecons])
    ];
  }

  function enteteLecon(m, index, etape) {
    var l = m.lecons[index];
    var nbLecons = m.lecons.filter(function (x) { return x.type === 'lecon'; }).length;
    var rang = m.lecons.slice(0, index + 1).filter(function (x) { return x.type === 'lecon'; }).length;
    return h('div', { class: 'lecon-entete' }, [
      h('p', { class: 'fil' }, h('a', { href: lienModule(m.module.id) }, '← Module ' + m.module.numero + ' : ' + m.module.titre)),
      l.affichage ? interrupteurAffichage(m.module.id, l, false) : null,
      h('p', { class: 'surtitre', text: l.type === 'lecon' ? 'Leçon ' + rang + ' sur ' + nbLecons : (l.surtitre || 'Évaluation') }),
      h('h1', { tabindex: '-1', text: l.titre }),
      etape ? h('p', { class: 'etape', text: 'Étape ' + etape.courante + ' sur ' + etape.total }) : null,
      UI.barreProgression(m.statut().progression, 'Progression du module')
    ]);
  }

  function navigationLecon(m, index) {
    var mod = m.module;
    var suivante = m.lecons[index + 1];
    return h('nav', { class: 'nav-lecon', 'aria-label': 'Navigation entre les leçons' }, [
      index > 0 ? lienBouton('← Précédent', lienLecon(mod.id, index - 1), 'bouton-secondaire') : lienBouton('← Retour au module', lienModule(mod.id), 'bouton-secondaire'),
      suivante ? lienBouton(suivante.type === 'evaluation' ? (suivante.libelleAcces || 'Passer au quiz') + ' →' : 'Leçon suivante →', lienLecon(mod.id, index + 1))
        : lienBouton('Retour au module', lienModule(mod.id))
    ]);
  }

  function pageLecon(m, index) {
    var l = m.lecons[index];
    if (!l) { return pageIntrouvable(); }
    if (!m.estAccessible(index)) {
      return [
        h('h1', { tabindex: '-1', text: l.titre }),
        h('p', { class: 'note' }, 'Cette étape sera disponible lorsque vous aurez parcouru les leçons précédentes.'),
        lienBouton('Retour au module', lienModule(m.module.id))
      ];
    }
    m.definirPosition(index);
    document.title = l.titre + ' - ' + m.module.titre;
    if (l.type === 'evaluation') { return pageEvaluation(m, index); }

    var total = l.blocs.length;
    var videos = modeAffichage(m.module.id) === 'video' && l.affichage && l.affichage.videos ? l.affichage.videos : null;
    var plan = GDD.planLecon(l, !!videos);
    var dejaVue = m.estVue(l.id);
    var dernierRepondu = -1;
    l.blocs.forEach(function (b, i) {
      if (b.type === 'activite' && m.reponseEnregistree(b.ref)) { dernierRepondu = i; }
    });
    var nb = dejaVue ? total : Math.min(Math.max(etat.revele[l.id] || 1, dernierRepondu + 1), total);
    var etapesVisibles = plan.filter(function (e) { return e.index < nb; });
    var bloque = null;

    var blocs = h('div', { class: 'lecon-blocs' });
    etapesVisibles.forEach(function (etape) {
      var b = etape.blocs[0];
      var i = etape.index;
      var el;
      if (etape.groupe) {
        var g = videos.groupes[etape.groupe];
        el = h('div', { class: 'bloc' }, [UI.video(urlMedia(g.src), { titre: g.titre })]);
      } else if (videos && b.type === 'situation' && videos.situation) {
        el = h('div', { class: 'bloc bloc-situation' }, [
          h('p', { class: 'bloc-etiquette' }, [h('span', { 'aria-hidden': 'true', text: '💬 ' }), 'Situation']),
          UI.video(urlMedia(videos.situation), { titre: 'La situation' })
        ]);
      } else if (b.type === 'chronologie') {
        var cle = l.id + '-' + i;
        var enCours = !dejaVue && i === nb - 1;
        var visibles = enCours ? (etat.chrono[cle] || 1) : b.etapes.length;
        if (visibles < b.etapes.length) { bloque = 'Découvre toutes les étapes du scénario pour continuer.'; }
        el = UI.chronologie(b, {
          visibles: visibles,
          prefixeId: 'chrono-' + cle,
          suivante: function () {
            etat.chrono[cle] = visibles + 1;
            etat.focus = 'chrono-' + cle + '-' + visibles;
            afficher();
          }
        });
      } else if (b.type === 'comparateur') {
        var cleComp = l.id + '-' + i;
        var enCoursComp = !dejaVue && i === nb - 1;
        var etatComp = etat.comparateur[cleComp] || (etat.comparateur[cleComp] = { explores: {}, apres: !enCoursComp });
        if (!enCoursComp) { etatComp.apres = true; }
        if (!etatComp.apres) { bloque = 'Examine toutes les difficultés, puis affiche la version améliorée pour continuer.'; }
        el = UI.comparateur(b, {
          etat: etatComp,
          prefixeId: 'comp-' + cleComp,
          afficherApres: function () {
            etatComp.apres = true;
            etat.focus = 'comp-' + cleComp + '-apres-zone';
            afficher();
            annoncer('Tableau mieux structuré affiché.');
          }
        });
      } else if (b.type === 'simulateur') {
        var cleSim = l.id + '-' + i;
        var enCoursSim = !dejaVue && i === nb - 1;
        var etatSim = etat.simulateur[cleSim] || (etat.simulateur[cleSim] = { i: 0, choix: {}, termine: !enCoursSim });
        if (!enCoursSim) { etatSim.termine = true; }
        if (!etatSim.termine) { bloque = 'Traite toutes les situations de l\'activité pour continuer.'; }
        el = UI.simulateur(b, {
          etat: etatSim,
          prefixeId: 'sim-' + cleSim,
          surChoix: function (scenario, idChoix) {
            if (!scenario.carnet) { return; }
            m.choisirCarnet(scenario.id, idChoix);
            marquerCarnetNouveau();
            rafraichirCarnet();
          },
          surRecommencer: function () {
            if (!enCoursSim) { return; }
            b.scenarios.forEach(function (s) { if (s.carnet) { m.oublierCarnet(s.id); } });
            rafraichirCarnet();
          },
          surTermine: function (idFocus) {
            etat.focus = idFocus;
            afficher();
            annoncer('Bilan du simulateur affiché.');
          }
        });
      } else if (b.type === 'activite') {
        var act = m.module.activites[b.ref];
        var code = m.reponseEnregistree(b.ref);
        if (!code && i === nb - 1) { bloque = 'Réponds à la question pour continuer.'; }
        el = h('div', { class: 'bloc bloc-activite' }, [
          h('p', { class: 'bloc-etiquette' }, [h('span', { 'aria-hidden': 'true', text: '✎ ' }), 'Mise en situation']),
          UI.activite(b.ref, act, {
            mode: 'formatif',
            code: code,
            valider: function (c) {
              var r = m.repondre(b.ref, c);
              if (b.carnet && b.carnet.effets && b.carnet.effets[c]) {
                m.choisirCarnet(b.ref, c);
                marquerCarnetNouveau();
              }
              etat.focus = 'fb-' + b.ref;
              afficher();
              annoncer(r.correct ? 'Bonne réponse.' : 'Réponse à revoir.');
            },
            reessayer: function () {
              etat.revele[l.id] = Math.max(etat.revele[l.id] || 1, i + 1);
              m.oublierReponse(b.ref);
              if (b.carnet) { m.oublierCarnet(b.ref); }
              etat.focus = 'act-' + b.ref;
              afficher();
            }
          }).element
        ]);
      } else if (b.type === 'decision') {
        var codeDecision = m.choixCarnet(b.id);
        if (!codeDecision && i === nb - 1) { bloque = 'Choisissez une réponse pour continuer.'; }
        var srcDecision = videos && videos.decisions && videos.decisions[b.id] && codeDecision
          ? videos.decisions[b.id][codeDecision] : null;
        el = UI.decision(b, {
          code: codeDecision,
          video: srcDecision ? urlMedia(srcDecision) : null,
          choisir: function (c) {
            m.choisirCarnet(b.id, c);
            marquerCarnetNouveau();
            etat.focus = 'decision-' + b.id + '-implication';
            afficher();
            var retenu = (b.choix || []).filter(function (x) { return x.id === c; })[0];
            var mots = { bonne: 'Pertinence bonne.', moyenne: 'Pertinence moyenne.', faible: 'Pertinence faible.' };
            annoncer('Conséquence de votre choix affichée.' + (retenu && mots[retenu.pertinence] ? ' ' + mots[retenu.pertinence] : ''));
          },
          modifier: function () {
            m.oublierCarnet(b.id);
            etat.revele[l.id] = Math.max(etat.revele[l.id] || 1, i + 1);
            etat.focus = 'decision-' + b.id;
            afficher();
          }
        });
      } else if (b.type === 'fiche') {
        el = blocFiche(m.module);
      } else {
        el = UI.bloc(b);
      }
      el.id = 'bloc-' + l.id + '-' + i;
      el.setAttribute('tabindex', '-1');
      blocs.appendChild(el);
    });

    var pied;
    var courante = etapesVisibles.length;
    var totalEtapes = plan.length;
    if (nb < total) {
      var etapeCourante = etapesVisibles[etapesVisibles.length - 1];
      var indexSuivant = etapeCourante.index + etapeCourante.blocs.length;
      pied = h('div', { class: 'actions actions-continuer' }, [
        h('span', { class: 'etape', text: 'Étape ' + courante + ' sur ' + totalEtapes }),
        bloque ? h('p', { class: 'aide', text: bloque }) : h('button', {
          type: 'button', class: 'bouton bouton-principal',
          onclick: function () {
            etat.revele[l.id] = indexSuivant + 1;
            etat.focus = 'bloc-' + l.id + '-' + indexSuivant;
            afficher();
          }
        }, 'Continuer')
      ]);
    } else {
      if (!dejaVue) { m.marquerVue(l.id); annoncer('Leçon terminée.'); }
      pied = navigationLecon(m, index);
    }

    return [enteteLecon(m, index, nb < total ? { courante: courante, total: totalEtapes } : null), avertissement(), blocs, pied];
  }

  function correctionsDepuis(m, lecon, codes) {
    return lecon.activites.map(function (idQ) {
      var q = m.module.activites[idQ];
      var r = A.corriger(q, codes[idQ]);
      return { id: idQ, activite: q, code: codes[idQ], correct: r.correct };
    });
  }

  function pageEvaluation(m, index) {
    var l = m.lecons[index];
    var precedent = m.resultatEvaluation(l.id);
    var differee = l.presentation === 'une-par-une' && l.correction === 'differee';
    var enCours = differee && m.tentativeEnCours(l.id) && m.tentativesRestantes(l.id) > 0;
    if (precedent && !etat.repasser[l.id] && !enCours) {
      return etat.final[l.id] && l.ecranFinal ? pageSynthese(m, index) : pageResultat(m, index, precedent);
    }
    if (differee) { return pageMission(m, index); }
    if (l.presentation === 'une-par-une') { return pageDefi(m, index); }

    var composants = [];
    var liste = h('div', { class: 'evaluation-questions' });
    l.activites.forEach(function (idQ, i) {
      var c = UI.activite(idQ, m.module.activites[idQ], { mode: 'evaluation', titre: 'Question ' + (i + 1) + ' sur ' + l.activites.length });
      composants.push({ id: idQ, composant: c });
      liste.appendChild(h('div', { class: 'bloc bloc-activite' }, c.element));
    });
    var message = h('div', { class: 'activite-message', role: 'status', tabindex: '-1' });

    return [
      enteteLecon(m, index),
      avertissement(),
      l.introduction ? h('p', { class: 'chapo', text: l.introduction }) : null,
      liste,
      message,
      h('div', { class: 'actions' }, h('button', {
        type: 'button', class: 'bouton bouton-principal',
        onclick: function () {
          var codes = {}, manquantes = [];
          composants.forEach(function (c, i) {
            var code = c.composant.lireReponse();
            if (code === null) { manquantes.push(i + 1); } else { codes[c.id] = code; }
          });
          if (manquantes.length) {
            message.innerHTML = '';
            message.appendChild(h('p', { class: 'message-alerte', text: (manquantes.length > 1 ? 'Questions sans réponse : ' : 'Question sans réponse : ') + manquantes.join(', ') + '.' }));
            message.focus();
            return;
          }
          var res = m.soumettreEvaluation(l.id, codes);
          etat.resultats[l.id] = res;
          etat.repasser[l.id] = false;
          etat.focus = 'resultat-titre';
          afficher();
          annoncer('Score obtenu : ' + res.score + ' %.');
        }
      }, 'Valider mes réponses'))
    ];
  }

  /* Défi : une question à la fois, correction immédiate, score à la fin. */
  function pageDefi(m, index) {
    var l = m.lecons[index];
    var d = etat.defi[l.id] || (etat.defi[l.id] = { i: 0, codes: {}, verifie: false });
    var n = l.activites.length;
    var idQ = l.activites[d.i];
    var q = m.module.activites[idQ];
    var composant = UI.activite(idQ, q, {
      mode: 'evaluation',
      corrige: d.verifie,
      code: d.verifie ? d.codes[idQ] : null,
      titre: 'Question ' + (d.i + 1) + ' sur ' + n
    });
    var message = h('div', { class: 'activite-message', role: 'status', tabindex: '-1' });
    var bouton;
    if (!d.verifie) {
      bouton = h('button', {
        type: 'button', class: 'bouton bouton-principal',
        onclick: function () {
          var code = composant.lireReponse();
          if (code === null) {
            message.innerHTML = '';
            message.appendChild(h('p', { class: 'message-alerte', text: 'Choisissez une réponse avant de vérifier.' }));
            message.focus();
            return;
          }
          d.codes[idQ] = code;
          d.verifie = true;
          etat.focus = 'fb-' + idQ;
          afficher();
          annoncer(A.corriger(q, code).correct ? 'Bonne réponse.' : 'Réponse à revoir.');
        }
      }, 'Vérifier ma réponse');
    } else if (d.i < n - 1) {
      bouton = h('button', {
        type: 'button', class: 'bouton bouton-principal',
        onclick: function () {
          d.i++; d.verifie = false;
          etat.focus = 'act-' + l.activites[d.i];
          afficher();
        }
      }, 'Question suivante →');
    } else {
      bouton = h('button', {
        type: 'button', class: 'bouton bouton-principal',
        onclick: function () {
          var res = m.soumettreEvaluation(l.id, d.codes);
          delete etat.defi[l.id];
          etat.repasser[l.id] = false;
          etat.focus = 'resultat-titre';
          afficher();
          annoncer('Résultat : ' + res.bonnes + ' bonnes réponses sur ' + res.total + '.');
        }
      }, 'Voir mon résultat →');
    }
    var faites = d.i + (d.verifie ? 1 : 0);
    return [
      enteteLecon(m, index),
      avertissement(),
      d.i === 0 && !d.verifie && l.introduction ? h('p', { class: 'chapo', text: l.introduction }) : null,
      UI.barreProgression(Math.round(faites / n * 100), 'Progression dans l\'évaluation', faites + ' / ' + n),
      h('div', { class: 'bloc bloc-activite' }, composant.element),
      message,
      h('div', { class: 'actions' }, bouton)
    ];
  }

  /*
   * Évaluation finale à correction différée : une question à la fois, retour possible,
   * aucune correction avant la validation. La tentative en cours est enregistrée
   * (reprise après interruption, y compris dans le LMS via cmi.suspend_data).
   */
  function pageMission(m, index) {
    var l = m.lecons[index];
    var n = l.activites.length;
    var t = m.tentativeEnCours(l.id) || { i: 0, r: {} };
    var i = Math.min(t.i, n - 1);
    var idQ = l.activites[i];
    var q = m.module.activites[idQ];
    var composant = UI.activite(idQ, q, { mode: 'evaluation', code: t.r[idQ] || null, titre: 'Question ' + (i + 1) + ' sur ' + n });
    var message = h('div', { class: 'activite-message', role: 'status', tabindex: '-1' });

    function reponses() {
      var actuel = m.tentativeEnCours(l.id) || { r: {} };
      var r = {};
      Object.keys(actuel.r).forEach(function (k) { r[k] = actuel.r[k]; });
      var code = composant.lireReponse();
      if (code !== null) { r[idQ] = code; }
      return r;
    }
    function alerter(texte) {
      message.innerHTML = '';
      message.appendChild(h('p', { class: 'message-alerte', text: texte }));
      message.focus();
    }
    function allerA(j) {
      m.enregistrerTentative(l.id, j, reponses());
      etat.focus = 'act-' + l.activites[j];
      afficher();
    }
    composant.element.addEventListener('change', function () { m.enregistrerTentative(l.id, i, reponses()); });

    var boutons = [];
    if (i > 0) {
      boutons.push(h('button', { type: 'button', class: 'bouton bouton-secondaire', onclick: function () { allerA(i - 1); } }, '← Question précédente'));
    }
    if (i < n - 1) {
      boutons.push(h('button', {
        type: 'button', class: 'bouton bouton-principal',
        onclick: function () {
          if (composant.lireReponse() === null) { alerter('Choisissez une réponse avant de passer à la question suivante.'); return; }
          allerA(i + 1);
        }
      }, 'Question suivante →'));
    } else {
      boutons.push(h('button', {
        type: 'button', class: 'bouton bouton-principal',
        onclick: function () {
          if (composant.lireReponse() === null) { alerter('Choisissez une réponse avant de valider.'); return; }
          var r = reponses();
          var manquantes = [];
          l.activites.forEach(function (id, k) { if (!r[id]) { manquantes.push(k + 1); } });
          if (manquantes.length) {
            m.enregistrerTentative(l.id, i, r);
            alerter((manquantes.length > 1 ? 'Questions sans réponse : ' : 'Question sans réponse : ') + manquantes.join(', ') + '. Utilise « Question précédente » pour y revenir.');
            return;
          }
          var res = m.soumettreEvaluation(l.id, r);
          if (!res) { alerter('Le nombre maximal de tentatives est atteint.'); return; }
          etat.repasser[l.id] = false;
          etat.final[l.id] = false;
          etat.focus = 'resultat-titre';
          afficher();
          annoncer('Résultat : ' + res.bonnes + ' bonnes réponses sur ' + res.total + '.');
        }
      }, (l.libelleValider || 'Valider mes réponses') + ' →'));
    }

    var repondues = l.activites.filter(function (id) { return !!t.r[id]; }).length;
    return [
      enteteLecon(m, index),
      avertissement(),
      i === 0 && l.introduction ? h('p', { class: 'chapo', text: l.introduction }) : null,
      UI.barreProgression(Math.round(repondues / n * 100), 'Réponses enregistrées dans la mission',
        repondues + ' réponse' + (repondues > 1 ? 's' : '') + ' enregistrée' + (repondues > 1 ? 's' : '') + ' sur ' + n),
      h('div', { class: 'bloc bloc-activite' }, composant.element),
      message,
      h('div', { class: 'actions' }, boutons)
    ];
  }

  function bilanNotions(items) {
    if (!items.length || !items.every(function (it) { return it.activite.remediation; })) { return null; }
    return h('section', { class: 'carte bilan-notions', 'aria-labelledby': 'bilan-notions-titre' }, [
      h('h2', { id: 'bilan-notions-titre', text: 'Mon bilan par notion' }),
      h('p', { class: 'aide', text: 'Chaque notion n\'est observée ici qu\'à travers une seule situation : ce bilan est une indication pour orienter vos révisions, pas un diagnostic de vos compétences.' }),
      h('ul', { class: 'liste-bilan' }, items.map(function (it) {
        var rem = it.activite.remediation;
        var info = infoModuleCatalogue(rem.module);
        var libelleModule = 'module ' + info.numero + ' « ' + info.titre + ' »';
        return h('li', { class: it.correct ? 'est-juste' : 'est-a-revoir' }, [
          h('p', { class: 'bilan-notion' }, [
            h('span', { 'aria-hidden': 'true', text: it.correct ? '✓ ' : '↻ ' }),
            h('strong', { text: rem.notion }),
            it.correct ? ' : notion correctement mobilisée dans cette situation.' : ' : notion à revoir.'
          ]),
          it.correct ? null : h('p', { class: 'bilan-resume', html: GDD.util.inlineText(rem.resume) }),
          it.correct ? null : (info.accessible
            ? h('p', null, h('a', { href: lienModule(rem.module) }, 'Vous pouvez approfondir ce point dans le ' + libelleModule))
            : h('p', { text: 'Vous pouvez approfondir ce point dans le ' + libelleModule + ' du parcours.' }))
        ]);
      }))
    ]);
  }

  function pageSynthese(m, index) {
    var l = m.lecons[index];
    var f = l.ecranFinal;
    document.title = f.titre + ' - ' + m.module.titre;
    var actions = h('div', { class: 'actions' }, [
      h('button', {
        type: 'button', class: 'bouton bouton-secondaire',
        onclick: function () { etat.final[l.id] = false; etat.focus = 'resultat-titre'; afficher(); }
      }, '← Revoir mon résultat'),
      modeScorm ? h('button', { type: 'button', class: 'bouton bouton-principal', onclick: function () { terminerSession(m); } }, 'Terminer et enregistrer mes résultats')
        : lienBouton('Retour au parcours', '#/parcours')
    ]);
    var r = catalogue.reconnaissance;
    return [
      h('div', { class: 'lecon-entete' }, [
        h('p', { class: 'fil' }, h('a', { href: lienModule(m.module.id) }, '← Module ' + m.module.numero + ' : ' + m.module.titre)),
        h('p', { class: 'surtitre', text: 'Synthèse du parcours' }),
        h('h1', { tabindex: '-1', text: f.titre })
      ]),
      avertissement(),
      h('ol', { class: 'synthese-parcours' }, f.messages.map(function (msg) {
        return h('li', null, [h('h2', { text: msg.titre }), h('p', { html: GDD.util.inlineText(msg.texte) })]);
      })),
      f.conclusion ? h('section', { class: 'bloc bloc-aretenir' }, [
        h('h2', { class: 'bloc-etiquette' }, [h('span', { 'aria-hidden': 'true', text: '★ ' }), 'Message final']),
        h('div', { class: 'bloc-corps', html: GDD.util.richText(f.conclusion) })
      ]) : null,
      modeScorm
        ? (r ? h('section', { class: 'carte reconnaissance' }, [
          h('h2', { text: 'Reconnaissance du parcours' }),
          h('p', { text: 'Votre score et votre statut sont transmis à la plateforme de formation. L\'éventuelle attribution d\'un badge « ' + r.titre + ' » est gérée par la plateforme, selon les règles définies par l\'établissement.' })
        ]) : null)
        : carteParcours('h2'),
      actions
    ];
  }

  function messageResultat(lecon, score) {
    var messages = (lecon.messagesResultat || []).slice().sort(function (a, b) { return b.min - a.min; });
    for (var i = 0; i < messages.length; i++) { if (score >= messages[i].min) { return messages[i].texte; } }
    return null;
  }

  function moduleSuivant(mod) {
    var entree = catalogue.modules.filter(function (e) { return e.numero === mod.numero + 1; })[0];
    return entree && entree.etat === 'disponible' && contenu.modules[entree.id] ? contenu.modules[entree.id] : null;
  }

  function pageResultat(m, index, enregistre) {
    var l = m.lecons[index];
    var mod = m.module;
    var st = m.statut();
    var items = correctionsDepuis(m, l, enregistre.r || {});
    var n = items.length;
    var bonnes = items.filter(function (i) { return i.correct; }).length;
    var avecSeuil = st.seuil !== null;
    var reussi = avecSeuil && enregistre.d >= st.seuil;
    var defi = l.presentation === 'une-par-une';

    var corrections = h('div', { class: 'evaluation-questions' });
    if (n && items.every(function (i) { return i.code; })) {
      items.forEach(function (it, i) {
        var rem = it.activite.remediation;
        var info = rem ? infoModuleCatalogue(rem.module) : null;
        corrections.appendChild(h('div', { class: 'bloc bloc-activite' }, [
          UI.activite(it.id, it.activite, {
            mode: 'evaluation', corrige: true, code: it.code, titre: 'Question ' + (i + 1) + ' sur ' + n
          }).element,
          info ? h('p', { class: 'correction-module', text: 'Notion travaillée dans le module ' + info.numero + ' : ' + info.titre + '.' }) : null
        ]));
      });
    }

    var restantes = m.tentativesRestantes(l.id);
    var max = mod.validation.tentativesMax;
    var dernier = mod.validation.scoreRetenu === 'dernier';
    var suivant = modeScorm ? null : moduleSuivant(mod);
    var actions = h('div', { class: 'actions' }, [
      l.ecranFinal ? h('button', {
        type: 'button', class: 'bouton bouton-principal',
        onclick: function () { etat.final[l.id] = true; etat.focus = null; afficher(); }
      }, 'Voir la synthèse du parcours →') : null,
      restantes > 0 ? h('button', {
        type: 'button', class: 'bouton bouton-secondaire',
        onclick: function () {
          etat.repasser[l.id] = true; delete etat.defi[l.id]; etat.final[l.id] = false; etat.focus = null;
          if (l.correction === 'differee') { m.enregistrerTentative(l.id, 0, {}); }
          afficher();
        }
      }, l.libelleRecommencer || 'Repasser le quiz') : null,
      modeScorm ? h('button', {
        type: 'button', class: 'bouton bouton-principal',
        onclick: function () { terminerSession(m); }
      }, 'Terminer et enregistrer mes résultats')
        : lienBouton('Retour au parcours', '#/parcours', suivant || l.ecranFinal ? 'bouton-secondaire' : 'bouton-principal'),
      suivant ? lienBouton('Module ' + suivant.numero + ' : ' + suivant.titre + ' →', lienModule(suivant.id)) : null
    ]);

    var texteMessage = messageResultat(l, enregistre.d);
    if (avecSeuil && (reussi ? l.messageSeuilAtteint : l.messageSeuilNonAtteint)) {
      texteMessage = reussi ? l.messageSeuilAtteint : l.messageSeuilNonAtteint;
    }
    var message = avecSeuil
      ? h('p', { class: 'resultat-message' }, [
        h('span', { 'aria-hidden': 'true', text: reussi ? '✓ ' : '↻ ' }),
        reussi ? 'Seuil de réussite atteint (' + st.seuil + ' %). ' + (texteMessage || 'Évaluation réussie.')
          : 'Le seuil de réussite (' + st.seuil + ' %) n\'est pas encore atteint. ' + (texteMessage || 'Relisez les corrections ci-dessous, puis recommencez quand vous le souhaitez.')
      ])
      : (texteMessage ? h('p', { class: 'resultat-message', text: texteMessage }) : null);
    var phraseSansSeuil = avecSeuil ? null : h('p', {
      text: 'Ce résultat ne décide pas de la fin du module. Il est terminé dès que les leçons sont vues et l\'évaluation faite.'
    });

    var meilleur = avecSeuil ? enregistre.b + ' %' : Math.round(enregistre.b * n / 100) + ' / ' + n;
    return [
      enteteLecon(m, index),
      avertissement(),
      h('section', { class: 'carte resultat ' + (avecSeuil ? (reussi ? 'resultat-reussi' : 'resultat-echec') : 'resultat-neutre'), 'aria-labelledby': 'resultat-titre' }, [
        h('h2', { id: 'resultat-titre', tabindex: '-1', text: 'Votre résultat' }),
        avecSeuil
          ? h('p', { class: 'resultat-score' }, [h('span', { class: 'resultat-valeur', text: enregistre.d + ' %' }),
            h('span', { text: ' : ' + bonnes + ' bonne' + (bonnes > 1 ? 's' : '') + ' réponse' + (bonnes > 1 ? 's' : '') + ' sur ' + n })])
          : h('p', { class: 'resultat-score' }, [h('span', { class: 'resultat-valeur', text: bonnes + ' / ' + n }),
            h('span', { text: ' bonne' + (bonnes > 1 ? 's' : '') + ' réponse' + (bonnes > 1 ? 's' : '') + ' (' + enregistre.d + ' %)' })]),
        message,
        phraseSansSeuil,
        enregistre.n > 1 ? h('p', { text: dernier
          ? 'Tentative n° ' + enregistre.n + ' : c\'est le résultat de la dernière tentative qui est retenu.'
          : 'Meilleur résultat sur ' + enregistre.n + ' tentatives : ' + meilleur + '.' }) : null,
        typeof max === 'number' ? h('p', { text: 'Tentatives utilisées : ' + enregistre.n + ' sur ' + max + '.' + (restantes > 0 ? '' : ' Vous ne pouvez plus recommencer dans ce module.') }) : null,
        h('p', null, ['Statut du module : ', UI.badge(st)])
      ]),
      bilanNotions(items),
      defi
        ? h('details', { class: 'recapitulatif' }, [h('summary', null, 'Revoir les corrections'), corrections])
        : h('div', null, [h('h2', { text: 'Correction' }), corrections]),
      mod.synthese ? h('section', { class: 'bloc bloc-aretenir' }, [
        h('h2', { class: 'bloc-etiquette' }, [h('span', { 'aria-hidden': 'true', text: '★ ' }), 'L\'essentiel du module']),
        h('ul', null, mod.synthese.map(function (s) { return h('li', { html: GDD.util.inlineText(s) }); }))
      ]) : null,
      mod.fiche ? blocFiche(mod) : null,
      actions
    ];
  }

  function terminerSession(m) {
    var ok = m.terminer();
    etat.session = ok ? 'terminee' : 'echec';
    etat.focus = null;
    afficher();
  }

  function pageFinSession() {
    document.title = 'Session terminée - ' + catalogue.titre;
    return [
      h('h1', { tabindex: '-1', text: 'Session terminée' }),
      etat.session === 'terminee'
        ? h('p', { class: 'chapo', text: 'Vos résultats ont été transmis à la plateforme. Vous pouvez maintenant fermer cette fenêtre ou revenir à la plateforme.' })
        : h('p', { class: 'note note-alerte', text: 'La plateforme n\'a pas confirmé l\'enregistrement. Ferme la fenêtre puis rouvre le module ; si le problème persiste, contacte l\'assistance de la plateforme.' })
    ];
  }

  function pageIntrouvable() {
    return [
      h('h1', { tabindex: '-1', text: 'Page introuvable' }),
      lienBouton(modeScorm ? 'Retour au module' : 'Retour à l\'accueil', '#/')
    ];
  }

  /* ---------- Remarque de bêta-test (site web) ---------- */

  var COURRIEL_REMARQUES = 'christophe.dubois@universite-paris-saclay.fr';

  function contexteRemarque() {
    var brut = root.location.hash || '#/';
    var segments = brut.replace(/^#\/?/, '').split('/').filter(Boolean);
    var code = 'accueil';
    var page = 'Accueil';
    if (segments[0] === 'testeurs') {
      code = 'testeurs';
      page = 'Profils de bêta-test';
    } else if (segments[0] === 'parcours') {
      code = 'parcours';
      page = 'Parcours';
    } else if (segments[0] === 'evaluation') {
      code = 'evaluation';
      page = 'Évaluation du dispositif';
    } else if (segments[0] === 'module' && contenu.modules[segments[1]]) {
      var m = moteur(segments[1]);
      var mod = m.module;
      code = mod.id;
      page = 'Module ' + mod.numero + ' — ' + mod.titre;
      if (segments[2] === 'lecon') {
        var index = (parseInt(segments[3], 10) || 1) - 1;
        var l = m.lecons[index];
        if (l) {
          code = l.id;
          page += ' — ' + l.titre;
          if (l.type === 'evaluation' && l.presentation === 'une-par-une' && l.activites.length) {
            var indexQ = 0;
            if (l.correction === 'differee') {
              var tentative = m.tentativeEnCours(l.id);
              if (tentative) { indexQ = tentative.i; }
            } else if (etat.defi[l.id]) {
              indexQ = etat.defi[l.id].i;
            }
            indexQ = Math.min(Math.max(indexQ, 0), l.activites.length - 1);
            code = l.activites[indexQ];
            page += ' — question ' + (indexQ + 1) + ' sur ' + l.activites.length;
          }
        }
      }
    } else if (segments.length) {
      code = 'introuvable';
      page = 'Page introuvable';
    }
    return { code: code, page: page, hash: brut };
  }

  function lignesAvancement(idTesteur) {
    if (!idTesteur) { return { resume: 'aucun profil choisi', lignes: [] }; }
    var termines = 0, total = 0, lignes = [];
    catalogue.modules.forEach(function (e) {
      if (e.etat !== 'disponible' || !contenu.modules[e.id]) { return; }
      total++;
      var sauve = GDD.TraceurLocal.lire(catalogue.id, e.id, idTesteur);
      var completion = sauve && sauve.statut && sauve.statut.completion;
      var mod = contenu.modules[e.id];
      var texte = 'non commencé';
      if (completion === 'termine') {
        termines++;
        texte = 'terminé';
      } else if (completion && completion !== 'non-commence') {
        var lecon = null;
        (mod.lecons || []).forEach(function (l) { if (l.id === sauve.position) { lecon = l; } });
        texte = lecon ? ('en cours — ' + lecon.titre + ' (' + lecon.id + ')') : 'en cours';
      }
      lignes.push('M' + mod.numero + ' ' + texte);
    });
    var resume = termines + ' module' + (termines > 1 ? 's' : '') + ' terminé' + (termines > 1 ? 's' : '') + ' sur ' + total;
    return { resume: resume, lignes: lignes };
  }

  function lienMailto(note) {
    var ctx = contexteRemarque();
    var profil = profilActif();
    var av = lignesAvancement(profil && profil.id);
    var corps = [
      'CODE: ' + ctx.code,
      'PAGE: ' + ctx.page,
      'ADRESSE: ' + ctx.hash,
      'PROFIL: ' + (profil ? profil.nom + ' (' + profil.id + ')' : 'aucun'),
      'AVANCEMENT: ' + av.resume
    ].concat(av.lignes, ['', 'REMARQUE:', note.trim()]).join('\n');
    var sujet = '[GDD ' + ctx.code + '] Remarque' + (profil ? ' de ' + profil.nom : '');
    return 'mailto:' + COURRIEL_REMARQUES + '?subject=' + encodeURIComponent(sujet) + '&body=' + encodeURIComponent(corps);
  }

  function zoneRemarque() {
    var ctx = contexteRemarque();
    var message = h('p', { class: 'remarque-message', role: 'status', tabindex: '-1' });
    var lien = h('a', { class: 'bouton bouton-principal' }, 'Envoyer par mail');
    var zone = h('textarea', { id: 'remarque-texte', rows: '5' });
    function preparerLien() {
      etat.remarque = zone.value;
      message.textContent = '';
      var note = zone.value.trim();
      var url = note ? lienMailto(note) : '';
      lien.href = url && url.length <= 1900 ? url : '#remarque-texte';
    }
    zone.addEventListener('input', preparerLien);
    zone.value = etat.remarque || '';
    preparerLien();
    lien.addEventListener('click', function (ev) {
      var note = zone.value.trim();
      if (!note) {
        ev.preventDefault();
        message.textContent = 'Écrivez votre remarque avant de l\'envoyer.';
        message.focus();
        return;
      }
      var url = lienMailto(note);
      if (url.length > 1900) {
        ev.preventDefault();
        message.textContent = 'La remarque est trop longue pour préparer le mail. Raccourcis-la, puis réessaie.';
        message.focus();
      }
    });
    return h('section', { class: 'remarque', 'aria-labelledby': 'remarque-titre' }, [
      h('h2', { id: 'remarque-titre', text: 'Remarque pour le bêta-test' }),
      h('p', { text: 'Écris ce qui coince, ce qui est trop simple, ou ce qu\'il faudrait changer. Le bouton ouvre un mail déjà rempli, adressé à ' + COURRIEL_REMARQUES + '. Rien ne part tant que vous ne l\'envoyez pas depuis votre logiciel de mail.' }),
      h('p', { text: 'Le mail indique le code de cette page, votre profil et votre avancement, sans les scores.' }),
      h('p', { class: 'remarque-code' }, [h('span', { text: 'Code de la page : ' }), h('strong', { text: ctx.code })]),
      h('label', { for: 'remarque-texte', text: 'Votre remarque' }),
      zone,
      h('div', { class: 'actions' }, lien),
      message
    ]);
  }

  /* ---------- Routage ---------- */

  function route() {
    var segments = (root.location.hash || '').replace(/^#\/?/, '').split('/').filter(Boolean);
    if (modeScorm) {
      var m = moteur(config.module);
      if (etat.session) { return pageFinSession(); }
      if (segments[0] === 'lecon') { return avecCarnet(pageLecon(m, (parseInt(segments[1], 10) || 1) - 1)); }
      return pageModule(m);
    }
    if (segments.length === 0) { return pageAccueil(); }
    if (segments[0] === 'testeurs') { return pageTesteurs(); }
    if ((segments[0] === 'parcours' || segments[0] === 'module' || segments[0] === 'evaluation') && !profilActif()) {
      if ((root.location.hash || '') !== '#/testeurs') { root.location.hash = '#/testeurs'; }
      return pageTesteurs();
    }
    if (segments[0] === 'parcours') { return pageParcours(); }
    if (segments[0] === 'evaluation') { return pageQuestionnaire(); }
    if (segments[0] === 'module') {
      var mw = moteur(segments[1]);
      if (!mw) { return pageIntrouvable(); }
      if (segments[2] === 'lecon') { return avecCarnet(pageLecon(mw, (parseInt(segments[3], 10) || 1) - 1)); }
      return pageModule(mw);
    }
    return pageIntrouvable();
  }

  function afficher() {
    var vue = route();
    var surLecon = /lecon/.test(root.location.hash || '');
    conteneur.classList.toggle('page-large', !modeScorm && /^#\/(parcours|testeurs)\/?$/.test(root.location.hash || ''));
    conteneur.classList.toggle('page-lecon', surLecon);
    conteneur.classList.remove('carnet-ouvert');
    var enteteEl = document.getElementById('entete');
    if (enteteEl && !modeScorm) { enteteEl.innerHTML = ''; enteteEl.appendChild(entete()); }
    conteneur.innerHTML = '';
    (Array.isArray(vue) ? vue : [vue]).forEach(function (n) { if (n) { conteneur.appendChild(n); } });
    if (!modeScorm) { conteneur.appendChild(zoneRemarque()); }
    var cible = etat.focus ? document.getElementById(etat.focus) : conteneur.querySelector('h1');
    etat.focus = null;
    if (cible) {
      if (!cible.hasAttribute('tabindex') && !/^(A|BUTTON|INPUT|SELECT|TEXTAREA)$/.test(cible.tagName)) {
        cible.setAttribute('tabindex', '-1');
      }
      cible.focus({ preventScroll: true });
      var reduit = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (cible.tagName === 'H1') { root.scrollTo(0, 0); }
      else { cible.scrollIntoView({ behavior: reduit ? 'auto' : 'smooth', block: 'start' }); }
    }
  }

  function demarrer() {
    conteneur = document.getElementById('contenu');
    annonces = document.getElementById('annonces');
    document.getElementById('entete').appendChild(entete());
    if (modeScorm) {
      moteur(config.module);
      var fermer = function () {
        var m = etat.moteurs[config.module];
        if (m && !m.ferme) { m.terminer(); }
      };
      root.addEventListener('pagehide', fermer);
      root.addEventListener('beforeunload', fermer);
      document.addEventListener('visibilitychange', function () {
        var m = etat.moteurs[config.module];
        if (document.visibilityState === 'hidden' && m && !m.ferme) { m.sauvegarder(); }
      });
    }
    root.addEventListener('hashchange', afficher);
    afficher();
  }

  GDD.app = { demarrer: demarrer, etat: etat, moteur: moteur };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', demarrer);
  } else {
    demarrer();
  }
})(window);
