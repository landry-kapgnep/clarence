# Dossier de publication - Chrome Web Store

Tout ce que le tableau de bord développeur demande, prérempli. Les champs
marqués **[À FAIRE]** exigent une action que seul un humain peut faire.

## État de préparation

| | |
|---|---|
| Icônes 16/32/48/128 | présentes dans `extension/icons/` |
| Politique de confidentialité | écrite, `docs/politique-confidentialite.md` - reste à héberger |
| Licence | AGPL-3.0-or-later, `LICENSE` |
| Nom et description (fr + en) | `extension/_locales/` |
| Poids du paquet | 64 Mo, dont 54 Mo de runtimes WASM dans `vendor/` |
| Captures d'écran | **[À FAIRE]** - voir plus bas |
| Compte développeur | **[À FAIRE]** - 5 $ une fois |

## Onglet Confidentialité

### Objectif unique

> Clarence détecte et masque les données personnelles d'un texte ou d'un
> fichier, puis permet de les réinjecter dans la réponse. Tout le traitement a
> lieu dans le navigateur de l'utilisateur.

### Justification des autorisations

**`storage`**

> Conserve localement les préférences de l'utilisateur, son profil d'identité,
> ses profils d'anonymisation et la table de correspondance entre les
> placeholders et les valeurs réelles, nécessaire à la réinjection.
> `chrome.storage.local` et `chrome.storage.session` uniquement, jamais
> `chrome.storage.sync` : rien ne transite par les serveurs de Google.

**`clipboardWrite`**

> Le bouton « Copier » écrit le texte anonymisé dans le presse-papiers.

**À tester avant soumission : cette autorisation est probablement retirable.**
Toutes les copies passent par `navigator.clipboard.writeText()` depuis la
popup, après un clic, ce qui ne requiert pas l'autorisation. Retirer une
permission allège la revue. Test : retirer la ligne du manifest, recharger
l'extension, puis vérifier les quatre boutons de copie (texte masqué, réponse
désanonymisée, sortie fichier, et le raccourci clavier).

**`host_permissions` : les 5 domaines Hugging Face**

> Téléchargent une fois les poids du modèle de détection (fichier `.onnx`,
> 183 Mo), ensuite mis en cache localement. Ce sont des requêtes GET sur des
> fichiers statiques, sans aucun contenu envoyé. Les cinq domaines sont les
> redirections successives du CDN de Hugging Face ; en omettre un casse le
> téléchargement.

**`content_scripts` sur chatgpt.com, chat.openai.com, claude.ai, gemini.google.com**

> Affichent le panneau de résultat dans la page et déposent le fichier
> anonymisé dans le champ d'envoi du site, pour éviter à l'utilisateur de
> repasser par son explorateur de fichiers. Le script ne lit jamais le contenu
> de la page : il n'écrit que dans le DOM.

**`web_accessible_resources`**

> Le panneau injecté est une iframe servie par l'extension ; ses ressources
> doivent être accessibles depuis ces quatre sites.

### Code distant

Répondre **non**.

> Tout le code exécutable, JavaScript et WebAssembly, est packagé dans
> l'extension. `build.mjs` échoue si un binaire WASM manque, précisément pour
> qu'aucun ne soit cherché à distance. Seuls les poids du modèle, qui sont des
> **données** et non du code, sont téléchargés.

### Divulgation de l'usage des données

Ne cocher **aucune** catégorie. Aucune donnée n'est collectée, ni transmise, ni
stockée hors de la machine. Les trois certifications finales sont vraies : pas
de vente à des tiers, pas d'usage étranger à l'objectif unique, pas
d'évaluation de solvabilité.

### URL de la politique de confidentialité

Pour soumettre tout de suite, l'URL GitHub du fichier suffit :

```
https://github.com/landry-kapgnep/clarence/blob/master/docs/politique-confidentialite.md
```

Si un site apparaît un jour, repointer vers lui et mettre `homepage_url` à jour
dans le manifest.

## Vérification par un tiers

C'est ce qui rend la promesse vérifiable, et ça tient en trois contrôles. Les
mettre dans la description : un reviewer sceptique doit pouvoir trancher seul.

