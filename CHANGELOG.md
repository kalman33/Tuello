# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]

    - Visites guidées refaites pour la nouvelle interface : toutes les pages, choix de la visite à l'accueil et dans les paramètres

## [1.2.51.0] - 2026-12-27

    - Interface : navigation, mocks HTTP et rejeu modernisés
    - Mocks HTTP : streaming, annulation et réutilisation des requêtes ; profils conservés au changement
    - Spy : enregistrement conservé après la mise en veille, rejeu fiabilisé
    - Corrections de bugs et d'affichage

## [1.2.50.0] - 2026-12-20

    - Formulaires : mémorisation (Alt+Maj+E) et remplissage (Alt+Maj+F) par URL
    - Formateur JSON : erreurs localisées, réparation, plein écran, objets JavaScript convertis
    - Spy : menu circulaire (Alt+Maj+M), capture annotée, vitesse de rejeu, captures plus fiables
    - Mosaïque : sites épinglés affichés aussi dans leurs catégories
    - Angular 22

## [1.2.49.0] - 2026-12-03

    - Fiche Store : description traduite (anglais / français)
    - Recherche d'éléments : compteur affiché dans la langue du panneau

## [1.2.48.0] - 2026-11-20

    - Enregistrer & rejouer HTTP : « Vider » puis enregistrer ne fait plus revenir les anciens mocks

## [1.2.47.0] - 2026-11-19

    - Mock HTTP : plusieurs mocks par URL selon le body de la requête

## [1.2.46.0] - 2026-11-10

    - Mock HTTP / Export librairie : avertissement quand la profondeur confond deux API

## [1.2.45.0] - 2026-11-10

    - Enregistrer & rejouer HTTP / Export librairie : réponses texte rejouées sans guillemets, statuts 204 servis

## [1.2.44.0] - 2026-11-09

    - Enregistrer & rejouer HTTP / Spy : requêtes des iframes qui naviguent aussitôt désormais enregistrées

## [1.2.43.0] - 2026-11-07

    - Tags : * dans l'url de l'api, édition de l'url, de la clef json et du libellé
    - Spy : rejeu sur l'écran courant, export Playwright uniquement en local
    - Track : explication du choix Query string / Body

## [1.2.42.0] - 2026-11-01

    - Mosaïque : sections repliables dans les catégories et sites épinglés

## [1.2.41.0] - 2026-10-31

    - Spy : rejeu accéléré étendu aux actions dans les iframes

## [1.2.40.0] - 2026-10-31

    - Mock HTTP : mocks filtrés par niveau de frame (page principale / iframe)
    - Spy : URL de navigation et commentaire affichés au survol du tag
    - Rapport HTML : images affichées en image, JSON contenu dans la colonne

## [1.2.39.0] - 2026-10-31

    - Spy : rejeu par élément avec position en secours (cibles auto-réparées)
    - Mosaïque : association d'un scénario à tous les sites d'une catégorie

## [1.2.38.0] - 2026-10-28

    - Spy : bouton Annuler à l'enregistrement, aperçu d'un clic, rejeu fiabilisé
    - Mosaïque : ajout d'un site par clic droit, badge scénario mis à jour immédiatement

## [1.2.37.0] - 2026-10-28

    - Spy : rejeu accéléré (option) : les actions partent dès que leur cible est affichée
    - Spy : durée du rejeu affichée

## [1.2.36.0] - 2026-10-24

    - UI : champs, boutons et dialogs modernisés
    - Dépendances : mises à jour mineures

## [1.2.35.0] - 2026-10-24

    - Paramètres : sauvegarde et import sélectifs par catégorie

## [1.2.34.0] - 2026-10-11

    - Export Playwright : test exécutable en CI GitLab
    - Liste des actions : détails du test et des vérifications en infobulle

## [1.2.33.0] - 2026-10-09

    - Tracker de ressources : corrections et performances

## [1.2.32.0] - 2026-10-09

    - Recherche d'éléments : corrections, performances, sélecteur de type et choix de l'affichage
    - Rapport : recherche HTTP trouve aussi les clés JSON

