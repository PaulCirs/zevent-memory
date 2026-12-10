"""Routes des cartes.

- GET /api/cartes/dernieres : les dernières grosses cartes tirées (accueil) ;
- GET /api/cartes/chances : les chances de la 5e carte et les épiques jamais tirées (accueil) ;
- GET /api/cartes/{numero} : le détail d'une carte (page Détail).
"""

from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import exists, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.models import Artist, BoosterType, Card, CardCopy, Rarity, User, Variant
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


class ArtisteDeCarte(BaseModel):
    name: str
    bio: str | None
    # Liste de {"network": "instagram", "url": "https://..."}, telle que dans cards.json.
    links: list[dict[str, Any]]


class DetailCarte(BaseModel):
    card_id: int
    number: str
    # Envoyé même pour une carte manquante, comme dans GET /api/collection : c'est le front
    # qui affiche « ??? ».
    name: str
    rarity: Rarity
    image_large: str
    # Exemplaires du joueur connecté, par variante. Toujours TOUTES les variantes, à 0 si
    # besoin : {"standard": 2, "unique": 0}. Le front n'a pas à deviner une clé absente.
    exemplaires: dict[Variant, int]
    # Nombre de joueurs DISTINCTS qui en ont au moins un exemplaire (le joueur connecté
    # compris s'il la possède).
    possedee_par: int
    # None pour une carte sans artiste (les communes, spé et rares de cards.json).
    artist: ArtisteDeCarte | None


# Déclarée APRÈS /dernieres et /chances : FastAPI essaie les routes dans l'ordre de
# déclaration, et « {numero} » accepte n'importe quel texte. Placée avant, elle prendrait
# « dernieres » pour un numéro de carte (et répondrait 404).
@router.get("/{numero}")
async def detail_carte(
    numero: str,
    user: Annotated[User, Depends(utilisateur_courant)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> DetailCarte:
    """Le détail d'une carte, possédée ou non par le joueur connecté.

    404 si le numéro n'existe pas.
    """
    # Le numéro est cherché tel quel, casse comprise : « bo1 » ne trouve pas « BO1 ». Le
    # front construit l'URL à partir du numéro reçu de l'API, il est donc toujours exact.
    ligne = (
        await db.execute(
            select(Card, Artist)
            # Jointure EXTERNE : une carte sans artiste (artist_id NULL) doit rester.
            .outerjoin(Artist, Card.artist_id == Artist.id)
            .where(Card.number == numero)
        )
    ).one_or_none()
    if ligne is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Carte inconnue")
    carte, artiste = ligne

    # Une seule lecture des exemplaires de la carte, chez tous les joueurs (index
    # ix_card_copies_card_id_owner_id), pour tous les chiffres à la fois : un count(*)
    # FILTER (WHERE …) par variante, puis le nombre de joueurs.
    a_moi = CardCopy.owner_id == user.id
    variantes = list(Variant)
    *par_variante, joueurs = (
        await db.execute(
            select(
                *(func.count().filter(a_moi, CardCopy.variant == v) for v in variantes),
                # DISTINCT : un joueur avec 3 exemplaires compte pour 1.
                func.count(CardCopy.owner_id.distinct()),
            ).where(CardCopy.card_id == carte.id)
        )
    ).one()

    return DetailCarte(
        card_id=carte.id,
        number=carte.number,
        name=carte.name,
        rarity=carte.rarity,
        image_large=carte.image_large,
        exemplaires=dict(zip(variantes, par_variante, strict=True)),
        possedee_par=joueurs,
        artist=(
            None
            if artiste is None
            else ArtisteDeCarte(name=artiste.name, bio=artiste.bio, links=artiste.links)
        ),
    )
