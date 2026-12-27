# Fiche Chrome Web Store — Tuello

Tout ce qu'il faut pour mettre à jour la fiche dans la
[console développeur](https://chrome.google.com/webstore/devconsole).

## 1. Visuels

```bash
npm run build
SHOTS=1 node store-assets/demo-video.mjs en   # captures brutes → img/store-*.png (prérequis : voir § 6)
node store-assets/generate.mjs                # visuels finaux
```

Génère dans `store-assets/out/{en,fr}/` :

| Fichier                                            | Emplacement dans la console                                      |
| -------------------------------------------------- | ---------------------------------------------------------------- |
| `screenshot-1.png` … `screenshot-5.png` (1280×800) | Store listing → Screenshots (jusqu'à 5)                          |
| `promo-small-440x280.png`                          | Small promo tile                                                 |
| `promo-marquee-1400x560.png`                       | Marquee promo tile (utilisée si Google met l'extension en avant) |

Les captures sont construites à partir de `img/store-1-mocks.png` … `img/store-5-inspect.png`, prises automatiquement
sur le Tuello Playground (`demo/`) par le script de la vidéo, avec la mosaïque de `store-assets/mosaic-demo.json`.
Pour n'en refaire qu'une partie : `SKIP=mocks,json,track,form,search,replay` saute des scènes, `OUT_DIR=<dossier>`
écrit ailleurs.

Les visuels FR se chargent dans la fiche localisée « Français » (console → Store listing → langue).

## 2. Résumé (manifest)

Défini dans `chrome/_locales/{en,fr}/messages.json` (132 caractères max), publié avec la prochaine version :

- **EN** : Mock API responses, intercept XHR/fetch, record & replay browser tests with visual regression, track elements and format JSON.
- **FR** : Mockez vos API (XHR/fetch), enregistrez et rejouez vos tests avec comparaison visuelle, suivez les éléments et formatez le JSON.

## 3. Description détaillée — EN

```text
Tuello is a free toolkit for front-end developers and QA engineers: mock APIs, record and replay test scenarios with visual regression, share HTML test reports, and inspect what your pages send — right from Chrome, no setup, no backend changes.

▶ Try it now on the Tuello Playground, a demo shop made for testing: https://kalman33.github.io/Tuello/

🔄 MOCK HTTP REQUESTS
• Intercept XHR and fetch requests in real time
• Record real API responses, edit the JSON, replay them instantly
• Several mocks for the same URL, chosen by request body
• Profiles to switch between mock configurations
• Export your mocks as a JavaScript library to ship offline or demo versions of your app

🎬 RECORD & REPLAY TEST SCENARIOS
• Record clicks, inputs, navigation and scrolling — iframes included
• Locate elements by label or by image, not only by CSS selector
• Every recording action under your cursor with a circular menu (Alt+Shift+M)
• Add comments and annotated screenshots (frame, brush) to document your scenarios
• Add checks and export your scenario as a Playwright test
• Pick the replay speed
• Replay with visual comparison to catch UI regressions
• HTTP mocks synchronized during replay for consistent results

📝 FORM MEMORY
• Remember a filled-in form (Alt+Shift+E), fill it in again in one go (Alt+Shift+F)
• One memory per page; the form is never submitted for you
• Stays on your computer: never exported, passwords are never saved

📊 SHAREABLE TEST REPORTS
• One self-contained HTML report per session
• Recorded actions, HTTP requests (headers, bodies), console logs
• Visual comparison side by side: reference, actual, difference

🧩 MOSAIC: ALL YOUR ENVIRONMENTS AT A GLANCE
• Your sites as visual tiles, grouped by category and section
• Import your browser bookmarks in one click, pin your favorites
• Attach a scenario to a site: it plays automatically when the site opens

📡 TRACK ANALYTICS & RESOURCES
• Watch HTTP requests and their payload (analytics tags, tracking calls…)
• Track HTML tags, attributes (aria-*, data-*) or text as you navigate
• Regular expressions supported

🔍 SEARCH ELEMENTS
• By tag, attribute, text or CSS selector, with highlighting and match count
• Display any attribute next to matching elements

📋 JSON TOOLS
• Paste broken JSON: every error is located and explained, with one-click repair
• Full-screen editor; JavaScript objects copied from code are converted to JSON
• Interactive JSON viewer for API responses

✨ AND MORE
• Guided tours for each feature • Dark mode • English & French
• Full import/export of your configuration
• Your mocks and recordings are stored locally in your browser

Open source: https://github.com/kalman33/Tuello
```

## 4. Description détaillée — FR

```text
Tuello est une boîte à outils gratuite pour les développeurs front et les équipes de recette : mockez vos API, enregistrez et rejouez vos scénarios de test avec comparaison visuelle, partagez des rapports HTML, et inspectez ce que vos pages envoient — directement dans Chrome, sans installation ni modification du backend.

▶ Essayez-le sur le Tuello Playground, une boutique de démo faite pour tester : https://kalman33.github.io/Tuello/

🔄 MOCKS HTTP
• Interceptez les requêtes XHR et fetch en temps réel
• Enregistrez les vraies réponses, modifiez le JSON, rejouez instantanément
• Plusieurs mocks pour une même URL, choisis selon le body de la requête
• Profils pour basculer entre plusieurs configurations de mocks
• Exportez vos mocks en librairie JavaScript pour livrer des versions démo ou hors ligne

🎬 ENREGISTREMENT ET REJEU DE SCÉNARIOS
• Enregistrez clics, saisies, navigation et scroll — iframes comprises
• Ciblez les éléments par libellé ou par image, pas seulement par sélecteur CSS
• Toutes les actions d'enregistrement sous votre curseur, dans un menu circulaire (Alt+Maj+M)
• Ajoutez commentaires et captures annotées (cadre, pinceau) pour documenter vos scénarios
• Ajoutez des vérifications et exportez votre scénario en test Playwright
• Choisissez la vitesse de rejeu
• Rejouez avec comparaison visuelle pour détecter les régressions d'interface
• Mocks HTTP synchronisés pendant le rejeu pour des résultats reproductibles

📝 MÉMOIRE DE FORMULAIRE
• Mémorisez un formulaire rempli (Alt+Maj+E), remplissez-le à nouveau d'un coup (Alt+Maj+F)
• Une mémoire par page ; le formulaire n'est jamais validé à votre place
• Reste sur votre poste : jamais exportée, mots de passe jamais mémorisés

📊 RAPPORTS DE TEST À PARTAGER
• Un rapport HTML autonome par session
• Actions enregistrées, requêtes HTTP (headers, corps), logs console
• Comparaison visuelle côte à côte : référence, capture réelle, différence

🧩 MOSAÏQUE : TOUS VOS ENVIRONNEMENTS D'UN COUP D'ŒIL
• Vos sites en tuiles visuelles, par catégorie et section
• Import de vos favoris en un clic, épinglage de vos sites préférés
• Associez un scénario à un site : il se joue automatiquement à l'ouverture

📡 SUIVI DES TAGS ET RESSOURCES
• Surveillez les requêtes HTTP et leur contenu (tags analytics, appels de tracking…)
• Suivez balises, attributs (aria-*, data-*) ou textes au fil de la navigation
• Expressions régulières supportées

🔍 RECHERCHE D'ÉLÉMENTS
• Par balise, attribut, texte ou sélecteur CSS, avec surlignage et nombre de résultats
• Affichez n'importe quel attribut à côté des éléments trouvés

📋 OUTILS JSON
• Collez un JSON cassé : chaque erreur est localisée et expliquée, avec réparation en un clic
• Éditeur plein écran ; un objet JavaScript copié depuis du code est converti en JSON
• Visualiseur JSON interactif des réponses d'API

✨ ET AUSSI
• Visites guidées pour chaque fonctionnalité • Mode sombre • Anglais et français
• Import/export complet de votre configuration
• Vos mocks et enregistrements restent stockés localement dans votre navigateur

Open source : https://github.com/kalman33/Tuello
```

## 5. Autres champs de la console

- **Catégorie** : Developer Tools
- **Site web officiel** : https://github.com/kalman33/Tuello
- **URL d'assistance** : https://github.com/kalman33/Tuello/issues

## 6. Vidéo YouTube — storyboard

À tourner sur le Playground (voir `demo/SCENARIOS.md`), puis coller l'URL YouTube dans « Promo video ».
La console refuse les liens courts `youtu.be/…` : utiliser `https://www.youtube.com/watch?v=…`.

Vidéos en ligne (chaîne YouTube « M Tuello », non répertoriées) :

- EN : https://www.youtube.com/watch?v=WlpXgTJmEMY
- FR : https://www.youtube.com/watch?v=Mcek-ckxdfE

La vidéo est tournée automatiquement par un script Playwright, qui sert `demo/` en local et filme l'extension buildée :

```bash
npm run build
npm install --no-save playwright && npx playwright install chromium   # une fois (retiré par npm ci)
node store-assets/demo-video.mjs en    # ou fr → store-assets/out/video/demo-<lang>.{webm,mp4}
```

Environ 3 min : mocks, formateur JSON (erreurs localisées, plein écran, réparation, conversion d'un objet JavaScript),
track analytics, recherche d'éléments, mémorisation et remplissage d'un formulaire, enregistrement (menu circulaire,
capture annotée, vérification Playwright), vitesse de rejeu, rejeu avec régression visuelle, rapport HTML, mosaïque,
écran de fin. Le MP4 (H.264, début coupé) nécessite `ffmpeg` ; le dossier `out/video` est ignoré par git. Le script affiche la
durée de chaque scène : si l'une s'éternise (API dummyjson lente), relancer. `OUT_DIR=<dossier>` tourne ailleurs, pour
relire la vidéo avant de remplacer la précédente ; `SKIP=mocks,json,track,search,form,replay` saute des scènes.

| Temps   | Image                                                                                                                          | Texte à l'écran                                 |
| ------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| 0–5 s   | Logo Tuello sur le fond bleu                                                                                                   | « Mock APIs. Replay tests. Catch regressions. » |
| 5–25 s  | Enregistrement des requêtes, édition d'un prix dans le JSON, rechargement → prix modifié ; puis réponse 500 → message d'erreur | « Mock any API in two clicks »                  |
| 25–50 s | Enregistrement d'un parcours (filtre, ajout au panier, checkout), puis rejeu automatique                                       | « Record & replay your scenarios »              |
| 50–65 s | Case « release v2 » cochée, rejeu → écran de comparaison avec les différences                                                  | « Catch visual regressions »                    |
| 65–75 s | Clic « Add to cart » → tag analytics détecté                                                                                   | « Check your analytics tags »                   |
| 75–85 s | Logo + « Free on the Chrome Web Store »                                                                                        | —                                               |

Pas de voix nécessaire : musique libre de droits + textes à l'écran suffisent (vidéo souvent regardée sans le son).
