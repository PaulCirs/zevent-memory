"""Tests de POST /api/boosters/open (app.routes.boosters).

Deux familles :
- les tests ordinaires, dans la transaction annulée du test (fixture `client`) ;
- les tests de concurrence, qui ont besoin de VRAIES transactions commitées : un verrou
  (FOR UPDATE) ne bloque qu'une autre transaction. Leurs données sont commitées, puis
  supprimées à la fin du test (fixture `base_commitee`).
"""

import asyncio
import random
from collections import defaultdict
from collections.abc import AsyncIterator
from datetime import datetime, timedelta

import pytest
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_engine, get_sessionmaker
from app.main import app
from app.models import BoosterOpening, BoosterType, Card, CardCopy, Rarity, User, Variant
from app.regles import REGLES, TAILLE_BOOSTER, Regles, TypeBooster
from app.routes.boosters import get_regles, get_rng
from app.tirage import tirer_booster

pytestmark = pytest.mark.anyio

URL = "/api/boosters/open"
MOT_DE_PASSE = "un mot de passe long"

# Un petit jeu de cartes, juste assez grand pour les vraies règles (5 classiques au moins,
# 2 rares, 2 épiques) et pour un booster de 5 épiques.
JEU = {Rarity.COMMON: 6, Rarity.SPE: 2, Rarity.RARE: 3, Rarity.EPIC: 5}


def creer_jeu(prefixe: str = "test") -> list[Card]:
    cartes = []
    position = 0
    for rarete, nombre in JEU.items():
        for i in range(nombre):
            position += 1
            cartes.append(
                Card(
                    external_id=f"{prefixe}-{rarete}-{i}",
                    number=f"{prefixe}-{position}",
                    name=f"{rarete} {i}",
                    rarity=rarete,
                    image_large=f"large/{position}.webp",
                    image_thumb=f"thumb/{position}.webp",
                    position=position,
                )
            )
    return cartes


def regles_un_seul_type(definition: TypeBooster, type_booster: BoosterType) -> Regles:
    return Regles(
        stock_depart=REGLES.stock_depart,
        stock_max=REGLES.stock_max,
        duree_recharge=REGLES.duree_recharge,
        types_booster={type_booster: definition},
    )


# Chaque booster = les 5 épiques du jeu (dans un ordre quelconque) : pour tester la
# variante unique sans attendre qu'une épique tombe (1 % des 5e cartes).
REGLES_EPIQUES = regles_un_seul_type(
    TypeBooster(1.0, ({Rarity.EPIC: 1.0},) * TAILLE_BOOSTER), BoosterType.NORMAL
)
REGLES_GOLDEN = regles_un_seul_type(
    TypeBooster(1.0, REGLES.types_booster[BoosterType.GOLDEN].emplacements), BoosterType.GOLDEN
)


def forcer_regles(regles: Regles) -> None:
    # Annulé à la fin du test par la fixture client (dependency_overrides.clear()).
    app.dependency_overrides[get_regles] = lambda: regles


def forcer_graine(graine: int) -> None:
    app.dependency_overrides[get_rng] = lambda: random.Random(graine)


# --- Fixtures et aides (transaction annulée) ------------------------------------------------


@pytest.fixture
async def cartes(session: AsyncSession) -> list[Card]:
    jeu = creer_jeu()
    session.add_all(jeu)
    await session.flush()
    return jeu


async def inscrire(client: AsyncClient, session: AsyncSession, pseudo: str) -> User:
    """Inscrit `pseudo` : le client est désormais connecté avec ce compte."""
    reponse = await client.post(
        "/api/inscription", json={"username": pseudo, "password": MOT_DE_PASSE}
    )
    assert reponse.status_code == 201
    user = await session.scalar(select(User).where(User.username == pseudo))
    assert user is not None
    return user


@pytest.fixture
async def alice(client: AsyncClient, session: AsyncSession, cartes: list[Card]) -> User:
    return await inscrire(client, session, "alice")


async def maintenant(session: AsyncSession) -> datetime:
    # now() = début de la transaction : le test et la route partagent la même, donc le
    # même instant.
    valeur: datetime | None = await session.scalar(select(func.now()))
    assert valeur is not None
    return valeur


async def fixer_stock(session: AsyncSession, user: User, nombre: int, il_y_a: timedelta) -> None:
    await session.execute(
        update(User)
        .where(User.id == user.id)
        .values(booster_stock=nombre, booster_stock_at=func.now() - il_y_a)
    )


