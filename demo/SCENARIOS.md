# Tuello Playground — scénarios de démo

Site de démo statique (fausse boutique « Lumen Store ») pour tourner des GIF et vidéos de Tuello
sans utiliser de vrai site. Toutes les données viennent de l'API publique [dummyjson.com](https://dummyjson.com).

## Lancer en local

```bash
npx serve demo        # ou : python3 -m http.server -d demo 8080
```

## Publier sur GitHub Pages

1. Sur GitHub : **Settings → Pages → Source : GitHub Actions**.
2. Pousser sur `main` une modification dans `demo/` (ou lancer le workflow « Deploy Tuello Playground » à la main).
3. Le site est servi sur `https://kalman33.github.io/Tuello/`.

## Ce que chaque zone permet de montrer

| Zone du site                   | Requête / élément                                  | Fonction Tuello                                                                                      |
| ------------------------------ | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Products                       | `GET /products?limit=8…` (fetch)                   | Mock HTTP : changer un prix, un titre, renvoyer `[]` (état vide) ou une 500 (message + bouton Retry) |
| Meet the team                  | `GET /users?limit=4…` (XHR)                        | Interception XHR                                                                                     |
| Checkout                       | `POST /carts/add` avec body JSON                   | Plusieurs mocks par URL selon le body (panier différent → réponse différente)                        |
| Tous les clics                 | `GET /http/200/analytics?event=…`                  | Track des requêtes HTTP (tag analytics, regex sur `event=add_to_cart`)                               |
| Cartes produits                | `aria-labelledby`, `data-track`, `data-product-id` | Track des attributs, recherche CSS/XPath                                                             |
| Newsletter                     | `<iframe>`                                         | Enregistrement et rejeu dans une iframe                                                              |
| « View raw JSON ↗ »            | `dummyjson.com/products/1`                         | JSON Viewer                                                                                          |
| Footer « Simulate release v2 » | couleur, arrondis et textes modifiés               | Comparaison visuelle au rejeu                                                                        |

## Scénarios à filmer (30–60 s chacun)

### 1. Mocker une API en 2 clics

1. Enregistrer les requêtes HTTP, recharger la page.
2. Éditer la réponse `/products` : passer un prix à `0.99` et renommer un produit.
3. Activer le mock, recharger : la page affiche les données modifiées.
4. Bonus : remplacer la réponse par une 500 → message d'erreur et bouton « Retry ».

### 2. Enregistrer et rejouer un parcours

1. Lancer l'enregistrement (Spy).
2. Filtrer « phone », ajouter 2 produits, remplir le checkout, valider, fermer la modale.
3. S'inscrire à la newsletter (iframe).
4. Arrêter puis rejouer : le parcours se refait tout seul.

### 3. Détecter une régression visuelle

1. Rejouer le scénario 2 une fois pour avoir la référence.
2. Cocher « Simulate release v2 » dans le footer.
3. Rejouer : la comparaison montre les différences (couleur, bouton, texte de la promo).

### 4. Suivre un tag analytics

1. Dans Track, ajouter une règle HTTP `analytics.*event=add_to_cart`.
2. Cliquer sur « Add to cart » : la requête est détectée et surlignée.

### 5. Mocks selon le body

1. Passer commande avec un produit, puis avec deux.
2. Créer un mock différent pour chaque body de `POST /carts/add` (par ex. total modifié).
3. Rejouer : chaque panier reçoit sa propre réponse.

## Conseils de tournage

- Profil Chrome vierge, fenêtre 1280×800 (format du Chrome Web Store).
- macOS : `Cmd+Shift+5` ou [Kap](https://getkap.co) pour exporter directement en GIF.
- Le site suit le thème clair/sombre du système : filmer les deux variantes.