## [1.2.31.0] - 2026-10-08

    - Ajout du mode side panel

## [1.2.30.0] - 2026-10-08

    - Rapport : copie rapide et mise en évidence toujours visible, avertissement si header inaccessible en JS
    - Fix : requêtes HTTP en erreur non-JSON capturées et chronologie actions/HTTP corrigée
    - Navigation : onglets Paramètres et Raccourcis intervertis

## [1.2.29.0] - 2026-10-06

    - Rapport : mise en évidence d'un header de requête
    - Fix : import HTTP écrasant un verbe différent sur la même clé
    - Fix : export des bouchons HTTP désynchronisé de la prise en compte du verbe
    - Verbose : logs du mock/record HTTP plus complets et alignés XHR/fetch

## [1.2.28.0] - 2026-10-05

    - Fix : effacement des bouchons HTTP corrompu par une course avec l'enregistrement actif
    - Rapport : headers HTTP enregistrés et mise en évidence d'une donnée (réponse/header)
    - Rapport : recherche interactive dans les réponses/headers HTTP
    - Rapport : autocomplétion de l'utilisateur à partir de l'historique

## [1.2.27.0] - 2026-10-04

    - Rapport : repère de clic corrigé dans les iframes (conversion en coordonnées de page top-level)
    - Enregistrement HTTP : correction d'une perte de requêtes quand Spy et Recorder HTTP s'activaient en même temps
    - Ajout du script npm run package pour zipper l'extension Chrome

## [1.2.26.0] - 2026-10-03

    - Rapport HTML de session : actions, requêtes HTTP, logs console et captures d'écran
    - Rapport HTML : infos de session, export des bouchons, accordéons et design mosaïque
    - Rapport : images redimensionnées à 600px pour plus de fluidité
    - Mosaïque : import des favoris du navigateur
    - Menu : Paramètres déplacé sous Rapport, capture auto HTTP toujours active

## [1.2.25.0] - 2026-09-12

    - Mosaïque : un site de la racine se range dans une catégorie en le glissant sur la tuile du dossier — le dossier visé s'ouvre pour signaler qu'il recevra le site
    - Mosaïque : pendant ce glisser, les tuiles dossier ne sont plus décalées par le réordonnancement au moment où le curseur les atteint (elles devenaient impossibles à viser)
    - Mosaïque : à l'intérieur d'une catégorie, le bouton retour devient une zone de dépôt qui remet le site glissé à la racine
    - Mosaïque : un message confirme la catégorie d'arrivée du site déplacé, dont la tuile a disparu de la vue

## [1.2.24.0] - 2026-09-08

    - Spy & Replay : le bouton stop interrompt aussi un rejeu en cours (jusqu'ici seule la pause permettait de reprendre la main)
    - Spy & Replay : la navigation initiale de l'enregistrement n'est plus perdue une fois sur deux
    - Spy & Replay : les navigations faites hors de la page sont enregistrées — favori, URL saisie, boutons précédent/suivant et rechargement (F5), rejoué comme tel
    - Mosaïque : taper un caractère alors que le focus a quitté la recherche (navigation clavier, clic sur une tuile) redonne le focus au champ et y reporte la frappe

## [1.2.23.0] - 2026-09-07

    - Spy & Replay : les commentaires enregistrés s'affichent pendant le rejeu dans un bandeau lisible, visible jusqu'à l'action suivante (entre 2 et 10 secondes)
    - Spy & Replay : le bandeau de commentaire est retiré avant chaque capture d'écran et à la fin du rejeu, pour ne pas fausser la comparaison d'images
    - Spy & Replay : la saisie d'un commentaire pendant l'enregistrement place directement le curseur dans le champ
    - Spy & Replay : rejeu plus rapide — le repère visuel d'une action ne retarde plus l'action suivante (une demi-seconde gagnée par action)
    - Spy & Replay : recherche par libellé nettement plus rapide sur les pages volumineuses (parcours des textes au lieu de tous les éléments, et mémorisation du dernier élément trouvé pour un libellé)
    - Spy & Replay : le repère visuel d'une action ne peut plus décaler la mise en page ni s'interposer devant l'élément visé

## [1.2.22.0] - 2026-09-06

    - Spy & Replay : sélection d'un élément par son libellé (Maj + clic), pour les éléments dont la position change d'une exécution à l'autre (chiffres d'un code PIN mélangés)
    - Mosaïque : un scénario lancé depuis une tuile n'ouvre plus le panneau Tuello, même lorsqu'une action échoue
    - Spy & Replay : les champs de saisie sont enregistrés avec un sélecteur CSS et retrouvés par ce sélecteur au rejeu — les coordonnées seules échouaient dès que la mise en page avait bougé (bandeau, iframe redimensionnée, contenu chargé plus tard)
    - Spy & Replay : une saisie non rejouée dans l'iframe attendue est retentée dans les autres iframes de la page (corrige les formulaires en iframe dont l'URL change entre l'enregistrement et le rejeu, ex. redirection d'authentification)
    - Spy & Replay : la valeur est désormais posée via le setter natif du champ, pour les applications React/Vue qui ignoraient l'écriture directe et réaffichaient l'ancienne valeur
    - Spy & Replay : une saisie dont le champ est introuvable est signalée comme échec (avec trace en console) au lieu d'être appliquée silencieusement à un élément quelconque

