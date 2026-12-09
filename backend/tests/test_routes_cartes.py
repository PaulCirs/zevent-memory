"""Tests de GET /api/cartes/dernieres et GET /api/cartes/chances (app.routes.cartes)."""

from datetime import datetime, timedelta

import pytest
from httpx2 import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.main import app
from app.models import BoosterOpening, BoosterType, Card, CardCopy, Rarity, User, Variant
from app.regles import CINQUIEME_CARTE, REGLES, TAILLE_BOOSTER, Regles, TypeBooster
from app.routes.boosters import get_regles
from app.routes.cartes import NOMBRE_DERNIERES

pytestmark = pytest.mark.anyio

URL = "/api/cartes/dernieres"
URL_CHANCES = "/api/cartes/chances"


# --- Fixtures et aides ----------------------------------------------------------------------


@pytest.fixture
async def cartes(session: AsyncSession) -> dict[str, Card]:
    """Une carte par nom : commune, spe, rare, rare2, et 5 épiques (epique0 à epique4)."""
    raretes = {
        "commune": Rarity.COMMON,
        "spe": Rarity.SPE,
        "rare": Rarity.RARE,
        "rare2": Rarity.RARE,
    } | {f"epique{i}": Rarity.EPIC for i in range(TAILLE_BOOSTER)}
    jeu = {
        nom: Card(
            external_id=f"test-{nom}",
            number=f"T{position}",
            name=f"Carte {nom}",
            rarity=rarete,
            image_large=f"large/{nom}.webp",
            image_thumb=f"thumb/{nom}.webp",
            position=position,
        )
        for position, (nom, rarete) in enumerate(raretes.items(), start=1)
    }
    session.add_all(jeu.values())
    await session.flush()
    return jeu


@pytest.fixture
async def alice(client: AsyncClient, session: AsyncSession, cartes: dict[str, Card]) -> User:
    """Alice (avec une majuscule) vient de s'inscrire : le client est connecté avec elle."""
    reponse = await client.post(
        "/api/inscription", json={"username": "Alice", "password": "un mot de passe long"}
    )
    assert reponse.status_code == 201
    user = await session.scalar(select(User).where(User.username == "Alice"))
    assert user is not None
    return user


@pytest.fixture
async def bob(session: AsyncSession) -> User:
    """Un autre joueur, jamais connecté (pas besoin de vrai mot de passe)."""
    user = User(username="bob", password_hash="inutilisé")
    session.add(user)
    await session.flush()
    return user


async def maintenant(session: AsyncSession) -> datetime:
    # now() = début de la transaction du test, que la route partage.
    valeur: datetime | None = await session.scalar(select(func.now()))
    assert valeur is not None
    return valeur


async def tirer(
    session: AsyncSession,
    joueur: User,
    cartes: list[Card | tuple[Card, Variant]],
    il_y_a: timedelta,
) -> BoosterOpening:
    """Enregistre un booster de `joueur` ouvert il y a `il_y_a`, sans passer par la route.

    Les cartes prennent les positions 1, 2, 3… dans l'ordre donné. Une carte seule est
    standard ; (carte, Variant.UNIQUE) donne un exemplaire unique.
    """
    quand = await maintenant(session) - il_y_a
    ouverture = BoosterOpening(user_id=joueur.id, booster_type=BoosterType.NORMAL, opened_at=quand)
    session.add(ouverture)
    await session.flush()  # pour connaître ouverture.id
    for position, element in enumerate(cartes, start=1):
        carte, variante = element if isinstance(element, tuple) else (element, Variant.STANDARD)
        session.add(
            CardCopy(
                card_id=carte.id,
                owner_id=joueur.id,
                opening_id=ouverture.id,
                position=position,
                variant=variante,
                obtained_at=quand,
            )
        )
    await session.flush()
    return ouverture


async def noms(client: AsyncClient) -> list[str]:
    """Les noms des cartes renvoyées, dans l'ordre de la réponse."""
    reponse = await client.get(URL)
    assert reponse.status_code == 200
    return [carte["name"] for carte in reponse.json()]


# --- Tests ----------------------------------------------------------------------------------


async def test_sans_connexion_repond_401(client: AsyncClient) -> None:
    reponse = await client.get(URL)
    assert reponse.status_code == 401


async def test_liste_vide_quand_personne_n_a_rien_tire(client: AsyncClient, alice: User) -> None:
    reponse = await client.get(URL)

    assert reponse.status_code == 200
    assert reponse.json() == []


async def test_liste_vide_quand_il_n_y_a_que_des_petites_cartes(
    client: AsyncClient, session: AsyncSession, alice: User, cartes: dict[str, Card]
) -> None:
    await tirer(session, alice, [cartes["commune"], cartes["spe"]], il_y_a=timedelta(0))

    assert await noms(client) == []


