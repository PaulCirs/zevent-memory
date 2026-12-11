"""Tests de GET /api/collection (app.routes.collection)."""

from datetime import datetime, timedelta

import pytest
from aides import maintenant, tirer
from httpx2 import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.main import app
from app.models import BoosterType, Card, Rarity, User, Variant
from app.regles import REGLES, TAILLE_BOOSTER, Regles, TypeBooster
from app.routes.boosters import get_regles
from app.routes.collection import CarteDeCollection

pytestmark = pytest.mark.anyio

URL = "/api/collection"

# Fixtures cartes (9 cartes, positions 1 à 9), alice (connectée), bob : conftest.py.


async def lire(client: AsyncClient) -> list[dict[str, object]]:
    reponse = await client.get(URL)
    assert reponse.status_code == 200
    corps: list[dict[str, object]] = reponse.json()
    return corps


async def lire_typee(client: AsyncClient) -> list[CarteDeCollection]:
    # Relue avec le modèle de la route : champs typés pour mypy, et format vérifié au passage.
    return [CarteDeCollection.model_validate(carte) for carte in await lire(client)]


async def exemplaires(client: AsyncClient) -> dict[str, int]:
    """Nombre d'exemplaires par nom de carte."""
    return {carte.name: carte.exemplaires for carte in await lire_typee(client)}


async def uniques(client: AsyncClient) -> set[str]:
    """Noms des cartes dont le joueur possède l'unique."""
    return {carte.name for carte in await lire_typee(client) if carte.unique}


# --- Accès et cas vides ---------------------------------------------------------------------


async def test_sans_connexion_repond_401(client: AsyncClient) -> None:
    reponse = await client.get(URL)
    assert reponse.status_code == 401


async def test_base_sans_carte_renvoie_une_liste_vide(client: AsyncClient) -> None:
    # Pas d'import : aucune carte au catalogue, pas d'erreur.
    joueur = await client.post(
        "/api/inscription", json={"username": "Vide", "password": "un mot de passe long"}
    )
    assert joueur.status_code == 201

    assert await lire(client) == []


async def test_nouveau_joueur_voit_toutes_les_cartes_a_zero(
    client: AsyncClient, alice: User, cartes: dict[str, Card]
) -> None:
    collection = await lire(client)

    # Les cartes manquantes sont là : c'est tout l'intérêt de la jointure externe.
    assert len(collection) == len(cartes)
    assert {carte["exemplaires"] for carte in collection} == {0}
    assert {carte["unique"] for carte in collection} == {False}


# --- Contenu d'une ligne --------------------------------------------------------------------


async def test_renvoie_tous_les_champs(
    client: AsyncClient, session: AsyncSession, alice: User, cartes: dict[str, Card]
) -> None:
    rare = cartes["rare"]
    await tirer(session, alice, [rare], il_y_a=timedelta(0))

    collection = await lire(client)

    [ligne] = [carte for carte in collection if carte["card_id"] == rare.id]
    # La date est vérifiée à part (format ISO, comparé en datetime plus bas).
    assert ligne.pop("premiere_obtention") is not None
    assert ligne == {
        "card_id": rare.id,
        "number": rare.number,
        "name": rare.name,
        "rarity": "RARE",
        "image_thumb": "thumb/rare.webp",
        "exemplaires": 1,
        "unique": False,
    }


async def test_carte_manquante_garde_son_nom(
    client: AsyncClient, alice: User, cartes: dict[str, Card]
) -> None:
    # Choix validé : l'API envoie le nom, c'est le front qui affiche « ??? ».
    collection = await lire(client)

    assert {carte["name"] for carte in collection} == {carte.name for carte in cartes.values()}


async def test_ordre_d_affichage_suit_la_position(
    client: AsyncClient, session: AsyncSession, alice: User, cartes: dict[str, Card]
) -> None:
    # Ajoutée en dernier mais en position 0, avec un numéro qui viendrait après en tri de
    # texte : elle doit sortir en premier.
    premiere = Card(
        external_id="test-premiere",
        number="Z0",
        name="Carte premiere",
        rarity=Rarity.COMMON,
        image_large="large/premiere.webp",
        image_thumb="thumb/premiere.webp",
        position=0,
    )
    session.add(premiere)
    await session.flush()

    collection = await lire(client)

    attendu = [premiere.id] + [
        carte.id for carte in sorted(cartes.values(), key=lambda c: c.position)
    ]
    assert [carte["card_id"] for carte in collection] == attendu


