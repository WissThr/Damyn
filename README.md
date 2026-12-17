# Damyn

Jeu de cartes multijoueur en ligne, temps réel, dans le navigateur.
**TypeScript strict** · **PartyServer** (Cloudflare Durable Objects) · **Vite** (client hébergé sur Vercel).

---

## 1. Arborescence

```
damyn/
├── index.html                  # point d'entrée Vite
├── vite.config.ts              # proxy /parties -> wrangler dev (WebSocket)
├── wrangler.jsonc              # Worker + Durable Object "Damyn" (PartyServer)
├── vercel.json                 # hébergement statique du client
├── tsconfig.{base,client,server,test}.json
├── src/
│   ├── shared/                 # code commun client/serveur, SANS secret
│   │   ├── cards.ts            # types Card/Suit/Rank, valeurs, effets
│   │   └── protocol.ts         # messages réseau + vue filtrée (GameView)
│   ├── server/
│   │   ├── index.ts            # Worker + DamynServer (PartyServer) + ConnectionObserver
│   │   └── domain/             # logique métier pure (testable sans Cloudflare)
│   │       ├── Game.ts                 # Contexte (State), source de vérité unique
│   │       ├── Player.ts
│   │       ├── factories.ts            # Factory : DeckFactory, PlayerFactory, RoundFactory
│   │       ├── ViewProjector.ts        # projection état complet -> vue autorisée d'UN joueur
│   │       ├── states/                 # State : Lobby, MemorizePhase, PlayerTurn, FinalTurn, GameOver
│   │       ├── commands/               # Command : une classe par action + parseur strict
│   │       ├── effects/CardEffects.ts  # Strategy : As, 2, 8, Dame
│   │       ├── strategies/TimeoutStrategy.ts  # Strategy : action aléatoire sur timeout
│   │       └── observer/GameSubject.ts # Observer : notifications par connexion
│   └── client/
│       ├── main.ts             # contrôleur UI (accueil, salon, plateau, scores)
│       ├── net.ts              # PartySocket (reconnexion auto)
│       ├── audio.ts            # bruitages + musique d'ambiance générative (Web Audio, aucun fichier)
│       ├── fx.ts               # animations : cartes volantes, retournements, halos, bannières
│       ├── antiInspect.ts      # dissuasion F12 / clic droit (cosmétique)
│       ├── ui/html.ts, ui/rules.ts
│       ├── ui/side.ts          # panneau persistant : journal + chat
│       └── styles.css          # table en feutre, grille 4 x n en perspective
└── tests/game.test.ts          # Vitest : règles, confidentialité, concurrence
```

## 2. Architecture et patterns GoF

```
 Navigateur (Vite)                     Cloudflare Durable Object (1 room = 1 instance)
┌──────────────┐  ClientMessage   ┌──────────────────────────────────────────────────┐
│ main.ts      │ ───────────────▶ │ DamynServer.onMessage                            │
│ (vue filtrée │                  │   parseCommand(raw) ──▶ Command   (validation)   │
│  uniquement) │                  │   game.execute(playerId, command)                │
│              │                  │        └─▶ game.state.<action>()   (State)       │
│              │                  │              └─▶ placeOnDiscard ─▶ EffectStrategy│
│              │   ServerMessage  │   game.flush() ─▶ GameSubject.notify  (Observer) │
│              │ ◀─────────────── │      └─▶ ConnectionObserver ─▶ ViewProjector     │
└──────────────┘  (vue par joueur)│   tick() sur échéance ─▶ TimeoutStrategy         │
                                  └──────────────────────────────────────────────────┘
```