async def relire(session: AsyncSession, user: User) -> User:
    # populate_existing : relit vraiment la base, au lieu de rendre l'objet en mémoire.
    relu = await session.scalar(
        select(User).where(User.id == user.id).execution_options(populate_existing=True)
    )
    assert relu is not None
    return relu


async def exemplaires(session: AsyncSession, user: User) -> list[CardCopy]:
    return list(
        await session.scalars(
            select(CardCopy).where(CardCopy.owner_id == user.id).order_by(CardCopy.id)
        )
    )


# --- Accès ----------------------------------------------------------------------------------


async def test_sans_connexion_repond_401(client: AsyncClient) -> None:
    reponse = await client.post(URL)
    assert reponse.status_code == 401


# --- Le booster renvoyé ---------------------------------------------------------------------


async def test_renvoie_5_cartes_dans_l_ordre_de_revelation(
    client: AsyncClient, alice: User, cartes: list[Card]
) -> None:
    reponse = await client.post(URL)

    assert reponse.status_code == 200
    corps = reponse.json()
    assert corps["type_booster"] in {t.value for t in BoosterType}
    assert [c["position"] for c in corps["cartes"]] == [1, 2, 3, 4, 5]
    # Chaque carte renvoyée porte les informations de la base.
    par_id = {c.id: c for c in cartes}
    for carte in corps["cartes"]:
        en_base = par_id[carte["card_id"]]
        assert carte["number"] == en_base.number
        assert carte["name"] == en_base.name
        assert carte["rarity"] == en_base.rarity.value
        assert carte["image_large"] == en_base.image_large
        assert carte["image_thumb"] == en_base.image_thumb
    # Pas de doublon dans un booster.
    assert len({c["card_id"] for c in corps["cartes"]}) == TAILLE_BOOSTER


async def test_le_tirage_est_celui_de_tirer_booster(
    client: AsyncClient, alice: User, cartes: list[Card]
) -> None:
    # Avec la même graine, la route tire exactement le booster que tirer_booster tire sur
    # les cartes de la base groupées par rareté, dans l'ordre de `position`.
    forcer_graine(42)
    par_rarete: defaultdict[Rarity, list[Card]] = defaultdict(list)
    for carte in sorted(cartes, key=lambda c: c.position):
        par_rarete[carte.rarity].append(carte)
    attendu = tirer_booster(random.Random(42), par_rarete)

    corps = (await client.post(URL)).json()

    assert corps["type_booster"] == attendu.type_booster.value
    assert [c["card_id"] for c in corps["cartes"]] == [c.id for c in attendu.cartes]


async def test_la_meme_graine_donne_le_meme_booster(client: AsyncClient, alice: User) -> None:
    forcer_graine(7)
    premier = (await client.post(URL)).json()["cartes"]
    second = (await client.post(URL)).json()["cartes"]
    assert [c["card_id"] for c in premier] == [c["card_id"] for c in second]


async def test_un_golden_est_annonce_et_enregistre(
    client: AsyncClient, session: AsyncSession, alice: User
) -> None:
    forcer_regles(REGLES_GOLDEN)

    corps = (await client.post(URL)).json()

    assert corps["type_booster"] == "golden"
    ouverture = await session.scalar(
        select(BoosterOpening).where(BoosterOpening.user_id == alice.id)
    )
    assert ouverture is not None
    assert ouverture.booster_type == BoosterType.GOLDEN


# --- Ce qui est enregistré ------------------------------------------------------------------


async def test_enregistre_l_ouverture_et_ses_5_exemplaires(
    client: AsyncClient, session: AsyncSession, alice: User
) -> None:
    corps = (await client.post(URL)).json()

    ouvertures = list(
        await session.scalars(select(BoosterOpening).where(BoosterOpening.user_id == alice.id))
    )
    assert len(ouvertures) == 1
    assert ouvertures[0].booster_type == corps["type_booster"]

    copies = await exemplaires(session, alice)
    assert len(copies) == TAILLE_BOOSTER
    assert all(c.opening_id == ouvertures[0].id for c in copies)
    # Chaque exemplaire est à la position où la réponse l'annonce, avec la même variante.
    en_base = {c.position: (c.card_id, c.variant) for c in copies}
    annonce = {c["position"]: (c["card_id"], c["variant"]) for c in corps["cartes"]}
    assert en_base == annonce