async def test_ordre_ne_depend_pas_du_numero_en_texte(
    client: AsyncClient, session: AsyncSession, alice: User
) -> None:
    # « 10 » < « 9 » en tri de texte : la position seule décide.
    for position, numero in ((1, "9"), (2, "10")):
        session.add(
            Card(
                external_id=f"test-num-{numero}",
                number=numero,
                name=f"Numéro {numero}",
                rarity=Rarity.COMMON,
                image_large=f"large/{numero}.webp",
                image_thumb=f"thumb/{numero}.webp",
                position=position + 100,
            )
        )
    await session.flush()

    numeros = [carte["number"] for carte in await lire(client)]

    assert numeros.index("9") < numeros.index("10")


# --- Comptage des exemplaires ---------------------------------------------------------------


async def test_compte_les_doublons_de_plusieurs_boosters(
    client: AsyncClient, session: AsyncSession, alice: User, cartes: dict[str, Card]
) -> None:
    commune = cartes["commune"]
    await tirer(session, alice, [commune, cartes["rare"]], il_y_a=timedelta(hours=2))
    await tirer(session, alice, [commune], il_y_a=timedelta(hours=1))
    await tirer(session, alice, [commune], il_y_a=timedelta(0))

    compte = await exemplaires(client)

    assert compte["Carte commune"] == 3
    assert compte["Carte rare"] == 1
    assert compte["Carte spe"] == 0


async def test_une_seule_ligne_par_carte_meme_avec_beaucoup_d_exemplaires(
    client: AsyncClient, session: AsyncSession, alice: User, cartes: dict[str, Card]
) -> None:
    # Sans GROUP BY, la jointure donnerait une ligne par exemplaire.
    for heures in range(4):
        await tirer(session, alice, [cartes["commune"]], il_y_a=timedelta(hours=heures))

    collection = await lire(client)

    ids = [carte["card_id"] for carte in collection]
    assert len(ids) == len(set(ids)) == len(cartes)


async def test_collection_complete(
    client: AsyncClient, session: AsyncSession, alice: User, cartes: dict[str, Card]
) -> None:
    # Les 9 cartes, en boosters de 5 au plus (position 1 à 5 dans un booster).
    toutes = list(cartes.values())
    await tirer(session, alice, list(toutes[:TAILLE_BOOSTER]), il_y_a=timedelta(hours=1))
    await tirer(session, alice, list(toutes[TAILLE_BOOSTER:]), il_y_a=timedelta(0))

    collection = await lire(client)

    assert {carte["exemplaires"] for carte in collection} == {1}


# --- Unique ---------------------------------------------------------------------------------


async def test_l_unique_compte_comme_un_exemplaire(
    client: AsyncClient, session: AsyncSession, alice: User, cartes: dict[str, Card]
) -> None:
    epique = cartes["epique0"]
    await tirer(session, alice, [(epique, Variant.UNIQUE)], il_y_a=timedelta(hours=1))
    await tirer(session, alice, [epique], il_y_a=timedelta(0))

    assert (await exemplaires(client))["Carte epique0"] == 2
    assert await uniques(client) == {"Carte epique0"}


async def test_standard_seul_n_est_pas_unique(
    client: AsyncClient, session: AsyncSession, alice: User, cartes: dict[str, Card]
) -> None:
    await tirer(session, alice, [cartes["epique0"], cartes["epique1"]], il_y_a=timedelta(0))

    assert await uniques(client) == set()


# --- Cartes des autres joueurs --------------------------------------------------------------


async def test_ignore_les_exemplaires_des_autres_joueurs(
    client: AsyncClient,
    session: AsyncSession,
    alice: User,
    bob: User,
    cartes: dict[str, Card],
) -> None:
    await tirer(session, bob, [cartes["commune"], cartes["rare"]], il_y_a=timedelta(hours=1))
    await tirer(session, alice, [cartes["commune"]], il_y_a=timedelta(0))

    compte = await exemplaires(client)

    # Les cartes de Bob ne s'ajoutent pas à celles d'Alice…
    assert compte["Carte commune"] == 1
    assert compte["Carte rare"] == 0


async def test_une_carte_possedee_seulement_par_un_autre_reste_dans_la_liste(
    client: AsyncClient,
    session: AsyncSession,
    alice: User,
    bob: User,
    cartes: dict[str, Card],
) -> None:
    # Le piège du WHERE : avec le filtre sur le propriétaire après la jointure, cette carte
    # (une ligne avec l'exemplaire de Bob) serait éliminée au lieu de sortir à 0.
    await tirer(session, bob, [cartes["rare"]], il_y_a=timedelta(0))

    collection = await lire(client)

    assert len(collection) == len(cartes)
    assert (await exemplaires(client))["Carte rare"] == 0


