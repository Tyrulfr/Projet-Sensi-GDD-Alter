#!/usr/bin/env python3
"""Validation des contenus pédagogiques (contenus/*.json).

Usage : python3 scripts/valider_contenus.py
Code de sortie 0 si aucun problème bloquant, 1 sinon.
"""
import json
import re
import sys
from pathlib import Path

RACINE = Path(__file__).resolve().parent.parent
DOSSIER_CONTENUS = RACINE / "contenus"

TYPES_BLOCS = {"situation", "texte", "definition", "exemple", "tableau", "schema", "chronologie", "comparateur",
               "simulateur", "memo", "fiche", "visuel", "activite", "aretenir", "decision"}
RE_SLUG = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
PRESENTATIONS = {"toutes", "une-par-une"}
CORRECTIONS = {"immediate", "differee"}
SCORES_RETENUS = {"meilleur", "dernier"}
TYPES_ACTIVITES = {"choix-unique", "choix-multiple", "vrai-faux", "classement"}
NAVIGATIONS = {"sequentielle", "libre"}
# Identifiants utilisés dans cmi.interactions (CMIIdentifier SCORM 1.2 : pas d'espace, 255 car. max).
RE_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
# Réponses de type choice/matching SCORM 1.2 : identifiants d'un seul caractère.
RE_ID_CHOIX = re.compile(r"^[a-z0-9]$")


class Rapport:
    def __init__(self):
        self.erreurs = []
        self.avertissements = []

    def erreur(self, lieu, message):
        self.erreurs.append(f"{lieu} : {message}")

    def avertir(self, lieu, message):
        self.avertissements.append(f"{lieu} : {message}")