async def test_n_ouvre_que_pour_le_joueur_connecte(
    client: AsyncClient, session: AsyncSession, cartes: list[Card]
) -> None:
    bob = await inscrire(client, session, "bob")
    alice = await inscrire(client, session, "alice")  # le client est maintenant Alice

    await client.post(URL)

    assert len(await exemplaires(session, alice)) == TAILLE_BOOSTER
    assert await exemplaires(session, bob) == []
    assert (await relire(session, bob)).booster_stock == REGLES.stock_depart


# --- Le stock -------------------------------------------------------------------------------


async def test_une_ouverture_retire_un_booster(
    client: AsyncClient, session: AsyncSession, alice: User
) -> None:
    await fixer_stock(session, alice, 10, il_y_a=timedelta(minutes=15))

    corps = (await client.post(URL)).json()

    assert corps["stock"] == 9
    relu = await relire(session, alice)
    assert relu.booster_stock == 9
    # L'heure de référence ne bouge pas : la recharge entamée (15 min) continue.
    assert relu.booster_stock_at == await maintenant(session) - timedelta(minutes=15)
    attendu = await maintenant(session) + timedelta(minutes=45)
    assert datetime.fromisoformat(corps["prochaine_recharge"]) == attendu


async def test_sans_booster_repond_409_et_n_ecrit_rien(
    client: AsyncClient, session: AsyncSession, alice: User
) -> None:
    await fixer_stock(session, alice, 0, il_y_a=timedelta(minutes=15))

    reponse = await client.post(URL)

    assert reponse.status_code == 409
    assert await exemplaires(session, alice) == []
    nb_ouvertures = await session.scalar(
        select(func.count()).select_from(BoosterOpening).where(BoosterOpening.user_id == alice.id)
    )
    assert nb_ouvertures == 0
    assert (await relire(session, alice)).booster_stock == 0


async def test_le_dernier_booster_puis_409(
    client: AsyncClient, session: AsyncSession, alice: User
) -> None:
    await fixer_stock(session, alice, 1, il_y_a=timedelta(minutes=15))

    premiere = await client.post(URL)
    seconde = await client.post(URL)

    assert premiere.status_code == 200
    assert premiere.json()["stock"] == 0
    assert seconde.status_code == 409


async def test_les_recharges_sont_comptees_avant_d_ouvrir(
    client: AsyncClient, session: AsyncSession, alice: User
) -> None:
    # 0 booster enregistré il y a 2 h 10 : 2 recharges, donc l'ouverture passe.
    await fixer_stock(session, alice, 0, il_y_a=timedelta(hours=2, minutes=10))

    reponse = await client.post(URL)

    assert reponse.status_code == 200
    assert reponse.json()["stock"] == 1
    relu = await relire(session, alice)
    assert relu.booster_stock == 1
    # L'heure de référence avance de 2 h tout juste : les 10 min entamées sont gardées.
    assert relu.booster_stock_at == await maintenant(session) - timedelta(minutes=10)


async def test_ouvrir_un_stock_plein_relance_la_recharge(
    client: AsyncClient, session: AsyncSession, alice: User
) -> None:
    # Plein depuis 3 jours : rien ne s'est accumulé au-delà de 48. Après l'ouverture, la
    # prochaine recharge arrive dans 1 h tout juste.
    await fixer_stock(session, alice, REGLES.stock_max, il_y_a=timedelta(days=3))

    corps = (await client.post(URL)).json()

    assert corps["stock"] == REGLES.stock_max - 1
    relu = await relire(session, alice)
    assert relu.booster_stock == REGLES.stock_max - 1
    assert relu.booster_stock_at == await maintenant(session)
    attendu = await maintenant(session) + REGLES.duree_recharge
    assert datetime.fromisoformat(corps["prochaine_recharge"]) == attendu


# --- Variante unique et badge « Nouvelle ! » ------------------------------------------------


async def test_le_premier_a_tirer_une_epique_l_obtient_en_unique(
    client: AsyncClient, session: AsyncSession, alice: User
) -> None:
    forcer_regles(REGLES_EPIQUES)

    corps_alice = (await client.post(URL)).json()
    bob = await inscrire(client, session, "bob")
    corps_bob = (await client.post(URL)).json()

    # Alice tire les 5 épiques en premier : toutes uniques. Bob tire les mêmes : standard.
    assert {c["variant"] for c in corps_alice["cartes"]} == {"unique"}
    assert {c["variant"] for c in corps_bob["cartes"]} == {"standard"}
    assert {c.variant for c in await exemplaires(session, alice)} == {Variant.UNIQUE}
    assert {c.variant for c in await exemplaires(session, bob)} == {Variant.STANDARD}


