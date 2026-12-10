"""Tests de GET /api/cartes/{numero} (app.routes.cartes.detail_carte)."""

from datetime import timedelta

import pytest
from aides import tirer
from httpx2 import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Artist, Card, User, Variant
from app.routes.cartes import DetailCarte

pytestmark = pytest.mark.anyio

# Fixtures cartes (9 cartes, numéros T1 à T9), alice (connectée), bob : conftest.py.
# Numéros utiles : T1 commune, T3 rare, T4 rare2, T5 epique0.

UNE_HEURE = timedelta(hours=1)


def url(numero: str) -> str:
    return f"/api/cartes/{numero}"


async def lire(client: AsyncClient, numero: str) -> DetailCarte:
    reponse = await client.get(url(numero))
    assert reponse.status_code == 200
    # Relu avec le modèle de la route : champs typés pour mypy, et format vérifié au passage.
    return DetailCarte.model_validate(reponse.json())


async def ajouter_artiste(
    session: AsyncSession, carte: Card, nom: str, bio: str | None, liens: list[dict[str, str]]
) -> None:
    artiste = Artist(name=nom, bio=bio, links=liens)
    session.add(artiste)
    await session.flush()  # pour connaître artiste.id
    carte.artist_id = artiste.id
    await session.flush()


# --- Accès et numéros inconnus --------------------------------------------------------------


async def test_sans_connexion_repond_401(client: AsyncClient, cartes: dict[str, Card]) -> None:
    reponse = await client.get(url("T1"))
    assert reponse.status_code == 401


async def test_numero_inconnu_repond_404(client: AsyncClient, alice: User) -> None:
    reponse = await client.get(url("T999"))
    assert reponse.status_code == 404
    assert reponse.json() == {"detail": "Carte inconnue"}


async def test_numero_avec_une_autre_casse_repond_404(client: AsyncClient, alice: User) -> None:
    # Le numéro est cherché tel quel : « t1 » n'est pas « T1 ».
    reponse = await client.get(url("t1"))
    assert reponse.status_code == 404


async def test_sans_connexion_et_numero_inconnu_repond_401(client: AsyncClient) -> None:
    # La connexion est vérifiée d'abord : on ne révèle pas quels numéros existent.
    reponse = await client.get(url("T999"))
    assert reponse.status_code == 401


@pytest.mark.parametrize("chemin", ["dernieres", "chances"])
async def test_ne_capture_pas_les_autres_routes_des_cartes(
    client: AsyncClient, alice: User, chemin: str
) -> None:
    # /{numero} est déclarée après /dernieres et /chances : elles restent accessibles.
    reponse = await client.get(f"/api/cartes/{chemin}")
    assert reponse.status_code == 200


# --- Contenu ----------------------------------------------------------------------------------


async def test_carte_non_possedee_renvoie_tous_les_champs(
    client: AsyncClient, alice: User, cartes: dict[str, Card]
) -> None:
    rare = cartes["rare"]

    reponse = await client.get(url("T3"))

    assert reponse.status_code == 200
    assert reponse.json() == {
        "card_id": rare.id,
        "number": "T3",
        # Le nom est envoyé même si la carte manque : le front le cache.
        "name": "Carte rare",
        "rarity": "RARE",
        "image_large": "large/rare.webp",
        "exemplaires": {"standard": 0, "unique": 0},
        "possedee_par": 0,
        "artist": None,
    }


async def test_exemplaires_contient_toujours_toutes_les_variantes(
    client: AsyncClient, alice: User, cartes: dict[str, Card]
) -> None:
    detail = await lire(client, "T1")
    assert set(detail.exemplaires) == set(Variant)


async def test_carte_possedee_compte_les_exemplaires(
    client: AsyncClient, session: AsyncSession, alice: User, cartes: dict[str, Card]
) -> None:
    rare = cartes["rare"]
    await tirer(session, alice, [rare, rare], UNE_HEURE)
    await tirer(session, alice, [rare], UNE_HEURE / 2)

    detail = await lire(client, "T3")

    assert detail.exemplaires == {Variant.STANDARD: 3, Variant.UNIQUE: 0}
    # Trois exemplaires, un seul joueur.
    assert detail.possedee_par == 1


async def test_plusieurs_variantes(
    client: AsyncClient, session: AsyncSession, alice: User, cartes: dict[str, Card]
) -> None:
    epique = cartes["epique0"]
    await tirer(session, alice, [(epique, Variant.UNIQUE), epique, epique], UNE_HEURE)

    detail = await lire(client, "T5")

    assert detail.exemplaires == {Variant.STANDARD: 2, Variant.UNIQUE: 1}
    assert detail.possedee_par == 1