async def test_ne_garde_que_les_rares_et_les_epiques(
    client: AsyncClient, session: AsyncSession, alice: User, cartes: dict[str, Card]
) -> None:
    await tirer(
        session,
        alice,
        [cartes["commune"], cartes["spe"], cartes["rare"], cartes["epique0"]],
        il_y_a=timedelta(0),
    )

    # Les SPE restent exclues, bien que plus rares que les rares (choix validé).
    assert await noms(client) == ["Carte epique0", "Carte rare"]


async def test_renvoie_tous_les_champs(
    client: AsyncClient, session: AsyncSession, alice: User, cartes: dict[str, Card]
) -> None:
    await tirer(session, alice, [cartes["rare"]], il_y_a=timedelta(minutes=5))
    rare = cartes["rare"]

    reponse = await client.get(URL)

    [carte] = reponse.json()
    # La date est comparée à part : on vérifie sa valeur, pas sa mise en forme.
    obtained_at = carte.pop("obtained_at")
    assert carte == {
        "card_id": rare.id,
        "number": rare.number,
        "name": rare.name,
        "rarity": "RARE",
        "variant": "standard",
        "image_thumb": "thumb/rare.webp",
        # La casse choisie à l'inscription, pas une version en minuscules.
        "username": "Alice",
    }
    attendu = await maintenant(session) - timedelta(minutes=5)
    assert datetime.fromisoformat(obtained_at) == attendu


async def test_la_date_porte_son_fuseau_horaire(
    client: AsyncClient, session: AsyncSession, alice: User, cartes: dict[str, Card]
) -> None:
    # Sans fuseau, le navigateur la lirait en heure locale du joueur.
    await tirer(session, alice, [cartes["rare"]], il_y_a=timedelta(0))

    [carte] = (await client.get(URL)).json()

    assert datetime.fromisoformat(carte["obtained_at"]).tzinfo is not None


async def test_signale_la_variante_unique(
    client: AsyncClient, session: AsyncSession, alice: User, cartes: dict[str, Card]
) -> None:
    await tirer(
        session,
        alice,
        [cartes["epique1"], (cartes["epique0"], Variant.UNIQUE)],
        il_y_a=timedelta(0),
    )

    reponse = await client.get(URL)

    variantes = {carte["name"]: carte["variant"] for carte in reponse.json()}
    assert variantes == {"Carte epique0": "unique", "Carte epique1": "standard"}


async def test_montre_les_tirages_de_tous_les_joueurs(
    client: AsyncClient, session: AsyncSession, alice: User, bob: User, cartes: dict[str, Card]
) -> None:
    await tirer(session, bob, [cartes["epique0"]], il_y_a=timedelta(minutes=1))
    await tirer(session, alice, [cartes["rare"]], il_y_a=timedelta(minutes=2))

    reponse = await client.get(URL)

    # Alice est connectée, mais le tirage de Bob apparaît aussi (et en premier).
    pseudos = [carte["username"] for carte in reponse.json()]
    assert pseudos == ["bob", "Alice"]


async def test_la_plus_recente_d_abord(
    client: AsyncClient, session: AsyncSession, alice: User, cartes: dict[str, Card]
) -> None:
    # Enregistrées dans le désordre : l'ordre de la réponse ne doit rien à l'ordre d'insertion.
    await tirer(session, alice, [cartes["epique1"]], il_y_a=timedelta(hours=2))
    await tirer(session, alice, [cartes["rare"]], il_y_a=timedelta(minutes=1))
    await tirer(session, alice, [cartes["epique0"]], il_y_a=timedelta(days=3))
    await tirer(session, alice, [cartes["rare2"]], il_y_a=timedelta(minutes=30))

    assert await noms(client) == ["Carte rare", "Carte rare2", "Carte epique1", "Carte epique0"]


async def test_dans_un_booster_la_derniere_revelee_d_abord(
    client: AsyncClient, session: AsyncSession, alice: User, cartes: dict[str, Card]
) -> None:
    # Les cartes d'un booster ont toutes la même date : la position départage.
    await tirer(
        session,
        alice,
        [cartes["rare"], cartes["commune"], cartes["epique0"], cartes["rare2"]],
        il_y_a=timedelta(0),
    )

    assert await noms(client) == ["Carte rare2", "Carte epique0", "Carte rare"]


async def test_deux_boosters_de_meme_date_le_dernier_enregistre_d_abord(
    client: AsyncClient, session: AsyncSession, alice: User, bob: User, cartes: dict[str, Card]
) -> None:
    # Même date (même instant) : le booster enregistré en second passe devant.
    premier = await tirer(session, alice, [cartes["rare"]], il_y_a=timedelta(0))
    second = await tirer(session, bob, [cartes["epique0"]], il_y_a=timedelta(0))
    assert second.id > premier.id

    assert await noms(client) == ["Carte epique0", "Carte rare"]


