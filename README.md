# Studio Photo

Éditeur d’images gratuit, dans le navigateur. Une réalisation des **Éditions Bastien**.

Les photos ne quittent pas l’appareil : aucun compte, aucune publicité, aucun suivi, aucune clé d’API. Les filtres, les calques et l’historique tournent localement. Le détourage automatique télécharge une fois un modèle ouvert (MODNet, licence Apache 2.0) puis le garde dans le cache du navigateur.

- Application : https://bastien1051.github.io/Studio-photo/
- Page d’installation : https://bastien1051.github.io/Studio-photo/partage.html
- Android : https://github.com/bastien1051/Studio-photo/releases/latest/download/Studio-Photo.apk

L’application Android ouvre le site en ligne et conserve une copie de secours hors connexion. Une mise à jour du site est donc visible sans réinstaller l’APK.

## Utiliser

Ouvrez une image (glisser-déposer, fichier ou collage), ou créez un document vide. Enregistrez le projet au format `.studio` pour retrouver les calques. Exportez en PNG, JPEG, WebP ou PSD. Sur téléphone, la barre d’outils passe en bas et les panneaux s’ouvrent à la demande.

Raccourcis proches de Photoshop : V, M, L, W, C, B, E, S, J, G, T, U, P, H, Z, O, R, Ctrl+Z, Ctrl+Y, Ctrl+S, Ctrl+A, Ctrl+D, Ctrl+T.

## Développement

```bash
npm install
npm run dev
npm test
npm run build
```

Le site est publié par GitHub Actions sur la branche `main` (source : GitHub Actions, chemin de base `/Studio-photo/`). L’APK de débogage est déposé sur la release `v1.0.0`.

## Limites connues

- Le détourage (MODNet) est surtout fiable sur les personnes et les animaux. Sur un sujet difficile, un détourage par la couleur des bords est proposé si les coins de l’image sont unis ; sinon un message explique l’échec.
- L’agrandissement essaie un modèle de super-résolution local. S’il ne tient pas en mémoire, un agrandissement progressif de haute qualité est utilisé à la place.
- Le remplissage d’après le contenu est un algorithme de diffusion (type Telea), pas un grand modèle d’inpainting : il convient aux petites zones.
- L’import PSD relit les calques et le texte quand le fichier le permet. Les styles Photoshop complexes sont pixellisés. L’export PSD écrit les calques rendus.
- L’historique est illimité dans le principe, mais chaque modification de pixels conserve une copie : une très grande photo et de nombreux retours en arrière peuvent remplir la mémoire du navigateur.
- La fluidité et la déformation s’appliquent au calque de pixels actif. Le recadrage en perspective remplace ce calque par l’image redressée.