async def test_unique_seule(
    client: AsyncClient, session: AsyncSession, alice: User, cartes: dict[str, Card]
) -> None:
    epique = cartes["epique0"]
    await tirer(session, alice, [(epique, Variant.UNIQUE)], UNE_HEURE)

    detail = await lire(client, "T5")

    assert detail.exemplaires == {Variant.STANDARD: 0, Variant.UNIQUE: 1}


async def test_possedee_par_compte_les_joueurs_distincts(
    client: AsyncClient,
    session: AsyncSession,
    alice: User,
    bob: User,
    cartes: dict[str, Card],
) -> None:
    rare = cartes["rare"]
    # Alice en a 3, Bob 1 : 2 joueurs, pas 4.
    await tirer(session, alice, [rare, rare, rare], UNE_HEURE)
    await tirer(session, bob, [rare], UNE_HEURE)

    detail = await lire(client, "T3")

    assert detail.possedee_par == 2
    # Les exemplaires restent ceux du joueur connecté.
    assert detail.exemplaires[Variant.STANDARD] == 3


async def test_possedee_par_un_autre_joueur_seulement(
    client: AsyncClient,
    session: AsyncSession,
    alice: User,
    bob: User,
    cartes: dict[str, Card],
) -> None:
    epique = cartes["epique0"]
    # Bob a l'unique et un standard ; Alice n'a rien.
    await tirer(session, bob, [(epique, Variant.UNIQUE), epique], UNE_HEURE)

    detail = await lire(client, "T5")

    assert detail.exemplaires == {Variant.STANDARD: 0, Variant.UNIQUE: 0}
    assert detail.possedee_par == 1


async def test_l_unique_d_un_autre_joueur_ne_compte_pas_pour_moi(
    client: AsyncClient,
    session: AsyncSession,
    alice: User,
    bob: User,
    cartes: dict[str, Card],
) -> None:
    epique = cartes["epique0"]
    await tirer(session, bob, [(epique, Variant.UNIQUE)], UNE_HEURE)
    await tirer(session, alice, [epique], UNE_HEURE)

    detail = await lire(client, "T5")

    assert detail.exemplaires == {Variant.STANDARD: 1, Variant.UNIQUE: 0}
    assert detail.possedee_par == 2


async def test_les_autres_cartes_ne_comptent_pas(
    client: AsyncClient,
    session: AsyncSession,
    alice: User,
    bob: User,
    cartes: dict[str, Card],
) -> None:
    # Des exemplaires de rare2 (T4), chez les deux joueurs : rien ne doit fuir sur rare (T3).
    rare2 = cartes["rare2"]
    await tirer(session, alice, [rare2, rare2], UNE_HEURE)
    await tirer(session, bob, [rare2], UNE_HEURE)

    detail = await lire(client, "T3")

    assert detail.exemplaires == {Variant.STANDARD: 0, Variant.UNIQUE: 0}
    assert detail.possedee_par == 0


async def test_meme_reponse_pour_toutes_les_cartes_du_catalogue(
    client: AsyncClient, alice: User, cartes: dict[str, Card]
) -> None:
    # Chaque carte de la fixture se retrouve par son numéro, avec ses propres données.
    for carte in cartes.values():
        detail = await lire(client, carte.number)
        assert detail.card_id == carte.id
        assert detail.name == carte.name
        assert detail.rarity == carte.rarity
        assert detail.image_large == carte.image_large


# --- Artiste ----------------------------------------------------------------------------------


async def test_carte_avec_artiste(
    client: AsyncClient, session: AsyncSession, alice: User, cartes: dict[str, Card]
) -> None:
    liens = [
        {"network": "instagram", "url": "https://example.com/insta"},
        {"network": "twitter", "url": "https://example.com/tw"},
    ]
    await ajouter_artiste(session, cartes["epique0"], "Dessinatrice", "Sa bio.", liens)

    detail = await lire(client, "T5")

    assert detail.artist is not None
    assert detail.artist.name == "Dessinatrice"
    assert detail.artist.bio == "Sa bio."
    # Les liens gardent leur ordre.
    assert detail.artist.links == liens


async def test_artiste_sans_bio_ni_lien(
    client: AsyncClient, session: AsyncSession, alice: User, cartes: dict[str, Card]
) -> None:
    await ajouter_artiste(session, cartes["epique0"], "Discret", None, [])

    reponse = await client.get(url("T5"))

    assert reponse.json()["artist"] == {"name": "Discret", "bio": None, "links": []}


async def test_l_artiste_d_une_carte_ne_deborde_pas_sur_les_autres(
    client: AsyncClient, session: AsyncSession, alice: User, cartes: dict[str, Card]
) -> None:
    await ajouter_artiste(session, cartes["epique0"], "Dessinatrice", None, [])

    # epique1 (T6) n'a pas d'artiste : la jointure externe ne doit pas lui en donner un.
    detail = await lire(client, "T6")

    assert detail.artist is None