async def test_limite_aux_plus_recentes(
    client: AsyncClient, session: AsyncSession, alice: User, cartes: dict[str, Card]
) -> None:
    # 2 tirages de plus que la limite, un par minute : la rare1 est la plus récente.
    for minutes in range(1, NOMBRE_DERNIERES + 3):
        await tirer(session, alice, [cartes["rare"]], il_y_a=timedelta(minutes=minutes))

    reponse = await client.get(URL)

    dates = [datetime.fromisoformat(carte["obtained_at"]) for carte in reponse.json()]
    assert len(dates) == NOMBRE_DERNIERES
    # Les 10 plus récentes, de 1 à 10 minutes : les 2 plus anciennes sont écartées.
    instant = await maintenant(session)
    assert dates == [instant - timedelta(minutes=m) for m in range(1, NOMBRE_DERNIERES + 1)]


async def test_la_limite_compte_seulement_les_grosses_cartes(
    client: AsyncClient, session: AsyncSession, alice: User, cartes: dict[str, Card]
) -> None:
    # Une vieille rare, puis beaucoup de communes plus récentes : elle reste dans la liste
    # (la limite s'applique APRÈS le filtre sur la rareté).
    await tirer(session, alice, [cartes["rare"]], il_y_a=timedelta(days=30))
    for minutes in range(1, NOMBRE_DERNIERES + 5):
        await tirer(session, alice, [cartes["commune"]], il_y_a=timedelta(minutes=minutes))

    assert await noms(client) == ["Carte rare"]


async def test_une_vraie_ouverture_apparait_dans_la_liste(
    client: AsyncClient, alice: User, cartes: dict[str, Card]
) -> None:
    # De bout en bout : un booster ouvert par la route d'ouverture, forcé à 5 épiques.
    que_des_epiques = Regles(
        stock_depart=REGLES.stock_depart,
        stock_max=REGLES.stock_max,
        duree_recharge=REGLES.duree_recharge,
        types_booster={
            BoosterType.NORMAL: TypeBooster(1.0, ({Rarity.EPIC: 1.0},) * TAILLE_BOOSTER)
        },
    )
    # Annulé à la fin du test par la fixture client (dependency_overrides.clear()).
    app.dependency_overrides[get_regles] = lambda: que_des_epiques
    ouverture = (await client.post("/api/boosters/open")).json()

    reponse = await client.get(URL)

    # Les 5 cartes du booster, de la dernière révélée à la première.
    attendu = [carte["card_id"] for carte in reversed(ouverture["cartes"])]
    assert [carte["card_id"] for carte in reponse.json()] == attendu
    # La 1re épique tirée au monde est forcément unique.
    assert {carte["variant"] for carte in reponse.json()} == {"unique"}


# --- GET /api/cartes/chances ----------------------------------------------------------------


def regles_normales(cinquieme: dict[Rarity, float]) -> Regles:
    """REGLES, avec une autre 5e carte pour le booster normal (le golden ne change pas)."""
    normal = REGLES.types_booster[BoosterType.NORMAL]
    return Regles(
        stock_depart=REGLES.stock_depart,
        stock_max=REGLES.stock_max,
        duree_recharge=REGLES.duree_recharge,
        types_booster={
            **REGLES.types_booster,
            BoosterType.NORMAL: TypeBooster(normal.chance, (*normal.emplacements[:-1], cinquieme)),
        },
    )


async def lire_chances(client: AsyncClient) -> dict[str, object]:
    reponse = await client.get(URL_CHANCES)
    assert reponse.status_code == 200
    corps: dict[str, object] = reponse.json()
    return corps


async def test_chances_sans_connexion_repond_401(client: AsyncClient) -> None:
    reponse = await client.get(URL_CHANCES)
    assert reponse.status_code == 401


async def test_chances_de_la_cinquieme_carte_des_regles(client: AsyncClient, alice: User) -> None:
    # Les vrais taux de regles.py, dans l'ordre des raretés : 74 / 5 / 20 / 1 %.
    corps = await lire_chances(client)
    assert corps["cinquieme_carte"] == [
        {"rarity": "COMMON", "chance": CINQUIEME_CARTE[Rarity.COMMON]},
        {"rarity": "SPE", "chance": CINQUIEME_CARTE[Rarity.SPE]},
        {"rarity": "RARE", "chance": CINQUIEME_CARTE[Rarity.RARE]},
        {"rarity": "EPIC", "chance": CINQUIEME_CARTE[Rarity.EPIC]},
    ]


async def test_les_chances_font_100_pourcent(client: AsyncClient, alice: User) -> None:
    corps = await lire_chances(client)
    assert isinstance(corps["cinquieme_carte"], list)
    assert sum(ligne["chance"] for ligne in corps["cinquieme_carte"]) == pytest.approx(1.0)