async def test_une_seule_unique_par_epique_meme_pour_le_meme_joueur(
    client: AsyncClient, session: AsyncSession, alice: User
) -> None:
    forcer_regles(REGLES_EPIQUES)

    await client.post(URL)
    corps = (await client.post(URL)).json()

    assert {c["variant"] for c in corps["cartes"]} == {"standard"}
    nb_uniques = await session.scalar(
        select(func.count()).select_from(CardCopy).where(CardCopy.variant == Variant.UNIQUE)
    )
    assert nb_uniques == JEU[Rarity.EPIC]


async def test_les_autres_raretes_ne_sont_jamais_uniques(
    client: AsyncClient, session: AsyncSession, alice: User
) -> None:
    # Booster de 5 classiques : aucune n'est unique, même tirée pour la première fois.
    forcer_regles(
        regles_un_seul_type(
            TypeBooster(1.0, ({Rarity.COMMON: 1.0},) * TAILLE_BOOSTER), BoosterType.NORMAL
        )
    )

    corps = (await client.post(URL)).json()

    assert {c["variant"] for c in corps["cartes"]} == {"standard"}


async def test_une_carte_deja_possedee_n_est_plus_nouvelle(
    client: AsyncClient, session: AsyncSession, alice: User
) -> None:
    # Les 5 épiques à chaque booster : nouvelles la 1re fois, plus la 2e.
    forcer_regles(REGLES_EPIQUES)

    premier = (await client.post(URL)).json()
    second = (await client.post(URL)).json()

    assert all(c["nouvelle"] for c in premier["cartes"])
    assert not any(c["nouvelle"] for c in second["cartes"])


async def test_nouvelle_ne_regarde_que_la_collection_du_joueur(
    client: AsyncClient, session: AsyncSession, alice: User
) -> None:
    # Alice possède déjà les épiques : pour Bob, elles restent nouvelles.
    forcer_regles(REGLES_EPIQUES)
    await client.post(URL)
    await inscrire(client, session, "bob")

    corps = (await client.post(URL)).json()

    assert all(c["nouvelle"] for c in corps["cartes"])


# --- Mise en place incomplète ---------------------------------------------------------------


async def test_sans_cartes_en_base_l_ouverture_echoue_sans_rien_retirer(
    client: AsyncClient, session: AsyncSession
) -> None:
    # Cartes pas importées : erreur serveur (500 en production). Le client de test fait
    # remonter l'exception au lieu de répondre 500.
    alice = await inscrire(client, session, "alice")
    with pytest.raises(ValueError):
        await client.post(URL)
    # Avant tout COMMIT : le stock n'a pas bougé.
    assert (await relire(session, alice)).booster_stock == REGLES.stock_depart


# --- Concurrence (transactions réellement commitées) ----------------------------------------

PREFIXE_CONCURRENCE = "concurrence"


@pytest.fixture
async def base_commitee(base_de_test: None) -> AsyncIterator[AsyncClient]:
    """Client qui utilise les VRAIES sessions de l'appli (une transaction par requête).

    Les cartes et les joueurs créés sont commités pour de bon, puis supprimés à la fin.
    (La base de test est de toute façon recréée au lancement suivant de pytest.)
    """
    async with get_sessionmaker()() as session:
        session.add_all(creer_jeu(PREFIXE_CONCURRENCE))
        await session.commit()
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
            yield c
    finally:
        app.dependency_overrides.clear()
        async with get_sessionmaker()() as session:
            # Supprimer les joueurs supprime aussi leurs sessions, ouvertures et exemplaires
            # (ON DELETE CASCADE) ; les cartes ne sont plus référencées ensuite.
            await session.execute(delete(User).where(User.username.startswith(PREFIXE_CONCURRENCE)))
            await session.execute(
                delete(Card).where(Card.external_id.startswith(PREFIXE_CONCURRENCE))
            )
            await session.commit()
        # Même raison que la fixture nouvelle_transaction : une boucle d'événements par test.
        await get_engine().dispose()