1. **La garantie structurelle est dans le manifest.** Chrome bloque toute
   requête vers un hôte non déclaré. Les `host_permissions` ne listent que les
   cinq domaines de Hugging Face : l'extension *ne peut pas* joindre autre
   chose, quoi qu'en dise son code.
2. **Notre code ne contient qu'un seul appel réseau**, et c'est le modèle :
   un `grep` de `fetch(` sur `src/` renvoie `src/worker/ner-worker.js:61`. Les
   bibliothèques embarquées (pdfjs, ONNX Runtime, Transformers.js) ont leurs
   propres chemins réseau, qui pointent vers `vendor/`, en local.
3. **Le test empirique.** Onglet Réseau des DevTools, modèle déjà en cache :
   anonymiser un texte ne produit aucune requête.

## Onglet Fiche

**Catégorie** : Productivité. **Langues** : français, anglais.
**Prix** : gratuit, sans achat intégré.

### Description (français)

> Clarence masque les données personnelles avant que vous ne les colliez dans
> ChatGPT, Claude ou Gemini.
>
> Tout se passe sur votre machine. Aucune donnée n'est envoyée nulle part : le
> code est ouvert et l'onglet Réseau de votre navigateur permet de le vérifier
> vous-même.
>
> Premier lancement : 183 Mo de modèle à télécharger, une seule fois, avec une
> barre de progression. C'est le prix d'une détection qui tourne en local
> plutôt que sur le serveur de quelqu'un d'autre.
>
> Ce qu'il détecte :
>
> - Les données structurées, vérifiées mathématiquement et non devinées : IBAN
>   (clé mod-97), carte bancaire et SIRET (Luhn), numéro de sécurité sociale
>   (clé de contrôle), e-mails, téléphones de tous pays.
> - Les noms, entreprises, lieux, postes et établissements, par un modèle de
>   reconnaissance d'entités qui tourne en WebAssembly.
>
> Ce qu'il en fait :
>
> - Des placeholders cohérents : « Jean Dupont » devient PERSONNE_1 partout,
>   donc l'IA garde le fil de qui est qui.
> - Une réinjection : collez la réponse de l'IA, récupérez les vraies valeurs.
> - Des pseudonymes réalistes en option, si vous préférez un texte naturel.
> - Les fichiers aussi : CSV, XLSX, DOCX, PDF, images, métadonnées comprises.
>
> La détection n'est pas infaillible et l'extension ne le cache pas : tout ce
> qui est détecté est surligné pour relecture, et vous pouvez masquer ou
> conserver n'importe quoi d'un clic.
>
> Limite connue : en mode PDF « Préserver », les tableaux sont mal
> reconstruits.
>
> Code source et mesures de fiabilité :
> https://github.com/landry-kapgnep/clarence

### Captures d'écran **[À FAIRE]**

1 à 5, en **1280x800** (ou 640x400). Le plus convaincant, dans cet ordre :

1. Un texte collé, surlignages visibles, table des correspondances à droite.
2. Le mode Fichier, avec un CSV traité et le bouton de téléchargement.
3. La réinjection : réponse de l'IA d'un côté, vraies valeurs rétablies.
4. L'onglet Réseau des DevTools, vide, pendant une anonymisation.

La quatrième est la plus utile : c'est la preuve, pas une promesse.

Utiliser les fixtures de `tests/fixtures/`, jamais de vraies données.

## Le paquet

Zipper le **contenu** de `extension/`, pas le dossier : `manifest.json` doit
être à la racine de l'archive.

```
cd extension && zip -r ../clarence-0.1.0.zip . && cd ..
```

## Avant de soumettre

1. `npm test` puis `npm run build`.
2. Rejouer `docs/verification-chrome.md` en entier. C'est la seule étape qui
   attrape les régressions de `src/popup/main.js`, qui n'a aucun test.
3. Tester le premier lancement **cache vidé**, pour voir ce que verra un
   nouvel utilisateur : 183 Mo et la barre de progression.
4. Décider pour `clipboardWrite` (voir plus haut).

## À quoi s'attendre

La revue sera probablement manuelle, à cause des cinq domaines externes et du
téléchargement de 183 Mo. Les justifications ci-dessus sont écrites pour cette
question précise. Compter un aller-retour.
