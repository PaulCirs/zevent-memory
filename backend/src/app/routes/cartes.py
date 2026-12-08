"""Routes des cartes, pour l'accueil.

- GET /api/cartes/dernieres : les dernières grosses cartes tirées ;
- GET /api/cartes/chances : les chances de la 5e carte et les épiques jamais tirées.
"""

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import exists, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.models import BoosterType, Card, CardCopy, Rarity, User, Variant
from app.regles import RARETE_UNIQUE, Regles
from app.routes.boosters import get_regles
from app.sessions import utilisateur_courant

router = APIRouter(prefix="/api/cartes")

# Raretés affichées dans « Dernières grosses cartes » (choix du doc de conception). Les SPE
# sont plus difficiles à tirer que les rares, mais restent exclues : choix validé le
# 2026-12-08.
RARETES_GROSSES_CARTES = (Rarity.RARE, Rarity.EPIC)
# Nombre de tirages renvoyés.
NOMBRE_DERNIERES = 10


class GrosseCarte(BaseModel):
    card_id: int
    number: str
    name: str
    rarity: Rarity
    # Exemplaire unique au monde : l'accueil le met en avant.
    variant: Variant
    image_thumb: str
    # Pseudo du joueur qui l'a tirée, avec la casse choisie à l'inscription.
    username: str
    obtained_at: datetime


@router.get("/dernieres")
async def dernieres_grosses_cartes(
    # Seulement pour exiger un joueur connecté (401 sinon) : la liste est la même pour tous.
    _user: Annotated[User, Depends(utilisateur_courant)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> list[GrosseCarte]:
    """Les dernières rares et épiques tirées par tous les joueurs, la plus récente d'abord."""
    resultat = await db.execute(
        select(CardCopy, Card, User.username)
        .join(Card, CardCopy.card_id == Card.id)
        .join(User, CardCopy.owner_id == User.id)
        .where(Card.rarity.in_(RARETES_GROSSES_CARTES))
        # obtained_at = now() de la transaction d'ouverture : les 5 cartes d'un booster ont la
        # MÊME date. opening_id puis position départagent les égalités : l'ordre est toujours
        # le même, et dans un booster la dernière carte révélée passe en premier.
        # Index ix_card_copies_obtained_at_opening_id_position (models.py).
        .order_by(CardCopy.obtained_at.desc(), CardCopy.opening_id.desc(), CardCopy.position.desc())
        .limit(NOMBRE_DERNIERES)
    )
    return [
        GrosseCarte(
            card_id=carte.id,
            number=carte.number,
            name=carte.name,
            rarity=carte.rarity,
            variant=exemplaire.variant,
            image_thumb=carte.image_thumb,
            username=pseudo,
            obtained_at=exemplaire.obtained_at,
        )
        # Chaque ligne (Row) se décompose comme un tuple, typé d'après le select().
        for exemplaire, carte, pseudo in resultat
    ]


class ChanceRarete(BaseModel):
    rarity: Rarity
    # Probabilité entre 0 et 1 (0,2 = 20 %) : le front la met en pourcentage.
    chance: float


class Chances(BaseModel):
    # Raretés possibles de la 5e carte d'un booster normal, de la plus courante à la plus rare.
    cinquieme_carte: list[ChanceRarete]
    # Épiques que personne n'a encore tirées : leur exemplaire unique est encore à prendre.
    epiques_non_tirees: int
    epiques_total: int


@router.get("/chances")
async def chances(
    _user: Annotated[User, Depends(utilisateur_courant)],
    db: Annotated[AsyncSession, Depends(get_session)],
    # Les taux viennent de regles.py, seule source des règles : les changer là met l'accueil
    # à jour tout seul. Dépendance (et pas REGLES en direct) pour pouvoir la remplacer en test.
    regles: Annotated[Regles, Depends(get_regles)],
) -> Chances:
    """Ce que l'accueil affiche à côté des boosters : chances de la 5e carte, épiques restantes."""
    # La 5e carte d'un booster NORMAL : le golden (0,2 % des boosters) a ses propres taux,
    # on ne les mélange pas pour garder des chiffres ronds et lisibles.
    taux = regles.types_booster[BoosterType.NORMAL].emplacements[-1]
    cinquieme = [
        ChanceRarete(rarity=rarete, chance=taux[rarete])
        # On parcourt Rarity (et pas taux) : l'ordre suit l'enum, de COMMON à EPIC, quel que
        # soit l'ordre d'écriture dans regles.py.
        for rarete in Rarity
        if rarete in taux
    ]

    # « Jamais tirée » = pas d'exemplaire unique : la première épique tirée au monde est
    # toujours unique (RARETE_UNIQUE, garanti par la route d'ouverture et l'index unique
    # partiel). Chercher l'unique plutôt que n'importe quel exemplaire profite de cet index
    # (uq_card_copies_card_id_variant_unique), qui ne contient qu'une ligne par épique tirée.
    deja_tiree = exists().where(CardCopy.card_id == Card.id, CardCopy.variant == Variant.UNIQUE)
    # count(*) FILTER (WHERE …) : deux comptes en une seule lecture de la table cards.
    ligne = (
        await db.execute(
            select(func.count(), func.count().filter(~deja_tiree)).where(
                Card.rarity == RARETE_UNIQUE
            )
        )
    ).one()
    total, non_tirees = ligne
    return Chances(cinquieme_carte=cinquieme, epiques_non_tirees=non_tirees, epiques_total=total)