async def inscrire_commite(client: AsyncClient, pseudo: str, stock: int | None = None) -> int:
    """Inscrit un joueur (commité). Lui donne `stock` boosters si précisé. Renvoie son id."""
    reponse = await client.post(
        "/api/inscription", json={"username": pseudo, "password": MOT_DE_PASSE}
    )
    assert reponse.status_code == 201
    async with get_sessionmaker()() as session:
        user_id = await session.scalar(select(User.id).where(User.username == pseudo))
        assert user_id is not None
        if stock is not None:
            await session.execute(
                update(User)
                .where(User.id == user_id)
                .values(booster_stock=stock, booster_stock_at=func.now())
            )
            await session.commit()
    return user_id


async def etat_commite(user_id: int) -> tuple[int, int]:
    """(stock enregistré, nombre d'exemplaires) d'un joueur, lus dans une transaction neuve."""
    async with get_sessionmaker()() as session:
        stock = await session.scalar(select(User.booster_stock).where(User.id == user_id))
        nb = await session.scalar(
            select(func.count()).select_from(CardCopy).where(CardCopy.owner_id == user_id)
        )
        assert stock is not None
        assert nb is not None
        return stock, nb


async def test_deux_ouvertures_simultanees_avec_un_seul_booster(
    base_commitee: AsyncClient,
) -> None:
    user_id = await inscrire_commite(base_commitee, f"{PREFIXE_CONCURRENCE}_a", stock=1)

    # asyncio.gather lance les deux requêtes en même temps. Chacune a sa propre connexion
    # et sa propre transaction : la seconde attend le verrou de la première.
    reponses = await asyncio.gather(base_commitee.post(URL), base_commitee.post(URL))

    assert sorted(r.status_code for r in reponses) == [200, 409]
    assert await etat_commite(user_id) == (0, TAILLE_BOOSTER)


async def test_dix_ouvertures_simultanees_avec_trois_boosters(
    base_commitee: AsyncClient,
) -> None:
    # Plus parlant que 2 requêtes : sans verrou, les 10 liraient « 3 boosters » avant que
    # la première n'ait enregistré quoi que ce soit, et bien plus de 3 passeraient.
    user_id = await inscrire_commite(base_commitee, f"{PREFIXE_CONCURRENCE}_b", stock=3)

    reponses = await asyncio.gather(*(base_commitee.post(URL) for _ in range(10)))

    codes = sorted(r.status_code for r in reponses)
    assert codes == [200] * 3 + [409] * 7
    assert await etat_commite(user_id) == (0, 3 * TAILLE_BOOSTER)


async def test_deux_joueurs_tirent_les_memes_epiques_en_meme_temps(
    base_commitee: AsyncClient,
) -> None:
    # Chaque booster = les 5 mêmes épiques. Les deux transactions se chevauchent : le second
    # joueur tente ses uniques pendant que la transaction du premier est encore ouverte, et
    # PostgreSQL le fait attendre (ON CONFLICT) jusqu'au COMMIT du premier avant de trancher.
    # Limite : le chevauchement est court, ce test ne provoquerait pas un interblocage (voir
    # le tri des uniques dans _enregistrer_exemplaires, justifié par raisonnement).
    forcer_regles(REGLES_EPIQUES)
    # Un client (donc un cookie) par joueur.
    transport = ASGITransport(app=app)
    async with (
        AsyncClient(transport=transport, base_url="http://test") as client_a,
        AsyncClient(transport=transport, base_url="http://test") as client_b,
    ):
        await inscrire_commite(client_a, f"{PREFIXE_CONCURRENCE}_c")
        await inscrire_commite(client_b, f"{PREFIXE_CONCURRENCE}_d")

        reponses = await asyncio.gather(client_a.post(URL), client_b.post(URL))

    assert [r.status_code for r in reponses] == [200, 200]
    async with get_sessionmaker()() as session:
        uniques = list(
            await session.scalars(
                select(CardCopy.card_id).where(CardCopy.variant == Variant.UNIQUE)
            )
        )
    # Exactement une unique par épique, réparties entre les deux joueurs d'une manière ou
    # d'une autre.
    assert len(uniques) == JEU[Rarity.EPIC]
    assert len(set(uniques)) == JEU[Rarity.EPIC]
    annoncees = [c for r in reponses for c in r.json()["cartes"] if c["variant"] == "unique"]
    assert len(annoncees) == JEU[Rarity.EPIC]
