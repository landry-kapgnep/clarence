
# Clarence

Extension Chrome qui retire les données personnelles d'un texte ou fichier
avant de l'envoyer à Gemini/ChatGPT/Claude. Le traitement se fait entièrement du côté du navigateur



https://github.com/user-attachments/assets/0296c3d0-6c54-43a5-baac-0551b3188704



## Principe

Sur du texte collé dans la popup, ou sur un fichier CSV, XLSX, DOCX, PDF, JPG
ou PNG.

Deux layers de détection. Regex avec validation
mathématique : Luhn pour les cartes bancaires/SIRET, mod-97 pour les
IBAN, clé de contrôle pour les numéros de sécurité sociale. Elle est
déterministe, donc on ne la remplacera pas par un modèle. L'autre layer est un
modèle de reconnaissance d'entités qui tourne en WebAssembly dans un worker,
pour ce que le regex ne peut pas voir : noms, entreprises, lieux, postes,
établissements.

La détection « Jean Dupont » devient `[PERSONNE_1]` partout où il apparaît, ce qui permet au modèle de suivre
la même personne d'un bout à l'autre du document. La table de correspondance
reste en mémoire de la popup et sert à réinjecter les vraies valeurs dans la
réponse.

La détection n'est pas parfaite, il est donc possible d'enlever un faux positif à la main.

## Charger dans Chrome

```bash
npm install
npm run build
```

Puis dans `chrome://extensions`, activer le mode développeur, choisir
« Charger l'extension non empaquetée » et sélectionner le dossier `extension/`.
Les textes de `tests/fixtures/` servent de banc d'essai : ils contiennent des
noms difficiles et des pièges volontaires.

## Développement

```bash
npm test           # 518 tests
npm run build      # bundle src/ vers extension/, copie les runtimes WASM
```

## Arborescence

| | |
|---|---|
| `src/engine/` | détection, fusion, masquage, pseudonymes. Pur et testé. |
| `src/files/` | adaptateurs CSV, XLSX, DOCX, PDF, image |
| `src/worker/` | les modèles, en WebAssembly, hors du thread principal |
| `src/popup/` | l'interface, bundlée vers `extension/` par le build |
| `extension/` | ce qu'on charge dans Chrome |
| `tests/` | unitaires, fixtures, bancs de mesure |

Les décisions d'implémentation et les pièges trouvés sont dans
[docs/notes-techniques.md](docs/notes-techniques.md). Les défauts de détection
connus dans
[docs/roadmap-detection.md](docs/roadmap-detection.md).

## Licence

AGPL-3.0-or-later, texte complet dans [LICENSE](LICENSE).

Concrètement : le code est libre de lire, d'utiliser, de modifier et de
redistribuer. En échange, si vous le redistribuez ou si vous l'exploitez
**en service réseau**, vos modifications doivent être publiées sous la même
licence. C'est l'article 13 de l'AGPL, celui qui la distingue de la GPL.

Une **licence commerciale** est disponible pour qui veut l'intégrer dans un
produit fermé ou l'exploiter en service sans publier ses modifications :
ouvrez une issue.

Toutes les dépendances embarquées sont en MIT ou Apache-2.0, compatibles avec
l'AGPL. Les poids du modèle ne sont pas redistribués ici : l'extension les
télécharge depuis Hugging Face au premier lancement. `onnx-community/gliner_small-v2`
ne déclare pas de licence, mais il est converti depuis
`urchade/gliner_small-v2`, qui est en Apache-2.0.
