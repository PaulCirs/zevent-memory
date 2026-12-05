"""Tirage d'un booster : son type, puis ses cartes dans l'ordre de révélation.

Fonction pure : pas de base, pas d'horloge, et pas de hasard « caché ». Le générateur
aléatoire est passé en argument (`rng`) :
- dans les tests, `random.Random(graine)` : la même graine donne toujours le même booster ;
- en production (route d'ouverture), `random.SystemRandom()` : tirage imprévisible, basé sur
  le hasard du système d'exploitation, qu'on ne peut pas deviner en observant les tirages
  précédents (ce que permettrait `random.Random`).

Ce module ne décide pas de la variante unique : il faut la base pour savoir si une épique a
déjà été tirée (route d'ouverture).
"""

import random
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from app.models import BoosterType, Rarity
from app.regles import REGLES, Regles


@dataclass(frozen=True)
class Booster[C]:
    """Un booster tiré. `C` est le type des cartes reçues (des `Card` en production)."""

    type_booster: BoosterType
    # Dans l'ordre de révélation : cartes[0] est la carte 1.
    cartes: tuple[C, ...]


def verifier_cartes[C](cartes: Mapping[Rarity, Sequence[C]], regles: Regles = REGLES) -> None:
    """Refuse un jeu de cartes trop petit pour tirer un booster sans doublon.

    Pire cas : tous les emplacements qui peuvent donner une rareté la donnent. Il faut donc,
    pour chaque type et chaque rareté, au moins autant de cartes que d'emplacements possibles.
    On vérifie TOUS les types, pas seulement celui tiré : sinon un golden mal configuré ne
    planterait qu'une fois sur 500.
    """
    for type_booster, definition in regles.types_booster.items():
        for rarete in Rarity:
            besoin = sum(1 for taux in definition.emplacements if rarete in taux)
            disponibles = len(cartes.get(rarete, ()))
            if besoin > disponibles:
                raise ValueError(
                    f"booster {type_booster} : {besoin} carte(s) {rarete} nécessaires, "
                    f"{disponibles} disponible(s)"
                )


def tirer_booster[C](
    rng: random.Random,
    cartes: Mapping[Rarity, Sequence[C]],
    regles: Regles = REGLES,
) -> Booster[C]:
    """Tire un booster : le type, puis chaque emplacement (une rareté, puis une carte).

    `cartes` : les cartes regroupées par rareté (le groupement est fait une fois par
    l'appelant, pas à chaque tirage). Dans une rareté, chaque carte a la même chance.

    Pas de doublon dans un booster : la carte est choisie parmi celles de la rareté tirée qui
    ne sont pas déjà dans le booster. La rareté, elle, est tirée avant, donc les taux de
    rareté restent exacts.
    """
    verifier_cartes(cartes, regles)

    # rng.choices : tirage pondéré (weights = probabilités) ; [0] car il renvoie une liste.
    types = list(regles.types_booster)
    type_booster = rng.choices(types, weights=[regles.types_booster[t].chance for t in types])[0]

    tirees: list[C] = []
    # Indices déjà tirés, par rareté : on compare des positions, pas des cartes, ce qui
    # marche quel que soit le type C (deux objets différents peuvent être « égaux »).
    deja: dict[Rarity, set[int]] = {}
    for taux in regles.types_booster[type_booster].emplacements:
        raretes = list(taux)
        rarete = rng.choices(raretes, weights=[taux[r] for r in raretes])[0]
        pris = deja.setdefault(rarete, set())
        candidates = cartes[rarete]
        # On retire jusqu'à tomber sur une carte pas encore prise. Ça termine toujours
        # (verifier_cartes garantit qu'il en reste) et c'est rapide : au plus 4 cartes déjà
        # prises sur 116 classiques. Chaque carte restante garde la même chance.
        while (indice := rng.randrange(len(candidates))) in pris:
            pass
        pris.add(indice)
        tirees.append(candidates[indice])

    return Booster(type_booster, tuple(tirees))