## [1.2.21.0] - 2026-09-06

    - Mosaïque : navigation clavier étendue aux vues grille (catégories, sites) et aux résultats de recherche, en plus de l'arborescence
    - Mosaïque : flèches haut/bas pour changer de rangée, gauche/droite pour se déplacer dans la rangée (gauche/droite restent au champ de recherche tant qu'on y saisit du texte)
    - Mosaïque : Alt+1 à Alt+9 ouvrent directement les 9 premiers éléments affichés (Ctrl/Cmd en plus pour un onglet en arrière-plan), y compris en AZERTY et sous macOS
    - Mosaïque : Échap défait un niveau de contexte à la fois — recherche, puis curseur, puis retour aux catégories
    - Mosaïque : aide des raccourcis clavier accessible par F1 ou depuis la barre d'outils
    - Mosaïque : mise en surbrillance et défilement automatique de la tuile sous le curseur clavier
    - Mosaïque : les raccourcis ne pilotent plus la liste lorsqu'une boîte de dialogue est ouverte
    - Extension : l'icône Tuello reste cliquable sur les pages non instrumentables (nouvel onglet, chrome://, pages d'extension) et ouvre la Mosaïque — ou le panneau Tuello si l'on est déjà dans la Mosaïque
    - Mosaïque : nouvelle vue arborescence, navigation clavier et édition sur place des catégories/URLs
    - Mosaïque : association d'un scénario Spy & Replay à une tuile, lancé automatiquement à l'ouverture de l'URL
    - Spy & Replay : sauvegarde d'un enregistrement en scénario réutilisable
    - Spy & Replay : raccourcis clavier adaptés aux claviers Mac/Windows et affichage refondu
    - Spy & Replay : capture d'image plus fiable pendant la navigation
    - Export "Lib" : choix entre export verbeux ou compact des bouchons
    - Optimisations IHM (thème, layout, styles Mosaïque/Recorder/Settings) et performances Mosaïque

