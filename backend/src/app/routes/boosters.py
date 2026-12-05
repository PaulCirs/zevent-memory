"""Routes des boosters : GET /api/boosters (stock) et POST /api/boosters/open (ouverture)."""

import random
from collections import defaultdict
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import func, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.models import BoosterOpening, BoosterType, Card, CardCopy, Rarity, User, Variant
from app.regles import RARETE_UNIQUE, REGLES, Regles, Stock, prochaine_recharge, recharger
from app.sessions import utilisateur_courant
from app.tirage import tirer_booster

router = APIRouter(prefix="/api/boosters")


# --- Dépendances ----------------------------------------------------------------------------
# Des dépendances plutôt que des imports directs : un test peut les remplacer
# (app.dependency_overrides) par un générateur à graine fixe, ou par des règles qui forcent
# un golden ou des épiques.

# SystemRandom : hasard du système d'exploitation, impossible à prédire en observant les
# tirages précédents (random.Random, lui, se devine). Il n'a pas d'état interne à protéger :
# une seule instance sert toutes les requêtes.
_HASARD_SYSTEME = random.SystemRandom()


def get_rng() -> random.Random:
    return _HASARD_SYSTEME


def get_regles() -> Regles:
    return REGLES


# --- GET /api/boosters ----------------------------------------------------------------------


class StockBoosters(BaseModel):
    stock: int
    # None quand le stock est plein (aucune recharge en attente). Le frontend en tire le
    # compte à rebours « prochain booster dans 23 min ».
    prochaine_recharge: datetime | None


@router.get("")
async def stock_boosters(
    user: Annotated[User, Depends(utilisateur_courant)],
    db: Annotated[AsyncSession, Depends(get_session)],
    regles: Annotated[Regles, Depends(get_regles)],
) -> StockBoosters:
    """Boosters disponibles du joueur connecté, recharges comprises.

    Ne modifie rien en base : le stock à jour est recalculé à chaque appel. Seule une
    ouverture enregistre le nouveau stock.
    """
    # L'horloge de PostgreSQL, comme partout ailleurs (sessions, booster_stock_at) : on ne
    # compare jamais deux horloges différentes.
    # Annotation explicite : SQLAlchemy ne connaît pas le type que renvoie func.now().
    maintenant: datetime | None = await db.scalar(select(func.now()))
    assert maintenant is not None
    stock = recharger(Stock(user.booster_stock, user.booster_stock_at), maintenant, regles)
    return StockBoosters(stock=stock.nombre, prochaine_recharge=prochaine_recharge(stock, regles))


# --- POST /api/boosters/open ----------------------------------------------------------------


class CarteOuverte(BaseModel):
    position: int  # 1 à 5, ordre de révélation
    card_id: int
    number: str
    name: str
    rarity: Rarity
    variant: Variant
    image_large: str
    image_thumb: str
    # Le joueur ne possédait pas encore cette carte avant ce booster (badge « Nouvelle ! »).
    # Calculé ici : après l'ouverture, on ne peut plus savoir ce qu'il avait avant.
    nouvelle: bool


class Ouverture(BaseModel):
    type_booster: BoosterType
    cartes: list[CarteOuverte]
    # Stock restant après cette ouverture : le frontend met son compteur à jour sans
    # rappeler GET /api/boosters.
    stock: int
    prochaine_recharge: datetime | None