| Pattern | Où | Rôle |
|---|---|---|
| **State** | `states/*` + `Game.state` | `LobbyState` → `MemorizePhaseState` → `PlayerTurnState` → `FinalTurnState` → `GameOverState` (→ `LobbyState` si « Rejouer »). La classe de base refuse toute action par défaut : chaque phase n'autorise que ses actions (liste blanche). `InPlayState` regroupe ce qui est commun aux tours normaux et au dernier tour. |
| **Command** | `commands/Command.ts` | `DrawCommand` (pioche/défausse), `SwapCommand`, `DiscardHeldCommand`, `PairAttemptCommand`, `ResolveEffectCommand`, `SkipEffectCommand`, `CloseGameCommand`, `MemorizeCommand`, `StartGameCommand`, `UpdateSettingsCommand`, `RestartCommand`. Le parseur réseau **et** la stratégie de timeout produisent les mêmes objets Command : l'action automatique passe par les mêmes validations qu'une action humaine. |
| **Strategy** | `effects/CardEffects.ts`, `strategies/TimeoutStrategy.ts` | `ForceDrawEffect` (As = 1, 2 = 2), `SwapBetweenPlayersEffect` (8), `PeekEffect` (Dame), dans un `EffectRegistry`. `RandomTimeoutStrategy` choisit une action valide quand `actionTps` expire (elle n'annonce jamais la fermeture). |
| **Observer** | `observer/GameSubject.ts`, `ConnectionObserver` | Chaque connexion est un observateur qui reçoit **sa propre** projection. Rien n'est diffusé à tous (`broadcast`), sauf le journal d'événements, qui est public. |
| **Factory** | `factories.ts` | Paquet de 52 cartes mélangé (Fisher-Yates + `crypto.getRandomValues` sans biais), création des joueurs, distribution de la manche. |

### Messages PartyServer

Connexion : `wss://<hôte>/parties/damyn/<CODE>?name=<pseudo>&create=0|1&_pk=<jeton de session>`.

**Client → serveur** (`ClientMessage`)

| `t` | Charge | Quand |
|---|---|---|
| `settings` | `{visibleTps, actionTps}` | salon, hôte seulement |
| `start` | – | salon, hôte, ≥ 2 joueurs |
| `memorize` | `slots: [i, j]` | phase de mémorisation |
| `draw` | `source: "pile" \| "discard"` | son tour, étape `choose` |
| `swap` | `slot` | son tour, étape `holding` |
| `discard` | – | son tour, carte tenue venant de la pioche |
| `close` | – | son tour, étape `choose`, pas encore de fermeture annoncée |
| `pair` | `slot, discardVersion` | hors de son tour, jeu non fermé |
| `effect` | `target: player \| slot \| swap` | propriétaire de l'effet en attente |
| `skipEffect` / `restart` | – | effet en attente / fin de partie (hôte) |

| `chat` | `text` (≤ 200 car.) | toutes les phases (anti-spam : 1 message / 400 ms) |

**Serveur → client** (`ServerMessage`) : `state` (une `GameView` filtrée par joueur), `event` (journal public), `fx` (animation/son filtré par joueur), `chat` (message ou historique à l'arrivée), `rejected` (action refusée, avec la raison), `fatal` (code introuvable ou déjà pris, partie pleine ou déjà lancée).

### Animations, sons et « suivi de carte »

Chaque action produit côté serveur un **fx** qui décrit des mouvements `de → vers` entre zones précises : `pile`, `discard`, `held` (carte tenue) ou `slot` (joueur + n° d'emplacement). Le `ConnectionObserver` filtre chaque fx avant l'envoi (`ViewProjector.projectFx`). La **face** d'une carte n'est jointe que si le destinataire a le droit de la voir ; sinon, il voit voler un dos de carte, mais **vers le bon emplacement**.

Le client mémorise la position de départ avant de rendre le nouvel état. Il fait ensuite voler une carte jusqu'à la destination, qui reste masquée jusqu'à l'atterrissage, et marque l'emplacement d'arrivée d'un halo. On peut ainsi suivre une carte : un Roi rouge pris dans la défausse et rangé en n°3 chez Bob se voit voler jusqu'à cet emplacement, et un 8 joué plus tard permet de l'échanger.

| Action | Animation | Son |
|---|---|---|
| Distribution | cartes une à une, joueur par joueur, puis 1re carte sur la défausse | battement de cartes |
| Mémorisation | halo 👁 sur les 2 cartes regardées (visible de tous, sans leur valeur) | retournement |
| Pioche / prise de la défausse | pioche ou défausse → carte tenue (retournée pour le joueur actif uniquement) | glissement |
| Échange | carte tenue → emplacement n° x, ancienne carte → défausse (retournée face visible) | carte posée |
| Défausse directe | carte tenue → défausse | carte posée |
| Paire réussie | emplacement → défausse, halo vert ✓ | arpège montant |
| Paire ratée | halo rouge ✗, carte **face visible 2 s pour tous**, puis une carte de pénalité vole de la pioche vers le joueur | « buzz » descendant + glissement |
| As / 2 | 1 ou 2 cartes volent de la pioche vers le joueur ciblé | scintillement + glissement |
| 8 | les 2 cartes se croisent entre les 2 emplacements, halos ⇄ | double glissement |
| Dame | halo 👁 sur la carte regardée (tout le monde voit laquelle, seul le poseur voit sa valeur) | « regard » |
| Fermeture | bannière + halos 🔒 sur le jeu fermé | verrou |
| Changement de tour | bannière « À vous de jouer ! » pour le joueur concerné | carillon (différent si c'est vous) |
| Mélange de la défausse | halo sur la pioche, bannière | battement de cartes |
| Fin de partie | toutes les cartes se retournent, bannière du gagnant | fanfare |
| Chat, action refusée, 5 dernières secondes | – | « pop », « buzz », tic-tac |

Les sons et la musique (un lounge jazz génératif : pad, basse, balais, mélodie pentatonique avec écho) sont **synthétisés** avec la Web Audio API, sans aucun fichier audio. Ils démarrent au premier clic, à cause de la politique d'autoplay des navigateurs. Les boutons 🎵 / 🔊 en bas à gauche les coupent, et ce choix est mémorisé. Si la file d'animations prend du retard, elle accélère pour rattraper le jeu ; `prefers-reduced-motion` est respecté.

### Mobile

L'interface s'adapte aux téléphones et tablettes, sur Safari iOS 14+, Chrome et Samsung Internet sur Android, et Firefox mobile :

- **Portrait** : barre du haut collante (code, minuteur, réseau). Les adversaires sont dans un bandeau qui défile horizontalement, les cartes sont dimensionnées selon la largeur de l'écran et les boutons d'action font au moins 44 px.
- **Paysage** : plateau à gauche, mon jeu à droite, le tout sur un seul écran.
- **Journal et chat** : ils sont rangés dans un tiroir (bouton 💬, avec un badge pour les messages non lus) qui se ferme d'un toucher à côté.
- **Tactile** : pas d'effet de survol bloqué, pas de délai ni de zoom au double-tap, pas de zoom iOS en touchant un champ de saisie, prise en compte des encoches (`safe-area`) et hauteur `100dvh` (barre d'adresse mobile).
- **Invitation** : sur mobile, le bouton d'invitation ouvre la feuille de partage du téléphone (WhatsApp, SMS…).
- **Son** : iOS ne débloque l'audio que sur un geste de l'utilisateur, d'où l'écoute de `touchend` et de `click`. Le build cible ces navigateurs (`vite.config.ts`).

### Cartes personnalisées

Le bouton **🎨 Mes cartes** (accueil, salon et en partie) permet à chaque joueur de choisir une image par valeur : As, 2 à 10, Valet, Dame, Roi noir, Roi rouge. Il y a aussi deux emplacements en plus : un dos et une face par défaut. Les valeurs restent écrites dans les coins, sur une pastille lisible.

- **Import groupé** : les fichiers sont rangés d'après leur nom (`dos`, `face`, `as`, `2`…`10`, `valet`, `dame`, `roi-noir`, `roi-rouge`, ou `roi` pour les deux rois).
- **Traitement** : les images sont recadrées au format carte 5:7 et réduites à 400×560.
- **Stockage** : elles sont conservées dans l'IndexedDB du navigateur (`src/client/cardTheme.ts`).
- **Confidentialité** : tout reste local. Rien n'est envoyé au serveur ni aux autres joueurs. La classe `k-…` n'est posée que sur les cartes déjà visibles et le dos est le même pour toutes, donc aucune information cachée n'apparaît dans le DOM.

### Chat

Il est disponible dès le salon et pendant toute la partie, dans le panneau de droite (journal + chat). Côté serveur, le texte est nettoyé (caractères de contrôle, 200 caractères maximum) et un délai minimal sépare deux messages. Les 40 derniers messages sont rejoués à l'arrivée d'un joueur. Côté client, l'affichage passe exclusivement par `textContent`, ce qui rend toute injection HTML impossible.

## 3. Sécurité et confidentialité

- **Une seule source de vérité** : mains, pioche et défausse n'existent que dans le Durable Object.
- **Filtrage à la source** (`ViewProjector`) : une carte face cachée est sérialisée en `{ empty: false }`, sans rang, sans couleur et sans identifiant. Une carte n'est envoyée que si le destinataire a le droit de la voir :
  - pendant sa fenêtre `visibleTps` de mémorisation (2 cartes) ;
  - pour la Dame, au seul joueur qui l'a posée ;
  - pour la carte piochée, au seul joueur actif ;
  - à tout le monde en fin de partie.
  Les révélations sont liées à l'id de la carte : si un 8 déplace la carte, la révélation tombe.
- **Le DOM ne contient que ce que le joueur peut voir** : un dos de carte est un `<div class="card back">` vide, et seul le pseudo est stocké dans `localStorage`. Le jeton de session (`sessionStorage`) ne contient aucune carte et n'est jamais transmis aux autres joueurs.
- **Validation serveur** de chaque action : parseur strict (types, bornes, format des ids, 2 Ko max), joueur actif, phase, étape du tour, existence de la carte, jeu fermé, effet en cours. Il y a aussi un rate limit par connexion, une liste d'origines autorisées (`ALLOWED_ORIGINS`) et l'échappement HTML de tous les pseudos.
- **Débarrassages simultanés** : un Durable Object traite les messages un par un. Chaque `pair` porte la `discardVersion` vue par le client. Le premier message valide l'emporte et incrémente la version. Les tentatives suivantes qui visaient l'ancienne carte sont **rejetées sans pénalité** (« Trop tard »). Une nouvelle tentative est ensuite évaluée contre la nouvelle carte du dessus.
- **Anti-inspection** (`antiInspect.ts`) : en production, F12, Ctrl+Shift+I/J/C, Ctrl+U et le clic droit sont bloqués. Ce n'est qu'un **complément** : même avec les outils de développement ouverts, le payload ne contient rien de caché.

## 4. Règles implémentées et choix d'arbitrage

Toutes les règles du cahier des charges sont implémentées. Points précisés :

- **Paire** : même **rang** que la carte du dessus de la défausse (Roi rouge et Roi noir font donc une paire).
- **Défausse de départ** : une carte est retournée au début de la manche, sans effet, pour qu'un débarrassage soit possible dès le premier tour.
- **Carte prise dans la défausse** : elle doit être **échangée**. La redéfausser directement ne changerait rien et redéclencherait gratuitement un effet (As, 2…).
- **Effet en attente** : il bloque le reste du jeu jusqu'à sa résolution, ou au plus tard `actionTps` secondes, après quoi une cible aléatoire est choisie. Un effet déclenché par un débarrassage hors tour reprend ensuite le tour en cours avec un minuteur neuf.
- **Jeu fermé** : il ne peut être visé ni par l'As, ni par le 2, ni par le 8. La Dame peut le regarder, puisque regarder ne modifie rien.
- **Pénalité du fermeur** : si le joueur qui a annoncé la fermeture finit avec **plus de 5 points** (`CLOSER_MAX_SCORE` ; exactement 5 reste autorisé), il perd d'office et finit **dernier**. La victoire revient alors au plus petit score parmi les autres joueurs. Le classement complet est calculé par le serveur (`GameView.ranking`, `closerPenalized`). Une confirmation rappelle cette règle avant de fermer.
- **Paire ratée** : la carte tentée redevient face cachée après **2 s** (`PAIR_FAIL_REVEAL_MS`). Pendant ces 2 s, elle est visible de tous les joueurs (elle « devient face visible » d'après la règle, et le journal l'annonce de toute façon), ce qui laisse au joueur le temps de la mémoriser.
- **Trous dans la grille** : un débarrassage laisse un emplacement vide. Une carte de pénalité vient combler le premier trou, sinon elle s'ajoute en fin de grille (4 × nbLignes).
- **Déconnexion** : en cours de partie, le joueur garde sa place et ses tours sont joués automatiquement. Il peut revenir dans le même onglet grâce au jeton de session. Au salon, il est retiré. Le rôle d'hôte est transféré si besoin.
- **Room vide** : la partie est supprimée de la mémoire et le code redevient libre.

## 5. Lancer en local

Prérequis : Node 20+ (testé avec Node 22).

```powershell
npm install
```

```powershell
npm run dev
```

- Client : http://localhost:5173 (Vite)
- Serveur : http://localhost:8787 (`wrangler dev`, Durable Objects simulés en local). Vite relaie `/parties/*` vers ce serveur.

Pour tester seul, ouvrez un 2e onglet (ou une fenêtre privée) : chaque onglet est un joueur distinct.

Autres commandes :

```powershell
npm test
```

```powershell
npm run typecheck
```

```powershell
npm run build
```

## 6. Déploiement

Vercel n'héberge pas de Durable Objects. Le **serveur temps réel** se déploie donc sur **Cloudflare Workers** (offre gratuite suffisante) et le **client** sur **Vercel**.

1. **Serveur (Cloudflare)**

   ```powershell
   npx wrangler login
   ```

   ```powershell
   npm run deploy:server
   ```

   Notez l'URL obtenue, par exemple `damyn.<compte>.workers.dev`. Ensuite, dans `wrangler.jsonc`, réglez `ALLOWED_ORIGINS` sur l'URL Vercel (par exemple `https://damyn.vercel.app`) et redéployez.

2. **Client (Vercel)** : importez le dépôt dans Vercel (le framework Vite est détecté et `vercel.json` est fourni). Ajoutez la variable d'environnement `VITE_PARTY_HOST=damyn.<compte>.workers.dev`, puis déployez.