async def test_chances_suivent_les_regles_et_l_ordre_des_raretes(
    client: AsyncClient, alice: User
) -> None:
    # Taux écrits dans le désordre, et sans Spé : la réponse suit l'ordre de Rarity et
    # n'invente pas de ligne à 0 %.
    app.dependency_overrides[get_regles] = lambda: regles_normales(
        {Rarity.EPIC: 0.5, Rarity.COMMON: 0.3, Rarity.RARE: 0.2}
    )
    corps = await lire_chances(client)
    assert corps["cinquieme_carte"] == [
        {"rarity": "COMMON", "chance": 0.3},
        {"rarity": "RARE", "chance": 0.2},
        {"rarity": "EPIC", "chance": 0.5},
    ]


async def test_chances_ignorent_le_golden(client: AsyncClient, alice: User) -> None:
    # Le golden a sa propre 5e carte (85 % rare, 15 % épique) : elle n'est pas affichée.
    corps = await lire_chances(client)
    assert isinstance(corps["cinquieme_carte"], list)
    assert {ligne["rarity"] for ligne in corps["cinquieme_carte"]} == {
        "COMMON",
        "SPE",
        "RARE",
        "EPIC",
    }


async def test_aucune_epique_tiree(client: AsyncClient, alice: User) -> None:
    # Le jeu de test a 5 épiques, toutes encore à prendre.
    corps = await lire_chances(client)
    assert corps["epiques_non_tirees"] == 5
    assert corps["epiques_total"] == 5


async def test_sans_aucune_carte_en_base(client: AsyncClient, session: AsyncSession) -> None:
    # Base vide (pas d'import) : zéro partout, pas d'erreur.
    joueur = await client.post(
        "/api/inscription", json={"username": "Vide", "password": "un mot de passe long"}
    )
    assert joueur.status_code == 201
    corps = await lire_chances(client)
    assert corps["epiques_non_tirees"] == 0
    assert corps["epiques_total"] == 0


async def test_une_epique_tiree_n_est_plus_comptee(
    client: AsyncClient,
    session: AsyncSession,
    alice: User,
    bob: User,
    cartes: dict[str, Card],
) -> None:
    await tirer(session, bob, [(cartes["epique0"], Variant.UNIQUE)], timedelta(0))
    corps = await lire_chances(client)
    assert corps["epiques_non_tirees"] == 4
    assert corps["epiques_total"] == 5


async def test_une_epique_tiree_plusieurs_fois_compte_une_fois(
    client: AsyncClient,
    session: AsyncSession,
    alice: User,
    bob: User,
    cartes: dict[str, Card],
) -> None:
    # L'unique, puis deux standards de la même épique : une seule épique découverte.
    epique = cartes["epique1"]
    await tirer(session, bob, [(epique, Variant.UNIQUE)], timedelta(hours=2))
    await tirer(session, alice, [epique], timedelta(hours=1))
    await tirer(session, bob, [epique], timedelta(0))
    corps = await lire_chances(client)
    assert corps["epiques_non_tirees"] == 4


async def test_les_autres_raretes_ne_comptent_pas(
    client: AsyncClient,
    session: AsyncSession,
    alice: User,
    bob: User,
    cartes: dict[str, Card],
) -> None:
    await tirer(
        session,
        bob,
        [cartes["commune"], cartes["spe"], cartes["rare"], cartes["rare2"]],
        timedelta(0),
    )
    corps = await lire_chances(client)
    assert corps["epiques_non_tirees"] == 5
    assert corps["epiques_total"] == 5


async def test_toutes_les_epiques_tirees(
    client: AsyncClient,
    session: AsyncSession,
    alice: User,
    bob: User,
    cartes: dict[str, Card],
) -> None:
    epiques = [(cartes[f"epique{i}"], Variant.UNIQUE) for i in range(TAILLE_BOOSTER)]
    await tirer(session, bob, list(epiques), timedelta(0))
    corps = await lire_chances(client)
    assert corps["epiques_non_tirees"] == 0
    assert corps["epiques_total"] == 5


async def test_une_vraie_ouverture_fait_baisser_le_compteur(
    client: AsyncClient, alice: User, cartes: dict[str, Card]
) -> None:
    # De bout en bout : booster forcé à 5 épiques, ouvert par la route d'ouverture.
    app.dependency_overrides[get_regles] = lambda: Regles(
        stock_depart=REGLES.stock_depart,
        stock_max=REGLES.stock_max,
        duree_recharge=REGLES.duree_recharge,
        types_booster={
            BoosterType.NORMAL: TypeBooster(1.0, ({Rarity.EPIC: 1.0},) * TAILLE_BOOSTER)
        },
    )
    assert (await client.post("/api/boosters/open")).status_code == 200
    corps = await lire_chances(client)
    assert corps["epiques_non_tirees"] == 0