def charger_json(chemin, rapport):
    try:
        with open(chemin, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        rapport.erreur(chemin.name, "fichier introuvable")
    except json.JSONDecodeError as e:
        rapport.erreur(chemin.name, f"JSON invalide (ligne {e.lineno}, colonne {e.colno}) : {e.msg}")
    return None


def texte_present(obj, cle):
    return isinstance(obj.get(cle), str) and obj.get(cle).strip() != ""


def valider_activite(id_act, act, objectifs, r):
    lieu = f"activité {id_act}"
    if not RE_ID.match(id_act):
        r.erreur(lieu, "identifiant invalide (lettres, chiffres, - et _ uniquement)")
    t = act.get("type")
    if t not in TYPES_ACTIVITES:
        r.erreur(lieu, f"type inconnu « {t} »")
        return
    if not texte_present(act, "consigne"):
        r.erreur(lieu, "consigne manquante")
    if act.get("objectif") not in objectifs:
        r.erreur(lieu, f"objectif « {act.get('objectif')} » absent des objectifsSpecifiques du module")
    expl = act.get("explication") or {}
    if not (texte_present(expl, "correct") and texte_present(expl, "incorrect")):
        r.erreur(lieu, "explication.correct et explication.incorrect sont obligatoires")
    notation = act.get("notation")
    if not isinstance(notation, dict) or not isinstance(notation.get("formative"), bool):
        r.erreur(lieu, "notation.formative (true/false) est obligatoire")
    elif not isinstance(notation.get("points", 1), (int, float)) or notation.get("points", 1) <= 0:
        r.erreur(lieu, "notation.points doit être un nombre positif")

    if t in ("choix-unique", "choix-multiple"):
        choix = act.get("choix") or []
        ids = [c.get("id") for c in choix]
        if len(choix) < 2:
            r.erreur(lieu, "au moins deux choix sont nécessaires")
        if len(set(ids)) != len(ids):
            r.erreur(lieu, "identifiants de choix en double")
        for c in choix:
            if not RE_ID_CHOIX.match(str(c.get("id", ""))):
                r.erreur(lieu, f"identifiant de choix « {c.get('id')} » : un seul caractère a-z ou 0-9")
            if not texte_present(c, "texte"):
                r.erreur(lieu, f"texte manquant pour le choix « {c.get('id')} »")
        if t == "choix-unique":
            if act.get("reponse") not in ids:
                r.erreur(lieu, "« reponse » doit correspondre à un identifiant de choix")
        else:
            rep = act.get("reponses")
            if not isinstance(rep, list) or not rep:
                r.erreur(lieu, "« reponses » doit être une liste non vide")
            elif any(x not in ids for x in rep):
                r.erreur(lieu, "« reponses » contient un identifiant de choix inconnu")
    elif t == "vrai-faux":
        if not isinstance(act.get("reponse"), bool):
            r.erreur(lieu, "« reponse » doit valoir true ou false")
    elif t == "classement":
        cats = act.get("categories") or []
        elts = act.get("elements") or []
        ids_cats = [c.get("id") for c in cats]
        ids_elts = [e.get("id") for e in elts]
        if len(cats) < 2:
            r.erreur(lieu, "au moins deux catégories sont nécessaires")
        if len(elts) < 2:
            r.erreur(lieu, "au moins deux éléments sont nécessaires")
        if len(set(ids_cats)) != len(ids_cats) or len(set(ids_elts)) != len(ids_elts):
            r.erreur(lieu, "identifiants en double dans les catégories ou les éléments")
        for x in ids_cats + ids_elts:
            if not RE_ID_CHOIX.match(str(x or "")):
                r.erreur(lieu, f"identifiant « {x} » : un seul caractère a-z ou 0-9")
        for e in elts:
            if e.get("categorie") not in ids_cats:
                r.erreur(lieu, f"élément « {e.get('id')} » : catégorie attendue inconnue")
            if not texte_present(e, "texte"):
                r.erreur(lieu, f"élément « {e.get('id')} » : texte manquant")


def valider_tableau_simple(t, lieu, r):
    cols = t.get("colonnes") or []
    if not texte_present(t, "titre") or not cols or not t.get("lignes"):
        r.erreur(lieu, "« titre », « colonnes » et « lignes » sont obligatoires")
    for j, ligne in enumerate(t.get("lignes") or [], 1):
        if len(ligne) != len(cols):
            r.erreur(lieu, f"ligne {j} : {len(ligne)} cellules pour {len(cols)} colonnes")


def valider_comparateur(b, lieu, r):
    avant, apres = b.get("avant") or {}, b.get("apres") or {}
    if not isinstance(b.get("libelles", {}), dict):
        r.erreur(lieu, "« libelles » doit être un objet { clé: texte }")
    valider_tableau_simple(avant, f"{lieu}, tableau « avant »", r)
    valider_tableau_simple(apres, f"{lieu}, tableau « après »", r)
    problemes = b.get("problemes") or []
    if not problemes:
        r.erreur(lieu, "au moins une difficulté (« problemes ») est nécessaire")
    ids = [p.get("id") for p in problemes]
    if len(set(ids)) != len(ids):
        r.erreur(lieu, "identifiants de difficultés en double")
    nb_lignes, nb_cols = len(avant.get("lignes") or []), len(avant.get("colonnes") or [])
    for p in problemes:
        plieu = f"{lieu}, difficulté « {p.get('id')} »"
        if not (texte_present(p, "libelle") and texte_present(p, "explication")):
            r.erreur(plieu, "« libelle » et « explication » sont obligatoires")
        cellules = p.get("cellules") or []
        if not cellules:
            r.erreur(plieu, "aucune cellule signalée")
        for c in cellules:
            if not (isinstance(c, list) and len(c) == 2 and all(isinstance(x, int) for x in c)
                    and 0 <= c[0] < nb_lignes and 0 <= c[1] < nb_cols):
                r.erreur(plieu, f"cellule {c} invalide : [ligne, colonne] comptées à partir de 0, dans le tableau « avant »")
    if "disposition" in b and b.get("disposition") != "cartes":
        r.erreur(lieu, "« disposition » vaut « cartes », ou s'omet pour une liste")
    if not texte_present(apres, "avertissement"):
        r.avertir(lieu, "pas d'« avertissement » : préciser que le tableau « après » n'est pas une correction certaine")


def valider_lien_carnet(lien, ids_choix, cle, lieu, r, ids_donnees, ids_sources):
    """lien = { donnee, effets: { idChoix: { trace|etat } } }, rattaché à une activité ou un scénario."""
    if not isinstance(lien, dict) or not texte_present(lien, "donnee"):
        r.erreur(lieu, f"{cle} : « donnee » manquant")
        return
    if lien["donnee"] not in ids_donnees:
        r.erreur(lieu, f"{cle} : donnée « {lien['donnee']} » absente du carnet")
    if cle in ids_sources:
        r.erreur(lieu, f"{cle} : identifiant déjà utilisé pour le carnet")
    ids_sources.add(cle)
    effets = lien.get("effets") or {}
    if not isinstance(effets, dict) or not effets:
        r.erreur(lieu, f"{cle} : « effets » doit indiquer au moins un choix")
        return
    for cid, ef in effets.items():
        if cid not in ids_choix:
            r.erreur(lieu, f"{cle} : effet pour le choix « {cid} » inconnu")
        if not isinstance(ef, dict) or not (texte_present(ef, "trace") or texte_present(ef, "etat")):
            r.erreur(lieu, f"{cle}, choix « {cid} » : « trace » ou « etat » est obligatoire")


def valider_simulateur(b, lieu, objectifs, r, ids_donnees, ids_sources):
    """Renvoie les objectifs couverts par les scénarios."""
    decisions = b.get("decisions") or []
    ids_dec = [d.get("id") for d in decisions]
    if "decisions" in b and (len(decisions) < 2 or len(set(ids_dec)) != len(ids_dec)):
        r.erreur(lieu, "« decisions » (facultatif) : au moins deux issues aux identifiants distincts")
    if not isinstance(b.get("libelles", {}), dict):
        r.erreur(lieu, "« libelles » doit être un objet { clé: texte }")
    for d in decisions:
        if not texte_present(d, "libelle"):
            r.erreur(lieu, f"décision « {d.get('id')} » : « libelle » manquant")
    scenarios = b.get("scenarios") or []
    if not scenarios:
        r.erreur(lieu, "au moins un scénario est nécessaire")
    ids_sc = [s.get("id") for s in scenarios]
    if len(set(ids_sc)) != len(ids_sc):
        r.erreur(lieu, "identifiants de scénarios en double")
    couverts = set()
    for s in scenarios:
        slieu = f"{lieu}, scénario « {s.get('id')} »"
        if not RE_ID.match(str(s.get("id") or "")):
            r.erreur(slieu, "identifiant manquant ou invalide")
        for cle in ("titre", "contexte"):
            if not texte_present(s, cle):
                r.erreur(slieu, f"« {cle} » manquant")
        if "heure" in s and not texte_present(s, "heure"):
            r.erreur(slieu, "« heure » (facultatif) doit être un texte, par exemple « 9 h »")
        if "fiche" in s:
            fiche = s.get("fiche")
            if not isinstance(fiche, list) or not fiche or not all(
                    isinstance(f, dict) and texte_present(f, "libelle") and texte_present(f, "valeur") for f in fiche):
                r.erreur(slieu, "« fiche » : liste de { « libelle », « valeur » }")
        else:
            for cle in ("demandeur", "finalite", "donnees"):
                if not texte_present(s, cle):
                    r.erreur(slieu, f"« {cle} » manquant (ou utiliser « fiche »)")
        if s.get("objectif") not in objectifs:
            r.erreur(slieu, f"objectif « {s.get('objectif')} » absent des objectifsSpecifiques du module")
        couverts.add(s.get("objectif"))
        choix = s.get("choix") or []
        ids_ch = [c.get("id") for c in choix]
        if len(choix) < 2 or len(set(ids_ch)) != len(ids_ch):
            r.erreur(slieu, "au moins deux choix aux identifiants distincts sont nécessaires")
        for c in choix:
            if (decisions or "decision" in c) and c.get("decision") not in ids_dec:
                r.erreur(slieu, f"choix « {c.get('id')} » : décision « {c.get('decision')} » inconnue")
            if not (texte_present(c, "texte") and texte_present(c, "feedback")):
                r.erreur(slieu, f"choix « {c.get('id')} » : « texte » et « feedback » sont obligatoires")
        if s.get("reponse") not in ids_ch:
            r.erreur(slieu, "« reponse » doit correspondre à un identifiant de choix")
        corr = s.get("correction") or {}
        if not (texte_present(corr, "pourquoi") and texte_present(corr, "reflexe")):
            r.erreur(slieu, "« correction » : « pourquoi » et « reflexe » sont obligatoires")
        if "carnet" in s:
            valider_lien_carnet(s["carnet"], set(ids_ch), s.get("id") or "", slieu, r, ids_donnees, ids_sources)
        for cle in ("aVerifier", "roles"):
            if cle in corr and (not isinstance(corr[cle], list) or not corr[cle]):
                r.erreur(slieu, f"« correction.{cle} » doit être une liste non vide")
        for role in corr.get("roles") or []:
            if not (isinstance(role, dict) and texte_present(role, "role") and texte_present(role, "contribution")):
                r.erreur(slieu, "« correction.roles » : chaque élément a un « role » et une « contribution »")
    if not texte_present(b, "avertissement"):
        r.avertir(lieu, "pas d'« avertissement » : préciser qu'il s'agit d'un exercice, pas d'un outil de validation réelle")
    return couverts


def valider_fiche(f, lieu, r):
    if not isinstance(f, dict) or not all(texte_present(f, k) for k in ("titre", "introduction", "rappel")):
        r.erreur(lieu, "« fiche » : « titre », « introduction » et « rappel » sont obligatoires")
        return
    reflexes = f.get("reflexes") or []
    if len(reflexes) < 2:
        r.erreur(lieu, "« fiche.reflexes » : au moins deux réflexes")
    for j, x in enumerate(reflexes, 1):
        if not all(texte_present(x, k) for k in ("titre", "texte", "question")):
            r.erreur(lieu, f"« fiche.reflexes » {j} : « titre », « texte » et « question » sont obligatoires")


RE_MEDIA = re.compile(r"^medias/[a-z0-9][a-z0-9./_-]*\.(mp4|webm)$")


def valider_media(chemin, lieu, r):
    if not isinstance(chemin, str) or not RE_MEDIA.match(chemin) or ".." in chemin:
        r.erreur(lieu, f"chemin de vidéo invalide : {chemin}")
        return
    if not (RACINE / "src" / chemin).is_file():
        r.erreur(lieu, f"vidéo introuvable : {chemin}")


def valider_affichage(lec, lieu, r):
    aff = lec.get("affichage")
    if not isinstance(aff, dict):
        r.erreur(lieu, "« affichage » doit être un objet")
        return
    videos = aff.get("videos")
    if not isinstance(videos, dict):
        r.erreur(lieu, "« affichage.videos » manquant")
        return
    valider_media(videos.get("situation"), f"{lieu}, vidéo de situation", r)
    blocs = lec.get("blocs") or []
    decisions = {b.get("id"): b for b in blocs if b.get("type") == "decision"}
    prevues = videos.get("decisions") or {}
    if not isinstance(prevues, dict) or not prevues:
        r.erreur(lieu, "« affichage.videos.decisions » manquant")
    for did, choix_video in prevues.items():
        decision = decisions.get(did)
        if not decision:
            r.erreur(lieu, f"vidéo de décision « {did} » : cette décision n'est pas dans la leçon")
            continue
        ids = [c.get("id") for c in decision.get("choix") or []]
        if set(choix_video or {}) != set(ids):
            r.erreur(lieu, f"vidéo de décision « {did} » : une vidéo par choix ({', '.join(ids)})")
        for cid, chemin in (choix_video or {}).items():
            valider_media(chemin, f"{lieu}, vidéo du choix « {cid} »", r)
    groupes = videos.get("groupes") or {}
    if not isinstance(groupes, dict):
        r.erreur(lieu, "« affichage.videos.groupes » doit être un objet")
        groupes = {}
    for nom, g in groupes.items():
        if not isinstance(g, dict) or not texte_present(g, "titre"):
            r.erreur(lieu, f"groupe vidéo « {nom} » : « titre » manquant")
        else:
            valider_media(g.get("src"), f"{lieu}, groupe vidéo « {nom} »", r)
    vus = []
    for b in blocs:
        nom = b.get("groupeVideo")
        if not nom:
            continue
        if nom not in groupes:
            r.erreur(lieu, f"« groupeVideo » « {nom} » sans vidéo")
        vus.append(nom)
    if vus:
        nom = vus[0]
        if any(x != nom for x in vus):
            r.erreur(lieu, "une leçon ne regroupe qu'une seule série de blocs en vidéo")
        debut = next(i for i, b in enumerate(blocs) if b.get("groupeVideo") == nom)
        fin = len(blocs) - 1 - next(i for i, b in enumerate(reversed(blocs)) if b.get("groupeVideo") == nom)
        if any(b.get("groupeVideo") != nom for b in blocs[debut:fin + 1]):
            r.erreur(lieu, f"les blocs du groupe vidéo « {nom} » doivent se suivre")


def valider_module(mod, entree, r, ids_globaux, renvois, ids_donnees, ids_sources):
    lieu = f"module {entree.get('id')}"
    if "fiche" in mod:
        valider_fiche(mod["fiche"], lieu, r)
    if "slugArchive" in mod and not RE_SLUG.match(str(mod["slugArchive"])):
        r.erreur(lieu, "« slugArchive » : lettres minuscules sans accent, chiffres et tirets uniquement")
    if mod.get("id") != entree.get("id"):
        r.erreur(lieu, f"l'identifiant du fichier ({mod.get('id')}) diffère de celui du catalogue")
    for cle in ("titre", "objectif"):
        if not texte_present(mod, cle):
            r.erreur(lieu, f"« {cle} » manquant")
    if not isinstance(mod.get("duree"), (int, float)) or mod.get("duree") <= 0:
        r.erreur(lieu, "« duree » (en minutes) manquante ou invalide")
    if mod.get("numero") != entree.get("numero"):
        r.erreur(lieu, "le numéro diffère de celui du catalogue")

    objectifs = {o.get("id") for o in mod.get("objectifsSpecifiques") or []}
    if not objectifs:
        r.erreur(lieu, "au moins un objectif spécifique est nécessaire")

    activites = mod.get("activites") or {}
    lecons = mod.get("lecons") or []
    if not lecons:
        r.erreur(lieu, "aucune leçon")
    utilisations = {k: 0 for k in activites}
    couverts_blocs = set()
    ids_lecons = set()
    for lec in lecons:
        lid = lec.get("id")
        llieu = f"{lieu}, leçon {lid}"
        if not lid or not RE_ID.match(lid):
            r.erreur(llieu, "identifiant de leçon manquant ou invalide")
        if lid in ids_lecons or lid in ids_globaux:
            r.erreur(llieu, "identifiant déjà utilisé")
        ids_lecons.add(lid)
        ids_globaux.add(lid)
        if not texte_present(lec, "titre"):
            r.erreur(llieu, "titre manquant")
        if lec.get("type") == "lecon":
            blocs = lec.get("blocs") or []
            if not blocs:
                r.erreur(llieu, "aucun bloc")
            for i, b in enumerate(blocs, 1):
                blieu = f"{llieu}, bloc {i}"
                bt = b.get("type")
                if bt not in TYPES_BLOCS:
                    r.erreur(blieu, f"type de bloc inconnu « {bt} »")
                elif bt == "activite":
                    if b.get("ref") not in activites:
                        r.erreur(blieu, f"activité « {b.get('ref')} » introuvable")
                    else:
                        utilisations[b["ref"]] += 1
                        if not activites[b["ref"]].get("notation", {}).get("formative", False):
                            r.avertir(blieu, "activité non formative placée dans une leçon")
                        if "carnet" in b:
                            act = activites[b["ref"]]
                            if act.get("type") != "choix-unique":
                                r.erreur(blieu, "le lien « carnet » ne s'utilise qu'avec une activité à choix unique")
                            else:
                                ids_act = {c.get("id") for c in act.get("choix") or []}
                                valider_lien_carnet(b["carnet"], ids_act, b["ref"], blieu, r, ids_donnees, ids_sources)
                elif bt == "decision":
                    if not b.get("id") or not RE_ID.match(str(b.get("id"))):
                        r.erreur(blieu, "identifiant de décision manquant ou invalide")
                    elif b["id"] in ids_globaux or b["id"] in ids_sources:
                        r.erreur(blieu, "identifiant de décision déjà utilisé")
                    else:
                        ids_globaux.add(b["id"])
                        ids_sources.add(b["id"])
                    if not texte_present(b, "consigne"):
                        r.erreur(blieu, "« consigne » manquante")
                    if b.get("donnee") not in ids_donnees:
                        r.erreur(blieu, f"donnée « {b.get('donnee')} » absente du carnet")
                    choix = b.get("choix") or []
                    ids_ch = [c.get("id") for c in choix]
                    if len(choix) < 2 or len(set(ids_ch)) != len(ids_ch):
                        r.erreur(blieu, "au moins deux choix aux identifiants distincts sont nécessaires")
                    for c in choix:
                        if not RE_ID_CHOIX.match(str(c.get("id", ""))):
                            r.erreur(blieu, f"identifiant de choix « {c.get('id')} » : un seul caractère a-z ou 0-9")
                        if not (texte_present(c, "texte") and texte_present(c, "implication")):
                            r.erreur(blieu, f"choix « {c.get('id')} » : « texte » et « implication » sont obligatoires")
                        if not (texte_present(c, "trace") or texte_present(c, "etat")):
                            r.erreur(blieu, f"choix « {c.get('id')} » : « trace » ou « etat » est obligatoire")
                        if "pertinence" in c and c.get("pertinence") not in ("bonne", "moyenne", "faible"):
                            r.erreur(blieu, f"choix « {c.get('id')} » : pertinence « bonne », « moyenne » ou « faible »")
                        schema = c.get("schema")
                        if schema is not None:
                            if c.get("pertinence") not in ("bonne", "moyenne", "faible"):
                                r.erreur(blieu, f"choix « {c.get('id')} » : un schéma exige une pertinence")
                            if schema.get("sens") not in ("convergence", "divergence"):
                                r.erreur(blieu, f"choix « {c.get('id')} » : sens « convergence » ou « divergence »")
                            if not texte_present(schema, "titre"):
                                r.erreur(blieu, f"choix « {c.get('id')} » : titre de schéma manquant")
                            branches = schema.get("branches") or []
                            if len(branches) < 2:
                                r.erreur(blieu, f"choix « {c.get('id')} » : le schéma compare au moins deux supports")
                            for j, br in enumerate(branches, 1):
                                if not isinstance(br, dict) or not (texte_present(br, "libelle") and texte_present(br, "valeur")):
                                    r.erreur(blieu, f"choix « {c.get('id')} » : branche {j} sans libellé ou sans valeur")
                elif bt == "tableau":
                    cols = b.get("colonnes") or []
                    if not cols or not b.get("lignes"):
                        r.erreur(blieu, "tableau sans colonnes ou sans lignes")
                    for j, ligne in enumerate(b.get("lignes") or [], 1):
                        if len(ligne) != len(cols):
                            r.erreur(blieu, f"ligne {j} : {len(ligne)} cellules pour {len(cols)} colonnes")
                elif bt == "definition":
                    entrees = b.get("entrees")
                    if entrees:
                        if len(entrees) < 2:
                            r.erreur(blieu, "« entrees » doit contenir au moins deux définitions")
                        for j, e in enumerate(entrees, 1):
                            if not (texte_present(e, "terme") and texte_present(e, "texte")):
                                r.erreur(blieu, f"entrée {j} : « terme » et « texte » sont obligatoires")
                    elif not (texte_present(b, "terme") and texte_present(b, "texte")):
                        r.erreur(blieu, "« terme » et « texte » sont obligatoires")
                elif bt == "visuel":
                    if not texte_present(b, "titre"):
                        r.erreur(blieu, "« titre » est obligatoire")
                    if b.get("variante") == "services":
                        cas = b.get("cas") or []
                        if len(cas) < 2:
                            r.erreur(blieu, "au moins deux services sont nécessaires")
                        for j, c in enumerate(cas, 1):
                            if not (texte_present(c, "service") and texte_present(c, "information")) or not c.get("donnees"):
                                r.erreur(blieu, f"service {j} : « service », « donnees » et « information » sont obligatoires")
                        continue
                    if b.get("variante") == "regards":
                        regards = b.get("regards") or []
                        if len(regards) < 2:
                            r.erreur(blieu, "au moins deux regards sont nécessaires")
                        for j, g in enumerate(regards, 1):
                            if not (texte_present(g, "terme") and texte_present(g, "texte") and texte_present(g, "exemple")):
                                r.erreur(blieu, f"regard {j} : « terme », « texte » et « exemple » sont obligatoires")
                        commun = b.get("commun") or {}
                        if not (texte_present(commun, "titre") and texte_present(commun, "texte")):
                            r.erreur(blieu, "« commun.titre » et « commun.texte » sont obligatoires")
                        continue
                    if not texte_present(b, "chapo"):
                        r.erreur(blieu, "« chapo » est obligatoire")
                    etapes = b.get("etapes") or []
                    if len(etapes) < 2:
                        r.erreur(blieu, "au moins deux étapes sont nécessaires")
                    for j, e in enumerate(etapes, 1):
                        if not (texte_present(e, "titre") and texte_present(e, "texte")):
                            r.erreur(blieu, f"étape {j} : « titre » et « texte » sont obligatoires")
                        tableau = e.get("tableau")
                        if tableau:
                            cols = tableau.get("colonnes") or []
                            if not cols or not tableau.get("lignes"):
                                r.erreur(blieu, f"étape {j} : tableau sans colonnes ou sans lignes")
                            for k, ligne in enumerate(tableau.get("lignes") or [], 1):
                                if len(ligne) != len(cols):
                                    r.erreur(blieu, f"étape {j}, ligne {k} : {len(ligne)} cellules pour {len(cols)} colonnes")
                    for j, p in enumerate(b.get("pied") or [], 1):
                        if not (texte_present(p, "terme") and texte_present(p, "texte")):
                            r.erreur(blieu, f"pied {j} : « terme » et « texte » sont obligatoires")
                elif bt == "schema":
                    if not texte_present(b.get("source") or {}, "libelle") or not texte_present(b, "flux"):
                        r.erreur(blieu, "« source.libelle » et « flux » sont obligatoires")
                    cibles = b.get("cibles") or []
                    if len(cibles) < 2:
                        r.erreur(blieu, "au moins deux cibles sont nécessaires")
                    for j, c in enumerate(cibles, 1):
                        if not all(texte_present(c, k) for k in ("libelle", "usage", "detail")):
                            r.erreur(blieu, f"cible {j} : « libelle », « usage » et « detail » sont obligatoires")
                    if not texte_present(b, "legende"):
                        r.avertir(blieu, "schéma sans légende (préciser s'il s'agit d'un exemple illustratif)")
                elif bt == "comparateur":
                    valider_comparateur(b, blieu, r)
                elif bt == "simulateur":
                    couverts_blocs |= valider_simulateur(b, blieu, objectifs, r, ids_donnees, ids_sources)
                elif bt == "fiche":
                    if not mod.get("fiche"):
                        r.erreur(blieu, "bloc « fiche » : le module doit définir « fiche » (titre, introduction, reflexes, rappel)")
                    continue
                elif bt in ("chronologie", "memo"):
                    if b.get("disposition", "enchainement") != "enchainement":
                        r.erreur(blieu, "« disposition » (facultatif) : seule la valeur « enchainement » est prévue")
                    etapes = b.get("etapes") or []
                    if len(etapes) < 2:
                        r.erreur(blieu, "au moins deux étapes sont nécessaires")
                    for j, e in enumerate(etapes, 1):
                        if not (texte_present(e, "titre") and texte_present(e, "texte")):
                            r.erreur(blieu, f"étape {j} : « titre » et « texte » sont obligatoires")
                elif not texte_present(b, "texte"):
                    r.erreur(blieu, "« texte » manquant")
            if "affichage" in lec:
                valider_affichage(lec, llieu, r)
            if blocs and blocs[-1].get("type") != "aretenir":
                r.avertir(llieu, "la leçon ne se termine pas par un bloc « aretenir »")
        elif lec.get("type") == "evaluation":
            qs = lec.get("activites") or []
            if not qs:
                r.erreur(llieu, "évaluation sans question")
            for q in qs:
                if q not in activites:
                    r.erreur(llieu, f"question « {q} » introuvable")
                else:
                    utilisations[q] += 1
                    if activites[q].get("notation", {}).get("formative", True):
                        r.avertir(llieu, f"question « {q} » marquée formative dans une évaluation")
            if lec.get("presentation", "toutes") not in PRESENTATIONS:
                r.erreur(llieu, f"« presentation » doit valoir {sorted(PRESENTATIONS)}")
            if lec.get("correction", "immediate") not in CORRECTIONS:
                r.erreur(llieu, f"« correction » doit valoir {sorted(CORRECTIONS)}")
            elif lec.get("correction") == "differee" and lec.get("presentation") != "une-par-une":
                r.erreur(llieu, "« correction » : « differee » ne s'utilise qu'avec « presentation » : « une-par-une »")
            for cle in ("libelleValider", "messageSeuilAtteint", "messageSeuilNonAtteint"):
                if cle in lec and not texte_present(lec, cle):
                    r.erreur(llieu, f"« {cle} » doit être un texte non vide")
            if ("messageSeuilAtteint" in lec or "messageSeuilNonAtteint" in lec) and \
                    (mod.get("validation") or {}).get("seuilReussite") is None:
                r.avertir(llieu, "messages de seuil définis sans validation.seuilReussite : ils ne s'afficheront pas")
            if "ecranFinal" in lec:
                f = lec["ecranFinal"]
                msgs = f.get("messages") if isinstance(f, dict) else None
                if not isinstance(f, dict) or not texte_present(f, "titre") or not isinstance(msgs, list) or len(msgs) < 2:
                    r.erreur(llieu, "« ecranFinal » : « titre » et au moins deux « messages » sont obligatoires")
                else:
                    for j, msg in enumerate(msgs, 1):
                        if not (texte_present(msg, "titre") and texte_present(msg, "texte")):
                            r.erreur(llieu, f"ecranFinal, message {j} : « titre » et « texte » sont obligatoires")
            messages = lec.get("messagesResultat")
            if messages is not None:
                if not isinstance(messages, list) or not messages:
                    r.erreur(llieu, "« messagesResultat » doit être une liste non vide")
                else:
                    for j, msg in enumerate(messages, 1):
                        if not isinstance(msg.get("min"), (int, float)) or not 0 <= msg["min"] <= 100 or not texte_present(msg, "texte"):
                            r.erreur(llieu, f"message {j} : « min » (0 à 100, en %) et « texte » sont obligatoires")
                    if not any(msg.get("min") == 0 for msg in messages):
                        r.avertir(llieu, "aucun message avec « min » à 0 : un score faible n'aura pas de message")
        else:
            r.erreur(llieu, f"type de leçon inconnu « {lec.get('type')} »")

    for id_act, act in activites.items():
        if id_act in ids_globaux:
            r.erreur(f"activité {id_act}", "identifiant déjà utilisé ailleurs")
        ids_globaux.add(id_act)
        valider_activite(id_act, act, objectifs, r)
        if utilisations.get(id_act, 0) == 0:
            r.avertir(f"activité {id_act}", "définie mais jamais utilisée")
        elif utilisations[id_act] > 1:
            r.erreur(f"activité {id_act}", "utilisée plusieurs fois")

    val = mod.get("validation") or {}
    if val.get("navigation") not in NAVIGATIONS:
        r.erreur(lieu, f"validation.navigation doit valoir {sorted(NAVIGATIONS)}")
    seuil = val.get("seuilReussite")
    ev = val.get("evaluation")
    if ev:
        if not any(l.get("id") == ev and l.get("type") == "evaluation" for l in lecons):
            r.erreur(lieu, f"validation.evaluation « {ev} » ne désigne pas une leçon de type evaluation")
        if seuil is not None and (not isinstance(seuil, (int, float)) or not 0 <= seuil <= 100):
            r.erreur(lieu, "validation.seuilReussite doit être compris entre 0 et 100 (ou absent : module « terminé » sans seuil)")
    elif seuil is not None:
        r.erreur(lieu, "validation.seuilReussite n'a de sens qu'avec validation.evaluation")
    tmax = val.get("tentativesMax")
    if tmax is not None and (not isinstance(tmax, int) or isinstance(tmax, bool) or tmax < 1):
        r.erreur(lieu, "validation.tentativesMax doit être un entier ≥ 1 (ou absent : tentatives illimitées)")
    if val.get("scoreRetenu", "meilleur") not in SCORES_RETENUS:
        r.erreur(lieu, f"validation.scoreRetenu doit valoir {sorted(SCORES_RETENUS)}")
    if "libelleEchec" in val and not texte_present(val, "libelleEchec"):
        r.erreur(lieu, "validation.libelleEchec doit être un texte non vide")
    for id_act, act in activites.items():
        rem = act.get("remediation")
        if rem is None:
            continue
        if not isinstance(rem, dict) or not all(texte_present(rem, k) for k in ("module", "notion", "resume")):
            r.erreur(f"activité {id_act}", "« remediation » : « module », « notion » et « resume » sont obligatoires")
        else:
            renvois.append((id_act, rem["module"]))
    couverts = {a.get("objectif") for a in activites.values()} | couverts_blocs
    for o in objectifs - couverts:
        r.avertir(lieu, f"objectif « {o} » n'est couvert par aucune activité")


def valider():
    """Renvoie (catalogue, modules, rapport)."""
    r = Rapport()
    catalogue = charger_json(DOSSIER_CONTENUS / "catalogue.json", r)
    modules = {}
    if catalogue is None:
        return None, modules, r
    for cle in ("id", "titre", "sousTitre", "institution", "version", "introduction"):
        if not texte_present(catalogue, cle):
            r.erreur("catalogue", f"« {cle} » manquant")
    vus, numeros, ids_globaux, renvois = set(), set(), set(), []
    ids_donnees, ids_sources, ids_lecons = set(), set(), {}
    carnet = catalogue.get("carnet")
    if not isinstance(carnet, dict):
        r.erreur("catalogue", "« carnet » manquant")
    else:
        for cle in ("titre", "interrupteur", "vide", "misAJour", "trace", "etat", "fermer"):
            if not texte_present(carnet, cle):
                r.erreur("catalogue, carnet", f"« {cle} » manquant")
        for d in carnet.get("donnees") or []:
            did = d.get("id")
            dlieu = f"catalogue, carnet, donnée « {did} »"
            if not did or not RE_ID.match(str(did)) or did in ids_donnees:
                r.erreur(dlieu, "identifiant manquant, invalide ou en double")
            else:
                ids_donnees.add(did)
            for cle in ("titre", "creee", "reprises", "absente"):
                if not texte_present(d, cle):
                    r.erreur(dlieu, f"« {cle} » manquant")
            if not isinstance(d.get("module"), int) or isinstance(d.get("module"), bool):
                r.erreur(dlieu, "« module » doit être le numéro du module")
            if not d.get("depuis") or not RE_ID.match(str(d.get("depuis"))):
                r.erreur(dlieu, "« depuis » doit être l'identifiant de la leçon qui révèle la donnée")
            else:
                ids_lecons.setdefault(d["depuis"], []).append(did)
        if not ids_donnees:
            r.erreur("catalogue, carnet", "aucune donnée")
    for entree in catalogue.get("modules") or []:
        mid = entree.get("id")
        if not mid or not RE_ID.match(mid) or mid in vus:
            r.erreur("catalogue", f"identifiant de module manquant, invalide ou en double : {mid}")
        vus.add(mid)
        if entree.get("numero") in numeros:
            r.erreur("catalogue", f"numéro de module en double : {entree.get('numero')}")
        numeros.add(entree.get("numero"))
        if entree.get("etat") == "disponible":
            mod = charger_json(DOSSIER_CONTENUS / "modules" / str(entree.get("fichier")), r)
            if mod is not None:
                valider_module(mod, entree, r, ids_globaux, renvois, ids_donnees, ids_sources)
                modules[mid] = mod
        elif entree.get("etat") == "a-venir":
            for cle in ("titre", "objectif"):
                if not texte_present(entree, cle):
                    r.erreur(f"catalogue, module {mid}", f"« {cle} » manquant")
        else:
            r.erreur(f"catalogue, module {mid}", "« etat » doit valoir « disponible » ou « a-venir »")
    for lid, donnees in ids_lecons.items():
        if lid not in ids_globaux:
            r.erreur("catalogue, carnet", f"« depuis » : « {lid} » ne correspond à aucune leçon ({', '.join(donnees)})")
    for id_act, cible in renvois:
        if cible not in vus:
            r.erreur(f"activité {id_act}", f"remediation.module « {cible} » absent du catalogue")
    rec = catalogue.get("reconnaissance")
    if rec is not None:
        if not isinstance(rec, dict) or not texte_present(rec, "titre") or not texte_present(rec, "mention"):
            r.erreur("catalogue", "« reconnaissance » : « titre » et « mention » (caractère non officiel) sont obligatoires")
        elif rec.get("moduleFinal") is not None and rec.get("moduleFinal") not in modules:
            r.erreur("catalogue", f"reconnaissance.moduleFinal « {rec.get('moduleFinal')} » n'est pas un module disponible")
        elif not isinstance(rec.get("conditions", {}), dict):
            r.erreur("catalogue", "reconnaissance.conditions doit être un objet")
    testeurs = catalogue.get("testeurs")
    if testeurs is not None:
        if not isinstance(testeurs, list) or len(testeurs) < 1:
            r.erreur("catalogue", "« testeurs » doit être une liste non vide")
        else:
            ids_testeurs = set()
            for i, t in enumerate(testeurs, 1):
                if not isinstance(t, dict) or not RE_SLUG.match(str(t.get("id") or "")) or not texte_present(t, "nom"):
                    r.erreur("catalogue", f"testeur {i} : « id » (lettres minuscules et tirets) et « nom » sont obligatoires")
                elif t["id"] in ids_testeurs:
                    r.erreur("catalogue", f"testeur « {t['id']} » en double")
                else:
                    ids_testeurs.add(t["id"])
    return catalogue, modules, r


def afficher_rapport(r):
    for a in r.avertissements:
        print(f"  ⚠ {a}")
    for e in r.erreurs:
        print(f"  ✗ {e}")
    print(f"Validation : {len(r.erreurs)} erreur(s), {len(r.avertissements)} avertissement(s).")


if __name__ == "__main__":
    _, mods, rapport = valider()
    print(f"Modules disponibles analysés : {', '.join(mods) or 'aucun'}")
    afficher_rapport(rapport)
    sys.exit(1 if rapport.erreurs else 0)
