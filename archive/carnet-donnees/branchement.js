/*
 * Copie du branchement, figée le 3 décembre 2026.
 * Ce fichier n'est pas chargé. Les mêmes fonctions sont encore dans
 * src/js/app.js (sauf avecCarnet, qui ne monte plus le bouton)
 * et UI.carnet est encore dans src/js/composants.js.
 */

function avecCarnet(vue) {
  if (!catalogue.carnet || !Array.isArray(vue)) { return vue; }
  return [h('div', { class: 'lecon-cadre' + (carnetOuvert() ? ' est-ouvert' : '') }, [
    UI.carnet(optionsCarnet()),
    h('div', { class: 'lecon-colonne' }, vue)
  ])];
}

/* Dans afficher(), après la classe page-lecon : */
/* conteneur.classList.toggle('carnet-ouvert', surLecon && carnetOuvert()); */

UI.carnet = function (o) {
  var def = o.def || {};
  var ouvert = !!o.ouvert;
  var interrupteur = h('button', {
    type: 'button',
    id: 'carnet-interrupteur',
    class: 'carnet-interrupteur' + (o.nouveau ? ' a-nouveaute' : ''),
    'aria-expanded': ouvert ? 'true' : 'false',
    'aria-controls': 'carnet-panneau',
    onclick: o.basculer
  }, [
    h('span', { text: def.interrupteur || 'Les données en jeu' }),
    o.nouveau ? h('span', { class: 'carnet-pastille', text: def.misAJour || 'Une donnée a bougé' }) : null
  ]);

  var panneau = null;
  var fond = null;
  if (ouvert) {
    var entrees = o.entrees || [];
    var liste = entrees.length
      ? h('ol', { class: 'carnet-liste' }, entrees.map(function (e) {
        return h('li', { class: 'carnet-entree' }, [
          h('h3', { text: e.titre }),
          h('p', null, [h('span', { class: 'carnet-role', text: def.creee || 'Créée' }), ' ', e.creee]),
          h('p', null, [h('span', { class: 'carnet-role', text: def.reprises || 'Reprise' }), ' ', e.reprises]),
          h('p', null, [h('span', { class: 'carnet-role', text: def.absente || 'Absente' }), ' ', e.absente]),
          e.etat ? h('p', { class: 'carnet-etat' }, [h('span', { class: 'carnet-role', text: def.etat || 'Après ton choix' }), ' ', e.etat]) : null,
          e.traces.length ? h('ul', { class: 'carnet-traces' }, e.traces.map(function (t) {
            return h('li', null, [h('span', { class: 'carnet-role', text: def.trace || 'Ta trace' }), ' ', t]);
          })) : null
        ]);
      }))
      : h('p', { class: 'carnet-vide', text: def.vide || 'Aucune donnée en jeu pour l\'instant.' });
    panneau = h('div', {
      id: 'carnet-panneau', class: 'carnet-panneau', role: 'region',
      'aria-labelledby': 'carnet-titre'
    }, [
      h('div', { class: 'carnet-entete' }, [
        h('h2', { id: 'carnet-titre', text: def.titre || 'Les données en jeu' }),
        h('button', {
          type: 'button', class: 'carnet-fermer',
          onclick: o.basculer
        }, def.fermer || 'Fermer')
      ]),
      h('div', { 'aria-live': 'polite' }, liste)
    ]);
    fond = h('button', {
      type: 'button', class: 'carnet-fond',
      onclick: o.basculer,
      'aria-label': def.fermer || 'Fermer le carnet'
    });
  }

  return h('aside', { id: 'carnet', class: 'carnet' + (ouvert ? ' est-ouvert' : ''), 'aria-label': def.titre || 'Les données en jeu' }, [
    interrupteur, fond, panneau
  ]);
};