@router.post("/open")
async def ouvrir_booster(
    user: Annotated[User, Depends(utilisateur_courant)],
    db: Annotated[AsyncSession, Depends(get_session)],
    rng: Annotated[random.Random, Depends(get_rng)],
    regles: Annotated[Regles, Depends(get_regles)],
) -> Ouverture:
    """Ouvre un booster du joueur connecté. 409 s'il n'en a plus.

    Tout se fait dans UNE transaction, qui commence par verrouiller la ligne du joueur
    (SELECT … FOR UPDATE). Deux ouvertures simultanées du même joueur passent donc l'une
    après l'autre : la seconde attend le COMMIT de la première, puis lit le stock déjà
    diminué. Sans ce verrou, les deux liraient « 1 booster » et l'ouvriraient chacune.
    """
    # utilisateur_courant a déjà commité : ce SELECT ouvre une nouvelle transaction.
    # populate_existing : `user` est déjà en mémoire (chargé par utilisateur_courant), et
    # SQLAlchemy garderait par défaut ses anciennes valeurs. Or celles qui comptent sont
    # celles lues APRÈS avoir obtenu le verrou (une autre ouverture a pu passer entre-temps).
    # now() est lu dans la même requête : l'horloge de PostgreSQL, comme partout.
    resultat = await db.execute(
        select(User, func.now())
        .where(User.id == user.id)
        .with_for_update(of=User)
        .execution_options(populate_existing=True)
    )
    joueur, maintenant = resultat.one()

    stock = recharger(Stock(joueur.booster_stock, joueur.booster_stock_at), maintenant, regles)
    if stock.nombre == 0:
        # Rien n'a été écrit. Le verrou est libéré à la fin de la requête, quand get_session
        # ferme la session (ce qui annule la transaction).
        raise HTTPException(status.HTTP_409_CONFLICT, detail="Plus aucun booster disponible")

    # ORDER BY : sans lui, PostgreSQL rend les cartes dans un ordre quelconque, et la même
    # graine ne donnerait pas le même booster (tests). 255 cartes : les lire à chaque
    # ouverture coûte moins d'une milliseconde.
    cartes = (await db.scalars(select(Card).order_by(Card.position))).all()
    par_rarete: defaultdict[Rarity, list[Card]] = defaultdict(list)
    for carte in cartes:
        par_rarete[carte.rarity].append(carte)
    # Lève ValueError (donc une erreur 500) si la base n'a pas assez de cartes : les cartes
    # n'ont pas été importées. C'est une erreur de mise en place, pas du joueur.
    booster = tirer_booster(rng, par_rarete, regles)

    ids = [c.id for c in booster.cartes]
    deja_possedees = set(
        await db.scalars(
            select(CardCopy.card_id).where(
                CardCopy.owner_id == joueur.id, CardCopy.card_id.in_(ids)
            )
        )
    )

    ouverture = BoosterOpening(user_id=joueur.id, booster_type=booster.type_booster)
    db.add(ouverture)
    await db.flush()  # INSERT tout de suite, pour connaître ouverture.id

    variantes = await _enregistrer_exemplaires(db, booster.cartes, joueur.id, ouverture.id)

    restant = Stock(stock.nombre - 1, stock.depuis)
    joueur.booster_stock = restant.nombre
    joueur.booster_stock_at = restant.depuis
    await db.commit()  # libère le verrou

    return Ouverture(
        type_booster=booster.type_booster,
        cartes=[
            CarteOuverte(
                position=position,
                card_id=carte.id,
                number=carte.number,
                name=carte.name,
                rarity=carte.rarity,
                variant=variantes[position],
                image_large=carte.image_large,
                image_thumb=carte.image_thumb,
                nouvelle=carte.id not in deja_possedees,
            )
            for position, carte in enumerate(booster.cartes, start=1)
        ],
        stock=restant.nombre,
        prochaine_recharge=prochaine_recharge(restant, regles),
    )


async def _enregistrer_exemplaires(
    db: AsyncSession, cartes: tuple[Card, ...], owner_id: int, opening_id: int
) -> dict[int, Variant]:
    """Enregistre les 5 exemplaires du booster. Renvoie la variante de chaque position.

    Variante unique : on TENTE d'insérer l'exemplaire en `unique`, et la base décide.
    ON CONFLICT DO NOTHING s'appuie sur l'index unique partiel (un seul `unique` par carte) :
    si un `unique` existe déjà, rien n'est inséré et on enregistre un `standard`. Si un autre
    joueur est en train d'insérer le même `unique` (transaction pas encore commitée),
    PostgreSQL attend la fin de sa transaction pour trancher. Pas de « vérifier puis
    insérer » en deux temps, où deux joueurs pourraient passer la vérification ensemble.
    """
    variantes: dict[int, Variant] = {}
    numerotees = list(enumerate(cartes, start=1))

    # Les tentatives de `unique` passent dans l'ordre des id de carte, pas dans l'ordre du
    # booster. Sinon, deux joueurs qui tirent ensemble les mêmes épiques X et Y dans des
    # ordres opposés pourraient s'attendre l'un l'autre (A tient X et attend Y, B tient Y et
    # attend X) : un interblocage, que PostgreSQL règle en faisant échouer une des deux.
    candidates = sorted(
        ((p, c) for p, c in numerotees if c.rarity == RARETE_UNIQUE), key=lambda pc: pc[1].id
    )
    for position, carte in candidates:
        id_insere = await db.scalar(
            insert(CardCopy)
            .values(
                card_id=carte.id,
                owner_id=owner_id,
                opening_id=opening_id,
                position=position,
                variant=Variant.UNIQUE,
            )
            # Le WHERE doit être celui de l'index (models.py) pour que PostgreSQL le trouve.
            .on_conflict_do_nothing(
                index_elements=[CardCopy.card_id], index_where=text("variant = 'unique'")
            )
            .returning(CardCopy.id)
        )
        if id_insere is not None:
            variantes[position] = Variant.UNIQUE

    standards = [(p, c) for p, c in numerotees if p not in variantes]
    if standards:
        await db.execute(
            insert(CardCopy),
            [
                {
                    "card_id": carte.id,
                    "owner_id": owner_id,
                    "opening_id": opening_id,
                    "position": position,
                    "variant": Variant.STANDARD,
                }
                for position, carte in standards
            ],
        )
        for position, _ in standards:
            variantes[position] = Variant.STANDARD
    return variantes
