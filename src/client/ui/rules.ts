export const RULES_HTML = `
<h2>Règles de Damyn</h2>
<p><b>But :</b> finir avec le <b>plus petit total</b> de points dans son jeu.</p>
<h3>Valeurs</h3>
<p>As = 1 · 2 à 10 = valeur faciale · Valet = 11 · Dame = 12 · <b>Roi noir (♠ ♣) = 13</b> · <b style="color: red">Roi rouge (♥ ♦) = 0</b>.</p>
<h3>Mise en place</h3>
<p>Chacun reçoit 4 cartes face cachée et peut en <b>mémoriser 2</b> pendant quelques secondes. Ensuite, vos cartes restent cachées… même pour vous !</p>
<h3>À votre tour</h3>
<ul>
  <li><b>Annoncer la fermeture</b> : votre tour se termine, votre jeu est verrouillé et chaque autre joueur joue un dernier tour.</li>
  <li><b>Ou jouer une carte</b> : prenez la carte de la <b>pioche</b> (cachée) ou celle de la <b>défausse</b> (visible), puis
    <ul><li>échangez-la avec une carte de votre jeu (l'ancienne part sur la défausse),</li>
    <li>ou défaussez-la directement (seulement si elle vient de la pioche).</li></ul></li>
  <li>Si vous ne jouez pas à temps, une action aléatoire est jouée pour vous.</li>
</ul>
<h3>Débarrassage (hors de votre tour)</h3>
<p>Une de vos cartes a le <b>même rang</b> que la carte du dessus de la défausse ? Tentez la paire : si c'est juste, vous vous en débarrassez. Sinon, elle redevient cachée et vous piochez <b>1 carte de pénalité</b> sans la voir. Le premier arrivé l'emporte !</p>
<h3>Cartes spéciales</h3>
<p>Leur effet s'applique uniquement quand elles sont <b>posées sur la défausse</b> :</p>
<ul>
  <li><b>As</b> : un joueur de votre choix pioche 1 carte.</li>
  <li><b>2</b> : un joueur de votre choix pioche 2 cartes.</li>
  <li><b>8</b> : échangez 1 carte entre 2 joueurs différents.</li>
  <li><b>Dame</b> : regardez 1 carte de n'importe quel joueur (vous seul la voyez).</li>
</ul>
<p>Un jeu fermé ne peut plus être modifié (ni pioche forcée, ni échange).</p>
<h3>Fin</h3>
<p>Après le dernier tour de chacun, toutes les cartes sont révélées : le total le plus bas gagne.</p>
<p><b>Attention en fermant :</b> si celui qui a annoncé la fermeture finit avec <b>plus de 5 points</b>, il perd automatiquement et finit <b>dernier</b>, quel que soit le score des autres.</p>
`;
