# Racks de calcul : faire travailler les serveurs sans client

## Pourquoi

Le joueur veut plus de choses à faire et à décider pendant une partie, sans agrandir la salle. Aujourd'hui un serveur sans client consomme et chauffe sans rien rapporter. Ce chantier lui donne un usage : il calcule pour un marché dont le cours bouge.

Premier des quatre chantiers inspirés de DataCenter Tycoon (puis équipe, plateforme IA, serveurs en pièces).

## Buts

- Un rack peut passer en **rack de calcul** : ses serveurs libres travaillent et rapportent selon un cours.
- Une décision dans l'espace, comme le reste du jeu : quel rack, où, avec quel refroidissement et quel câble.
- Un vrai arbitrage : garder des serveurs en réserve (pics de trafic, prochain contrat) ou les faire tourner.

## Non-buts

- Pas de salle qui s'agrandit.
- Pas de plateforme IA ni d'entraînement de modèle (chantier 3).
- Pas de choix entre plusieurs marchés ou cryptos : un seul cours.

## Anti-buts

- **Le calcul ne doit jamais valoir mieux qu'un client** (choix A du joueur). S'il devient la meilleure stratégie, le chantier est raté même si tout marche.
- Pas de micro-gestion serveur par serveur : à 200 racks ce serait des centaines de clics.

## Approches considérées

1. Interrupteur par serveur : contrôle fin, trop de clics à grande échelle.
2. Interrupteur global : sans décision, on l'active une fois et on l'oublie.
3. **Rack dédié (retenu par le joueur)** : décision dans l'espace, qui joue avec la chaleur, le réseau et la réserve.

## Règles

### Le rack de calcul

- Tout rack peut basculer entre normal et calcul, gratuitement, à tout moment, depuis la fiche du rack.
- Dans un rack de calcul, seuls les serveurs **libres** (sans contrat) travaillent. Un serveur déjà sous contrat dans ce rack reste au client.
- L'attribution automatique des contrats (`assign`) **ne prend jamais** de serveur dans un rack de calcul.
- Remis en normal, le rack redevient disponible pour les contrats à la minute suivante.
- Si un contrat manque de serveurs parce que les seuls libres sont dans des racks de calcul, c'est au joueur de réagir : la fiche du contrat montre déjà les serveurs manquants. L'estimation d'une offre (`offerEstimate`) ne compte pas non plus les serveurs des racks de calcul comme disponibles.
- Disponible dès le début de la partie.

### Le marché

- Un seul cours, un nombre `market.price` autour de 1,0. `market.trend` est la variation lissée récente (moyenne glissante des derniers pas), pour afficher une flèche qui monte ou descend. Départ : 1,0 et 0. Il bouge chaque minute de jeu : marche aléatoire qui revient vers 1,0, bornée entre 0,4 et 1,6. Tirage par le générateur de la partie (`random(state)`), pour garder la partie reproductible et la save identique.
- Rendement par serveur et par heure de jeu = `yield[kind] × market.price`. Valeurs de départ dans `src/data/compute.ts` :

  | Type | Client paie /h | Rendement au cours 1,0 | Au cours max 1,6 |
  |---|---|---|---|
  | web | 22 € | 11 € (50 %) | 17,6 € (80 %) |
  | storage | 32 € | 8 € (25 %) | 12,8 € (40 %) |
  | gpu | 120 € | 60 € (50 %) | 96 € (80 %) |

  Le cours bouge chaque minute même sans rack de calcul (il est affiché). Ce tirage en plus change la suite des nombres aléatoires de toutes les parties : accepté, les tests qui dépendent d'une graine sont mis à jour.

  Garde-fous de l'anti-but, en tests :
  - au cours maximum, aucun type ne rapporte plus de 80 % de ce que paie un client de ce type ;
  - le calcul n'a ni bonus de rack groupé ni gain de réputation. Un client fait monter la réputation, donc les offres plus grosses ; le calcul jamais. C'est ce qui l'empêche de remplacer les clients sur la durée, même sans pénalités.
- Le cours, sa tendance et le total gagné par le calcul s'affichent dans la barre du haut.

### Ce que fait un serveur qui calcule

- Électricité et chaleur : rien ne change, un serveur compte déjà pleinement qu'il travaille ou non.
- Réseau : il pousse du trafic dans le câble du rack comme un serveur client (`NET.gbps[kind]`). Un rack de calcul plein peut saturer son câble.
- Rack trop chaud : il rapporte `CONTRACTS.throttledRatio`. Rack saturé : `NET.slowEarns`. Mêmes règles que pour un client.
- Rack débranché (aucun câble) : il ne rapporte rien.
- Coupure de courant : rien, comme les clients.
- Attaque DDoS : elle vise le rack d'un client précis, le calcul n'est pas touché sauf s'il partage le rack ou le câble attaqué.
- Latence : sans objet, aucun client ne l'exige.
- Seuils de chaleur et de saturation : ceux du rack, les mêmes que pour un client.

### Pannes

- Un serveur qui calcule peut tomber en panne (blocage ou pièce), à la **moitié** du taux d'un serveur client, avec les mêmes facteurs de chaleur, dès qu'il travaille (pas de période de grâce : le calcul est un choix du joueur, pas une installation en cours). Il compte aussi dans la flotte (`fleetPerFactor`).
- Personne n'écrit au support. La panne se voit sur le rack, et dans le journal si la supervision est achetée.
- Réparation, pièces en stock, technicien, watchdog : comme pour un serveur client. Le watchdog et les techniciens parcourent déjà tous les serveurs en panne, ils réparent donc le calcul sans changement. Le support auto ne fait rien : pas de mail.

### Réserve

- Un serveur dans un rack de calcul **ne compte pas** comme réserve pendant un pic de trafic (`hasSpare`).

## Ce qui change dans le code (repères)

- `Rack.compute?: boolean`, `GameState.market: { price: number; trend: number }`, `stats.computeEarned`.
- Nouvelle étape `stepCompute(state)` dans `step()` : cours, puis gains.
- `assign`, `offerEstimate`, `hasSpare`, `stepFaults`, `rackGbps` (et donc `isSlow`) tiennent compte du rack de calcul.
- `netPerHour` inclut le calcul, pour que le gain par heure en haut soit juste.
- Save : `VERSION` passe à 2, avec une migration 1 → 2 qui ajoute `market` et `stats.computeEarned`. Première vraie utilisation de `MIGRATIONS`.
- Textes en français et en anglais (`fr.ts` et `en.ts` ont les mêmes clés).
- Le rack de calcul est dessiné autrement au sol, pour se repérer d'un coup d'œil.
- Un nouvel objectif : gagner une somme avec le calcul.

## Laissé au constructeur

- Les paramètres exacts de la marche aléatoire (pas, force du retour vers 1,0).
- Le dessin exact du rack de calcul et du cours dans la barre du haut, dans le style existant.
- Le montant et la place de l'objectif dans la liste.
- Ajouter ou non une ligne de journal quand le cours franchit un seuil.