async def test_l_unique_d_un_autre_joueur_ne_compte_pas(
    client: AsyncClient,
    session: AsyncSession,
    alice: User,
    bob: User,
    cartes: dict[str, Card],
) -> None:
    epique = cartes["epique0"]
    await tirer(session, bob, [(epique, Variant.UNIQUE)], il_y_a=timedelta(hours=1))
    await tirer(session, alice, [epique], il_y_a=timedelta(0))

    assert (await exemplaires(client))["Carte epique0"] == 1
    assert await uniques(client) == set()


# --- De bout en bout ------------------------------------------------------------------------


async def test_une_vraie_ouverture_ajoute_cinq_exemplaires(
    client: AsyncClient, alice: User, cartes: dict[str, Card]
) -> None:
    # Booster forcé à 5 épiques, ouvert par la route d'ouverture (pas de doublon dans un
    # booster) : les 5 épiques du jeu de test. Aucune n'avait encore été tirée, donc chacune
    # sort en exemplaire unique.
    app.dependency_overrides[get_regles] = lambda: Regles(
        stock_depart=REGLES.stock_depart,
        stock_max=REGLES.stock_max,
        duree_recharge=REGLES.duree_recharge,
        types_booster={
            BoosterType.NORMAL: TypeBooster(1.0, ({Rarity.EPIC: 1.0},) * TAILLE_BOOSTER)
        },
    )
    assert (await client.post("/api/boosters/open")).status_code == 200

    compte = await exemplaires(client)

    assert sum(compte.values()) == TAILLE_BOOSTER
    assert {nom for nom, n in compte.items() if n} == {f"Carte epique{i}" for i in range(5)}
    assert await uniques(client) == {f"Carte epique{i}" for i in range(5)}


# --- Date de première obtention -------------------------------------------------------------


async def premieres_obtentions(client: AsyncClient) -> dict[str, datetime | None]:
    """Date de première obtention par nom de carte."""
    return {carte.name: carte.premiere_obtention for carte in await lire_typee(client)}


async def test_carte_manquante_n_a_pas_de_date(
    client: AsyncClient, alice: User, cartes: dict[str, Card]
) -> None:
    assert set((await premieres_obtentions(client)).values()) == {None}


async def test_date_du_premier_exemplaire(
    client: AsyncClient, session: AsyncSession, alice: User, cartes: dict[str, Card]
) -> None:
    rare = cartes["rare"]
    # Ouvert dans le désordre : le doublon récent d'abord, le premier exemplaire ensuite.
    await tirer(session, alice, [rare], il_y_a=timedelta(hours=1))
    await tirer(session, alice, [rare], il_y_a=timedelta(days=3))
    await tirer(session, alice, [rare], il_y_a=timedelta(days=1))

    dates = await premieres_obtentions(client)

    # Le plus ANCIEN : un doublon tiré ensuite ne change pas la date.
    assert dates["Carte rare"] == await maintenant(session) - timedelta(days=3)


async def test_date_propre_a_chaque_carte(
    client: AsyncClient, session: AsyncSession, alice: User, cartes: dict[str, Card]
) -> None:
    await tirer(session, alice, [cartes["commune"]], il_y_a=timedelta(days=2))
    await tirer(session, alice, [cartes["rare"]], il_y_a=timedelta(hours=1))

    dates = await premieres_obtentions(client)
    instant = await maintenant(session)

    assert dates["Carte commune"] == instant - timedelta(days=2)
    assert dates["Carte rare"] == instant - timedelta(hours=1)
    assert dates["Carte spe"] is None


async def test_date_ignore_les_exemplaires_des_autres_joueurs(
    client: AsyncClient,
    session: AsyncSession,
    alice: User,
    bob: User,
    cartes: dict[str, Card],
) -> None:
    rare = cartes["rare"]
    # Bob l'a eue bien avant Alice : c'est la date d'Alice qui compte.
    await tirer(session, bob, [rare], il_y_a=timedelta(days=10))
    await tirer(session, alice, [rare], il_y_a=timedelta(hours=1))

    dates = await premieres_obtentions(client)

    assert dates["Carte rare"] == await maintenant(session) - timedelta(hours=1)