## [1.2.20.0] - 2026-09-03

    - Mock HTTP : correction du blocage complet de la page quand le mock est activé sans aucun mock enregistré
    - Mock HTTP : les mocks supprimés ne sont plus servis jusqu'au rechargement de la page
    - Mock HTTP : prise en compte de la méthode HTTP (GET et POST sur une même URL ne s'écrasent plus)
    - Mock HTTP : corrections des mocks 204/304, des codes HTTP absents ou invalides et des mocks à wildcard ignorés
    - Hors mode mock, les erreurs réseau et les annulations (AbortController) ne sont plus converties en 404
    - Record HTTP : persistance centralisée dans le service worker (plus de perte d'enregistrements entre onglets)
    - Recorder HTTP : sauvegarde différée pendant l'édition, message d'import affiché après le parsing, export corrigé
    - Activation du mock/enregistrement et profondeur de comparaison propagées à tous les onglets ouverts
    - Spy & Replay : recherche d'image plus fiable (lazy-loading, images responsive, backgrounds CSS, images cross-origin)
    - Spy & Replay : message d'erreur affiché quand la capture d'image échoue
    - Sécurité : les messages provenant d'autres fenêtres ne peuvent plus injecter de mocks
    - Dépendances : montée en Angular 21.2 et de l'outillage de build (72 → 5 vulnérabilités, plus aucune critique ni haute), durcissement npm contre les attaques de supply chain
    - Outillage : eslint 10 (flat config) et lint réparé, @types/chrome 0.2.8, webpack-cli 7 ; correction de la fenêtre npm min-release-age qui figeait les installations
    - Spy & Replay : état d'enregistrement isolé par onglet et éditions du panneau (suppression, réordonnancement, import) plus écrasées par le service worker
    - Spy & Replay : correction du raccourci commentaire, des résultats d'actions et du lancement concurrent du player
    - Spy & Replay : comparaison d'images fiabilisée

## [1.2.19.0] - 2026-05-19

    - Ajout du module Recherche dans la Mosaïque
    - Optimisations CSS

## [1.2.18.0] - 2026-05-17

    - Ajout de la fonctionnalité Mosaïque (vue multi-tuiles par catégories/URLs)
    - Optimisations diverses (Recorder HTTP, scripts d'injection)

## [1.2.17.0] - 2026-05-10

    - Recorder HTTP : affichage de la key dans la liste des enregistrements

## [1.2.16.0] - 2026-04-23

    - Export "Lib" (exportTuelloTemplate) : mise à niveau complète alignée sur le moteur de mock HTTP de l'extension

## [1.2.15.0] - 2026-04-22

    - Mock HTTP : clonage de la réponse mockée pour éviter que l'application consommatrice mute l'objet stocké dans le record (corrige le cas où revenir sur un écran renvoyait une version modifiée au lieu du mock d'origine)
    - Mock HTTP (XHR) : suppression du double déclenchement de `onreadystatechange` pour les requêtes placées en queue
    - Mock HTTP (XHR) : ajout des propriétés `responseURL` et `statusText` sur les requêtes mockées
    - Mock HTTP : les queues de requêtes en attente (XHR et fetch) sont désormais drainées vers le réseau lors de la désactivation du mock (évite les promesses fetch jamais résolues et les XHR bloqués)
    - Mock HTTP (fetch) : support des `URL` objects et `Request` objects en entrée de `fetch()` (corrige un crash)
    - Record HTTP (fetch) : l'intercepteur recorder capture maintenant les requêtes appelées avec un `Request` ou un `URL` (notamment Angular HttpClient en mode `withFetch()`)
    - Mock HTTP : normalisation de la casse des headers pour éviter les doublons `Content-Type` / `content-type`
    - Mock HTTP (XHR) : listener `error` ajouté avec `{ once: true }` pour éviter l'accumulation sur XHR réutilisés

## [1.2.14.0] - 2026-03-18

    - Corrections/Optimisation au niveau du mock and record HTTP

## [1.2.13.0] - 2026-03-10

    - Corrections packaging

## [1.2.11.0] - 2026-03-09

    - Corrections/Optimisation au niveau du mock and record HTTP

## [1.2.10.0] - 2026-02-10

    - Correction gestion CORS
    - Corrections/Optimisation au niveau du mock and record HTTP

## [1.2.9.0] - 2026-01-21

    - gestion des headers HTTP au niveau du mock and record HTTP
    - Correction sur la gestion des problèmes de CORS
    - Correction du mode verbose

## [1.2.7.0] - 2026-01-19

    - gestion des doublons au niveau du mock and record HTTP
    - gestion des appels CORS dans Tuello au niveau du mock and record HTTP
    - Correction affichage menu Tuello

## [1.2.6.0] - 2026-01-09

    optimisation spy and replay navigation
    correction au niveau de l'export du mock and record HTTP
    Correction du flash de tuello lors de la navigation

## [1.2.5.0] - 2026-01-03

    possibilité de basculer Tuello à gauche de l'écran
    Optimisations animation ouverture Tuello & search Elements

## [1.2.4.0] - 2026-01-02

    Refonte JSON Tools
    Corrections Track resources
    Refonte Rate & support us

## [1.2.3.0] - 2025-12-31

    Ajout de l'aide interactive
    Corrections de la recherche d'éléments

## [1.2.2.0] - 2025-12-29

    Correctifs compression lz4

## [1.2.1.0] - 2025-12-28

    Compression lz4 des données stockées
    ajout de la gestion des profils dans " Mock & record HTTP"

## [1.2.0.0] - 2025-12-28

    Optimisations
    Ajout de la possibilité de rajouter les mocks lors d'imports dans " Mock & record HTTP"

## [1.1.2.0] - 2025-03-22

    petits correctifs

## [1.1.1.0] - 2025-03-08

    Gestion des erreurs sur le formateur JSON

## [1.1.0.0] - 2025-02-09

    Montée version bibliotheques
    Migration de jsoneditor à svelte-jsoneditor
    Ajout du formateur JSON

## [1.0.0.28] - 2025-01-06

    correction intercepteur http du recorder

## [1.0.0.27] - 2024-06-17

    Correctifs sur le spy & replay
    Ajout du mode verbeux

## [1.0.0.26] - 2024-06-17

    Correctifs sur le spy & replay

## [1.0.0.25] - 2024-05-26

    Ajout du navigate sur le spy & replay

## [1.0.0.24] - 2024-05-16

    Corrections sur l'activation de Tuello

## [1.0.0.23] - 2024-05-13

    Corrections dans exportTuelloTemplate

## [1.0.0.22] - 2024-05-06

    Refonte manager pour mock/record http : correctifs

## [1.0.0.21] - 2024-05-04

    Refonte manager pour mock/record http

## [1.0.0.20] - 2024-04-29

    Refonte manager pour mock/record http

## [1.0.0.19] - 2024-04-18

    Correctifs mineurs

## [1.0.0.18] - 2024-04-17

    Correctifs mineurs

## [1.0.0.17] - 2024-04-16

    Correctifs mineurs

## [1.0.0.16] - 2024-04-12

    Refonte injection script httprecorderer.js et httpmock.js
    Ajout des options dans le recorder http pour avoir la possibilité de ne pas effacer les élements déjà enregistrés ainsi que la possibilité de n'enregistrer que les éléments faisant parti d'un filtre

## [1.0.0.15] - 2024-03-31

    Correctifs

## [1.0.0.14] - 2024-03-25

    Correctifs

## [1.0.0.13] - 2024-03-25

    Correctifs record XMLHTTPRequest + Tags

## [1.0.0.12] - 2024-03-04

    Refonte record/mock XMLHTTPRequest

## [1.0.0.11] - 2024-03-04

    Ajout des tags

## [1.0.0.10] - 2024-02-03

    Correction export bibliotheque

## [1.0.0.9] - 2024-01-25

    Ajout fonctionnalités mineures

## [1.0.0.8] - 2024-01-22

    Corrections mineures

## [1.0.0.7] - 2024-01-21

    ajout "rate and support"‚
    diminution taille contentscript

## [1.0.0.6] - 2024-01-05

    ajout params dans le settings

## [1.0.0.5] - 2024-01-05

    Corrections search elements

## [1.0.0.4] - 2023-12-30

    Correction gestion du tracking

## [1.0.0.3] - 2023-12-18

    Gestion tracking body

## [1.0.0.2] - 2023-09-24

    affichage de la recherche d'élement via des canvas au lieu de background color

## [1.0.0.1] - 2023-09-10

    affichage de la recherche d'élement via des canvas au lieu de background color

## [1.0.0.0] - 2023-07-16
