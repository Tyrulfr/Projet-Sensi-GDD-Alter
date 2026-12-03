# Carnet « Les données en jeu » — mis de côté

Le bouton qui suit le mouvement des données selon les choix a été retiré de l'écran. Il était trop difficile à suivre. Les choix dans la leçon restent : « Voir la conséquence » affiche encore ce que le choix change. Seul le panneau qui s'accumule à côté a disparu.

Rien n'a été effacé du parcours. Le code, les styles et les textes sont encore dans les fichiers du projet, et une copie est ici.

## Ce qui est dans ce dossier

- `carnet.js` : copie de `src/js/carnet.js`, qui assemble les données déjà rencontrées.
- `catalogue-carnet.json` : copie du bloc `carnet` de `contenus/catalogue.json` (libellés et fiches de données).
- `branchement.js` : les fonctions de `src/js/app.js` qui ouvrent le bouton, et le composant `UI.carnet` de `src/js/composants.js`.
- `styles.css` : les règles de `src/css/main.css` qui placent le bouton et le panneau.

Les traces (`donnee`, `trace`, `etat`) restent dans les modules. Elles ne s'affichent plus. Elles ne changent pas la suite du parcours.

## Pour le remettre

Dans `src/js/app.js`, remplacer le passage direct par l'habillage :

```javascript
function avecCarnet(vue) {
  if (!catalogue.carnet || !Array.isArray(vue)) { return vue; }
  return [h('div', { class: 'lecon-cadre' + (carnetOuvert() ? ' est-ouvert' : '') }, [
    UI.carnet(optionsCarnet()),
    h('div', { class: 'lecon-colonne' }, vue)
  ])];
}
```

Et, dans `afficher()`, juste après la classe `page-lecon` :

```javascript
conteneur.classList.toggle('carnet-ouvert', surLecon && carnetOuvert());
```

Puis lancer `./build.sh`. Le bouton « Les données en jeu » reparaît dans chaque leçon.
