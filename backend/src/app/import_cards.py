"""Import des cartes : `uv run python -m app.import_cards [chemin/vers/cards.json]`.

Lit cards.json (généré par scripts/fetch_cards.py) et met la base à jour : ajoute les cartes et
artistes nouveaux, modifie ceux qui ont changé. Ne supprime JAMAIS rien : des joueurs peuvent
posséder une carte qui aurait disparu du fichier.

Idempotent : relancé à chaque déploiement, il ne change rien si le fichier n'a pas bougé.
"""

import argparse
import asyncio
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from pydantic import BaseModel, TypeAdapter
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_engine, get_sessionmaker
from app.models import Artist, Card, Rarity

CARDS_JSON = Path(__file__).resolve().parents[3] / "data" / "cards" / "cards.json"


# --- Format de cards.json --------------------------------------------------------------------
# Pydantic vérifie le fichier AVANT de toucher à la base : un champ manquant ou une rareté
# inconnue arrête l'import avec un message clair. Les champs non déclarés ici (rarityLabel,
# sourceUrl) sont ignorés.


class ArtisteJson(BaseModel):
    name: str
    bio: str | None = None
    links: list[dict[str, str]] = []  # pydantic copie la valeur par défaut : pas de piège


class ImagesJson(BaseModel):
    large: str
    thumb: str


class CarteJson(BaseModel):
    id: str
    number: str
    name: str
    rarity: Rarity
    artist: ArtisteJson | None
    images: ImagesJson
    position: int


def lire_cartes(chemin: Path) -> list[CarteJson]:
    cartes = TypeAdapter(list[CarteJson]).validate_json(chemin.read_bytes())
    # Un id en double ferait écraser une carte par une autre sans erreur : on refuse.
    ids = [carte.id for carte in cartes]
    doublons = sorted({i for i in ids if ids.count(i) > 1})
    if doublons:
        raise ValueError(f"id en double dans {chemin} : {doublons}")
    return cartes


# --- Mise à jour de la base ------------------------------------------------------------------


@dataclass
class Bilan:
    cartes_ajoutees: int = 0
    cartes_modifiees: int = 0
    artistes_ajoutes: int = 0
    artistes_modifies: int = 0

    def __str__(self) -> str:
        return (
            f"Cartes : {self.cartes_ajoutees} ajoutée(s), {self.cartes_modifiees} modifiée(s). "
            f"Artistes : {self.artistes_ajoutes} ajouté(s), {self.artistes_modifies} modifié(s)."
        )


def _mettre_a_jour(objet: object, valeurs: dict[str, Any]) -> bool:
    """Copie `valeurs` dans `objet` ; renvoie True si au moins une valeur a changé.

    On ne touche qu'aux attributs différents : SQLAlchemy n'envoie alors un UPDATE que pour
    les lignes réellement modifiées (rien du tout si le fichier n'a pas changé).
    """
    modifie = False
    for attribut, valeur in valeurs.items():
        if getattr(objet, attribut) != valeur:
            setattr(objet, attribut, valeur)
            modifie = True
    return modifie


async def importer_cartes(session: AsyncSession, cartes: list[CarteJson]) -> Bilan:
    """Ajoute ou met à jour artistes et cartes. Ne commit pas : c'est à l'appelant de le faire."""
    bilan = Bilan()

    # 1. Artistes, reconnus par leur nom (cards.json ne leur donne pas d'identifiant).
    artistes = {a.name: a for a in await session.scalars(select(Artist))}
    for carte in cartes:
        if carte.artist is None:
            continue
        valeurs = {"bio": carte.artist.bio, "links": carte.artist.links}
        artiste = artistes.get(carte.artist.name)
        if artiste is None:
            artiste = Artist(name=carte.artist.name, **valeurs)
            session.add(artiste)
            artistes[artiste.name] = artiste
            bilan.artistes_ajoutes += 1
        elif _mettre_a_jour(artiste, valeurs):
            bilan.artistes_modifies += 1
    # flush : envoie les INSERT, la base attribue leur id aux nouveaux artistes.
    await session.flush()

    # 2. Cartes, reconnues par leur id dans cards.json (external_id).
    existantes = {c.external_id: c for c in await session.scalars(select(Card))}
    for carte in cartes:
        champs = {
            "number": carte.number,
            "name": carte.name,
            "rarity": carte.rarity,
            "image_large": carte.images.large,
            "image_thumb": carte.images.thumb,
            "artist_id": artistes[carte.artist.name].id if carte.artist else None,
            "position": carte.position,
        }
        card = existantes.get(carte.id)
        if card is None:
            session.add(Card(external_id=carte.id, **champs))
            bilan.cartes_ajoutees += 1
        elif _mettre_a_jour(card, champs):
            bilan.cartes_modifiees += 1
    await session.flush()

    return bilan


# --- Commande --------------------------------------------------------------------------------


async def main(chemin: Path) -> None:
    cartes = lire_cartes(chemin)
    async with get_sessionmaker()() as session, session.begin():
        # session.begin() : COMMIT à la fin si tout s'est bien passé, ROLLBACK sinon.
        # L'import est donc « tout ou rien » : jamais une base à moitié importée.
        bilan = await importer_cartes(session, cartes)
    await get_engine().dispose()
    print(f"{len(cartes)} cartes lues dans {chemin}.\n{bilan}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Importe cards.json dans la base.")
    parser.add_argument("fichier", nargs="?", type=Path, default=CARDS_JSON)
    asyncio.run(main(parser.parse_args().fichier))
