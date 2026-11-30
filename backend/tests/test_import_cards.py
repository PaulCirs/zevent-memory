"""Tests de l'import de cards.json (app.import_cards)."""

import json
from pathlib import Path

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.import_cards import (
    CARDS_JSON,
    ArtisteJson,
    Bilan,
    CarteJson,
    ImagesJson,
    importer_cartes,
    lire_cartes,
)
from app.models import Artist, Card, Rarity

pytestmark = pytest.mark.anyio


def carte_json(numero: int, artiste: str | None = "Alice", **modifs: object) -> CarteJson:
    """Carte telle que lue dans cards.json ; `modifs` remplace certains champs."""
    carte = CarteJson(
        id=f"ext-{numero}",
        number=str(numero),
        name=f"Carte {numero}",
        rarity=Rarity.COMMON,
        artist=ArtisteJson(name=artiste, bio="Bio") if artiste else None,
        images=ImagesJson(large=f"large/{numero}.webp", thumb=f"thumb/{numero}.webp"),
        position=numero,
    )
    return carte.model_copy(update=modifs)


async def compter(session: AsyncSession, modele: type[Artist] | type[Card]) -> int:
    return await session.scalar(select(func.count()).select_from(modele)) or 0


async def verifier_contraintes_differees(session: AsyncSession) -> None:
    """Force la vérification des contraintes différées (cards.position) maintenant.

    Sans ça, elles ne seraient vérifiées qu'au COMMIT final... qui n'arrive jamais dans les
    tests, puisque leur transaction est annulée.
    """
    await session.execute(text("SET CONSTRAINTS ALL IMMEDIATE"))


# --- Lecture du fichier ----------------------------------------------------------------------


def test_le_cards_json_du_repo_est_valide() -> None:
    cartes = lire_cartes(CARDS_JSON)
    assert len(cartes) > 0
    assert len({c.position for c in cartes}) == len(cartes)  # positions toutes différentes


def test_un_id_en_double_est_refuse(tmp_path: Path) -> None:
    fichier = tmp_path / "cards.json"
    carte = carte_json(1).model_dump(mode="json")
    fichier.write_text(json.dumps([carte, carte]), encoding="utf-8")

    with pytest.raises(ValueError, match="ext-1"):
        lire_cartes(fichier)


# --- Import ----------------------------------------------------------------------------------


async def test_premier_import_du_vrai_fichier(session: AsyncSession) -> None:
    cartes = lire_cartes(CARDS_JSON)
    noms_artistes = {c.artist.name for c in cartes if c.artist}

    bilan = await importer_cartes(session, cartes)
    await verifier_contraintes_differees(session)

    assert bilan == Bilan(cartes_ajoutees=len(cartes), artistes_ajoutes=len(noms_artistes))
    assert await compter(session, Card) == len(cartes)
    assert await compter(session, Artist) == len(noms_artistes)


async def test_relancer_l_import_ne_change_rien(session: AsyncSession) -> None:
    cartes = lire_cartes(CARDS_JSON)
    await importer_cartes(session, cartes)

    assert await importer_cartes(session, cartes) == Bilan()
    assert await compter(session, Card) == len(cartes)


async def test_les_champs_de_la_carte_sont_importes(session: AsyncSession) -> None:
    await importer_cartes(session, [carte_json(7, rarity=Rarity.EPIC)])

    card = await session.scalar(select(Card).where(Card.external_id == "ext-7"))
    assert card is not None
    assert (card.number, card.name, card.rarity, card.position) == ("7", "Carte 7", "EPIC", 7)
    assert (card.image_large, card.image_thumb) == ("large/7.webp", "thumb/7.webp")
    artiste = await session.get(Artist, card.artist_id)
    assert artiste is not None and artiste.name == "Alice"


async def test_une_carte_sans_artiste(session: AsyncSession) -> None:
    await importer_cartes(session, [carte_json(1, artiste=None)])

    card = await session.scalar(select(Card))
    assert card is not None and card.artist_id is None
    assert await compter(session, Artist) == 0


async def test_un_artiste_de_plusieurs_cartes_n_est_cree_qu_une_fois(
    session: AsyncSession,
) -> None:
    bilan = await importer_cartes(session, [carte_json(1), carte_json(2)])

    assert bilan.artistes_ajoutes == 1
    assert await compter(session, Artist) == 1


async def test_une_carte_modifiee_est_mise_a_jour(session: AsyncSession) -> None:
    await importer_cartes(session, [carte_json(1), carte_json(2)])

    bilan = await importer_cartes(
        session, [carte_json(1, name="Nouveau nom", rarity=Rarity.RARE), carte_json(2)]
    )

    assert bilan == Bilan(cartes_modifiees=1)
    card = await session.scalar(select(Card).where(Card.external_id == "ext-1"))
    assert card is not None
    assert (card.name, card.rarity) == ("Nouveau nom", "RARE")
    assert await compter(session, Card) == 2  # mise à jour, pas de nouvelle ligne


async def test_un_artiste_modifie_est_mis_a_jour(session: AsyncSession) -> None:
    await importer_cartes(session, [carte_json(1)])
    alice = ArtisteJson(
        name="Alice", bio="Nouvelle bio", links=[{"network": "twitch", "url": "https://x"}]
    )

    bilan = await importer_cartes(session, [carte_json(1, artist=alice)])

    assert bilan == Bilan(artistes_modifies=1)
    artiste = await session.scalar(select(Artist))
    assert artiste is not None
    assert artiste.bio == "Nouvelle bio"
    assert artiste.links == [{"network": "twitch", "url": "https://x"}]


async def test_une_carte_absente_du_fichier_n_est_pas_supprimee(session: AsyncSession) -> None:
    await importer_cartes(session, [carte_json(1), carte_json(2)])

    await importer_cartes(session, [carte_json(1)])

    assert await compter(session, Card) == 2


async def test_une_carte_inseree_au_milieu_decale_les_positions(session: AsyncSession) -> None:
    # Cas réel : une carte « BO6 » apparaît, toutes les positions suivantes prennent +1.
    # Sans contrainte différée, l'UPDATE de la première carte décalée heurterait la suivante.
    await importer_cartes(session, [carte_json(1), carte_json(2), carte_json(3)])

    nouvelle = carte_json(99, number="BO6", position=2)
    decalees = [carte_json(2, position=3), carte_json(3, position=4)]
    bilan = await importer_cartes(session, [carte_json(1), nouvelle, *decalees])
    await verifier_contraintes_differees(session)

    assert bilan == Bilan(cartes_ajoutees=1, cartes_modifiees=2)
    positions = await session.scalars(select(Card.number).order_by(Card.position))
    assert list(positions) == ["1", "BO6", "2", "3"]


async def test_deux_cartes_ne_peuvent_pas_finir_a_la_meme_position(
    session: AsyncSession,
) -> None:
    # Différée ne veut pas dire désactivée : l'incohérence est refusée à la vérification.
    await importer_cartes(session, [carte_json(1), carte_json(2, position=1)])

    with pytest.raises(IntegrityError, match="uq_cards_position"):
        await verifier_contraintes_differees(session)
