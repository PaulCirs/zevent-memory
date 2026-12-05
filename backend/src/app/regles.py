"""Règles du jeu : types de booster et taux de tirage, recharge des boosters.

Toutes les valeurs réglables sont ici, et nulle part ailleurs dans le code (le doc de
conception, section Règles du jeu). Changer un taux = modifier ce fichier, puis déployer.

La recharge n'est pas faite par une tâche planifiée : on la calcule quand on en a besoin, à
partir du stock enregistré et de l'heure à laquelle il l'a été (`recharger`).
"""

import math
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import NamedTuple

from app.models import BoosterType, Rarity

# Nombre de cartes dans un booster. Aussi garanti par la base : CHECK sur
# card_copies.position (1 à 5) dans models.py.
TAILLE_BOOSTER = 5

# Taux de rareté d'un emplacement : rareté → probabilité (la somme fait 1).
Taux = Mapping[Rarity, float]


def verifier_taux(nom: str, taux: Taux) -> None:
    if not taux:
        raise ValueError(f"{nom} : aucun taux")
    if any(t <= 0 for t in taux.values()):
        raise ValueError(f"{nom} : chaque taux doit être positif")
    # isclose : en virgule flottante, 0.74 + 0.05 + 0.20 + 0.01 ne fait pas exactement 1.0.
    if not math.isclose(sum(taux.values()), 1.0):
        raise ValueError(f"{nom} : la somme des taux doit faire 1 (100 %)")


@dataclass(frozen=True)
class TypeBooster:
    """Un type de booster, décrit emplacement par emplacement (le doc, « Boosters spéciaux »).

    Le code de tirage est le même pour tous les types : ajouter un booster spécial, c'est
    ajouter une entrée dans REGLES.types_booster (et une valeur à BoosterType).
    """

    # Chance qu'un booster ouvert soit de ce type (0,002 = 0,2 %).
    chance: float
    # Taux de rareté de chaque carte, dans l'ordre de révélation.
    emplacements: tuple[Taux, ...]

    def __post_init__(self) -> None:
        if not 0 < self.chance <= 1:
            raise ValueError("chance doit être entre 0 (exclu) et 1")
        if len(self.emplacements) != TAILLE_BOOSTER:
            raise ValueError(f"un booster a {TAILLE_BOOSTER} emplacements")
        for numero, taux in enumerate(self.emplacements, start=1):
            verifier_taux(f"emplacement {numero}", taux)


@dataclass(frozen=True)
class Regles:
    """frozen=True : une règle ne peut pas être modifiée par erreur pendant que l'appli tourne."""

    # Boosters d'un nouveau compte. ATTENTION : c'est aussi la valeur par défaut de la colonne
    # users.booster_stock (models.py) ; la changer demande une migration écrite à la main
    # (Alembic ne détecte pas un changement de valeur par défaut).
    stock_depart: int
    # Plafond du stock rechargeable : au-delà, la recharge est perdue.
    stock_max: int
    # Un booster de plus toutes les `duree_recharge`.
    duree_recharge: timedelta
    # Les types de booster que l'ouverture peut tirer. La somme des chances fait 1.
    types_booster: Mapping[BoosterType, TypeBooster]

    def __post_init__(self) -> None:
        # Vérifié au chargement du module : une faute de frappe dans un taux empêche l'appli
        # de démarrer, au lieu de fausser les tirages sans que personne ne le voie.
        # (Les taux de chaque emplacement sont vérifiés par TypeBooster.)
        if not self.types_booster:
            raise ValueError("types_booster : il faut au moins un type")
        if not math.isclose(sum(t.chance for t in self.types_booster.values()), 1.0):
            raise ValueError("types_booster : la somme des chances doit faire 1 (100 %)")
        if not 0 <= self.stock_depart <= self.stock_max:
            raise ValueError("stock_depart doit être entre 0 et stock_max")
        if self.duree_recharge <= timedelta(0):
            raise ValueError("duree_recharge doit être positive")


# Les taux, nommés une fois pour que REGLES se lise comme la règle du doc.
CLASSIQUE: Taux = {Rarity.COMMON: 1.0}
# 5e carte d'un booster normal, et 4e d'un golden.
CINQUIEME_CARTE: Taux = {
    Rarity.COMMON: 0.74,
    Rarity.SPE: 0.05,
    Rarity.RARE: 0.20,
    Rarity.EPIC: 0.01,
}
# 5e carte d'un golden : jamais de Spé.
CINQUIEME_CARTE_GOLDEN: Taux = {Rarity.RARE: 0.85, Rarity.EPIC: 0.15}

CHANCE_GOLDEN = 0.002

# Le premier joueur à tirer une carte de cette rareté l'obtient en variante unique (une seule
# au monde par carte). La garantie vient de la base : index unique partiel dans models.py.
RARETE_UNIQUE = Rarity.EPIC

REGLES = Regles(
    stock_depart=24,
    stock_max=48,
    duree_recharge=timedelta(hours=1),
    types_booster={
        BoosterType.NORMAL: TypeBooster(
            chance=1 - CHANCE_GOLDEN,
            emplacements=(CLASSIQUE, CLASSIQUE, CLASSIQUE, CLASSIQUE, CINQUIEME_CARTE),
        ),
        BoosterType.GOLDEN: TypeBooster(
            chance=CHANCE_GOLDEN,
            emplacements=(CLASSIQUE, CLASSIQUE, CLASSIQUE, CINQUIEME_CARTE, CINQUIEME_CARTE_GOLDEN),
        ),
    },
)


class Stock(NamedTuple):
    """Nombre de boosters disponibles au moment `depuis`."""

    nombre: int
    depuis: datetime


def recharger(stock: Stock, maintenant: datetime, regles: Regles = REGLES) -> Stock:
    """Le stock à l'instant `maintenant`, recharges comprises.

    Fonction pure (pas de base, pas d'horloge) : le résultat ne dépend que des arguments,
    ce qui la rend simple à tester.

    Exemple, avec une recharge par heure : 10 boosters depuis 3 h 40 → 13 boosters, et
    `depuis` avance de 3 h tout juste (pas jusqu'à maintenant) : les 40 minutes entamées
    comptent pour la recharge suivante, qui arrive donc dans 20 minutes.
    """
    if stock.nombre >= regles.stock_max:
        # Plein : rien ne s'accumule. Le compteur repart de maintenant : après la prochaine
        # ouverture, la recharge suivante arrivera une heure plus tard.
        return Stock(stock.nombre, maintenant)

    # timedelta // timedelta = nombre entier de recharges complètes. Négatif si `depuis` est
    # dans le futur (horloge recalée) : on ne retire rien.
    recharges = (maintenant - stock.depuis) // regles.duree_recharge
    if recharges <= 0:
        return stock

    nombre = stock.nombre + recharges
    if nombre >= regles.stock_max:
        # Plafond atteint : le surplus est perdu, et le compteur repart de maintenant.
        return Stock(regles.stock_max, maintenant)
    return Stock(nombre, stock.depuis + recharges * regles.duree_recharge)


def prochaine_recharge(stock: Stock, regles: Regles = REGLES) -> datetime | None:
    """Heure du prochain booster gagné, ou None si le stock est plein.

    `stock` doit être à jour (résultat de `recharger`).
    """
    if stock.nombre >= regles.stock_max:
        return None
    return stock.depuis + regles.duree_recharge
