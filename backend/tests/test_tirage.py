"""Tests du tirage des boosters (app.tirage).

Fonction pure : pas de base. Le hasard vient de `random.Random(graine)`, donc chaque test
donne toujours le même résultat (reproductible), sans être réglé sur une graine en
particulier : les tests de règles tournent sur des centaines de graines, et les tests
statistiques ont des marges de 5 écarts-types (un écart pareil par pur hasard : moins d'une
chance sur un million).
"""

import dataclasses
import math
import random
from collections import Counter
from collections.abc import Mapping, Sequence

import pytest

from app.models import BoosterType, Rarity
from app.regles import (
    CINQUIEME_CARTE,
    CINQUIEME_CARTE_GOLDEN,
    REGLES,
    TAILLE_BOOSTER,
    Regles,
    TypeBooster,
)
from app.tirage import Booster, tirer_booster, verifier_cartes

# Un faux jeu de cartes, avec le même nombre de cartes par rareté que le vrai cards.json.
# Une carte = un texte « RARETÉ-numéro » : on retrouve sa rareté sans base de données.
NOMBRE_PAR_RARETE = {Rarity.COMMON: 116, Rarity.SPE: 28, Rarity.RARE: 86, Rarity.EPIC: 25}


def paquet(nombres: Mapping[Rarity, int]) -> dict[Rarity, list[str]]:
    return {r: [f"{r}-{i}" for i in range(n)] for r, n in nombres.items()}


CARTES = paquet(NOMBRE_PAR_RARETE)


def rarete_de(carte: str) -> Rarity:
    return Rarity(carte.split("-")[0])


def regles_avec_un_seul_type(type_booster: BoosterType) -> Regles:
    """Les vraies règles, mais où chaque booster est de ce type (chance 100 %).

    Pour tester le golden sans attendre qu'il tombe une fois sur 500.
    """
    definition = dataclasses.replace(REGLES.types_booster[type_booster], chance=1.0)
    return dataclasses.replace(REGLES, types_booster={type_booster: definition})


REGLES_NORMAL = regles_avec_un_seul_type(BoosterType.NORMAL)
REGLES_GOLDEN = regles_avec_un_seul_type(BoosterType.GOLDEN)

GRAINES = range(1000)


def verifier_booster(booster: Booster[str], cartes: Mapping[Rarity, Sequence[str]]) -> None:
    """Les règles valables pour tout booster, quel que soit son type."""
    assert len(booster.cartes) == TAILLE_BOOSTER
    # Pas de doublon dans un booster.
    assert len(set(booster.cartes)) == TAILLE_BOOSTER
    # Chaque carte vient bien du jeu, et de la rareté qu'elle annonce.
    for carte in booster.cartes:
        assert carte in cartes[rarete_de(carte)]


def raretes(booster: Booster[str]) -> list[Rarity]:
    return [rarete_de(c) for c in booster.cartes]


# --- Règles, sur des centaines de graines ---------------------------------------------------


def test_regles_d_un_booster_normal() -> None:
    for graine in GRAINES:
        booster = tirer_booster(random.Random(graine), CARTES, REGLES_NORMAL)
        verifier_booster(booster, CARTES)
        assert booster.type_booster == BoosterType.NORMAL
        # Cartes 1 à 4 : classiques ; 5e : n'importe quelle rareté des taux.
        assert raretes(booster)[:4] == [Rarity.COMMON] * 4
        assert raretes(booster)[4] in CINQUIEME_CARTE


def test_regles_d_un_booster_golden() -> None:
    for graine in GRAINES:
        booster = tirer_booster(random.Random(graine), CARTES, REGLES_GOLDEN)
        verifier_booster(booster, CARTES)
        assert booster.type_booster == BoosterType.GOLDEN
        r = raretes(booster)
        # Cartes 1 à 3 classiques, 4e comme la 5e d'un normal, 5e : rare ou épique.
        assert r[:3] == [Rarity.COMMON] * 3
        assert r[3] in CINQUIEME_CARTE
        assert r[4] in (Rarity.RARE, Rarity.EPIC)


def test_regles_avec_les_vraies_regles() -> None:
    # Avec les deux types mélangés : chaque booster suit les règles de SON type.
    types_vus = Counter[BoosterType]()
    for graine in range(5000):
        booster = tirer_booster(random.Random(graine), CARTES)
        verifier_booster(booster, CARTES)
        types_vus[booster.type_booster] += 1
        nb_classiques = 4 if booster.type_booster == BoosterType.NORMAL else 3
        assert raretes(booster)[:nb_classiques] == [Rarity.COMMON] * nb_classiques
    # Sur 5000 boosters, environ 10 golden attendus : on vérifie qu'il en sort.
    assert types_vus[BoosterType.GOLDEN] > 0
    assert types_vus[BoosterType.NORMAL] > 4900


def test_la_5e_carte_d_un_golden_n_est_jamais_une_spe() -> None:
    # Déjà couvert par le test des règles du golden, mais c'est la règle la plus facile à
    # casser en touchant aux taux : elle a son propre test, sur plus de graines.
    for graine in range(5000):
        booster = tirer_booster(random.Random(graine), CARTES, REGLES_GOLDEN)
        assert rarete_de(booster.cartes[4]) != Rarity.SPE


# --- Reproductibilité -----------------------------------------------------------------------


def test_la_meme_graine_donne_le_meme_booster() -> None:
    for graine in range(100):
        premier = tirer_booster(random.Random(graine), CARTES)
        second = tirer_booster(random.Random(graine), CARTES)
        assert premier == second


def test_des_graines_differentes_donnent_des_boosters_differents() -> None:
    boosters = {tirer_booster(random.Random(graine), CARTES).cartes for graine in range(100)}
    # Deux boosters identiques sur 100 seraient très improbables (≈ 10⁻⁵ de chance).
    assert len(boosters) == 100


def test_le_tirage_ne_modifie_pas_le_jeu_de_cartes() -> None:
    cartes = paquet(NOMBRE_PAR_RARETE)
    tirer_booster(random.Random(0), cartes)
    assert cartes == CARTES


# --- Jeux de cartes à la limite ---------------------------------------------------------------

# Juste assez de cartes. Classiques : 5, car un booster normal en donne 4, plus la 5e carte
# qui est classique 74 fois sur 100. Spé : 1. Rares et épiques : 2, car un golden peut en
# donner une en 4e ET en 5e carte.
TOUT_JUSTE = {Rarity.COMMON: 5, Rarity.SPE: 1, Rarity.RARE: 2, Rarity.EPIC: 2}


def test_juste_assez_de_cartes_pour_un_booster_normal() -> None:
    cartes = paquet(TOUT_JUSTE)
    cinq_classiques = 0
    for graine in GRAINES:
        booster = tirer_booster(random.Random(graine), cartes, REGLES_NORMAL)
        verifier_booster(booster, cartes)
        if raretes(booster) == [Rarity.COMMON] * 5:
            # Les 5 seules classiques sortent toutes, dans un ordre quelconque.
            assert sorted(booster.cartes) == sorted(cartes[Rarity.COMMON])
            cinq_classiques += 1
    # Le cas limite s'est bien produit (≈ 740 fois sur 1000).
    assert cinq_classiques > 0


def test_juste_assez_de_cartes_pour_un_booster_golden() -> None:
    cartes = paquet(TOUT_JUSTE)
    deux_rares = 0
    for graine in GRAINES:
        booster = tirer_booster(random.Random(graine), cartes, REGLES_GOLDEN)
        verifier_booster(booster, cartes)
        if raretes(booster)[3:] == [Rarity.RARE] * 2:
            deux_rares += 1
    # Le cas limite (les 2 seules rares dans le même booster) s'est produit (≈ 170 fois).
    assert deux_rares > 0


def test_toutes_les_cartes_restantes_ont_leur_chance() -> None:
    # Un booster de 5 classiques, tiré parmi 6 : à chaque fois, une seule reste dehors, et
    # chacune devrait rester dehors 1 fois sur 6. Le « sans doublon » ne doit favoriser
    # aucune carte (ni la première de la liste, ni la dernière).
    cinq_classiques = TypeBooster(1.0, ({Rarity.COMMON: 1.0},) * TAILLE_BOOSTER)
    regles = dataclasses.replace(REGLES, types_booster={BoosterType.NORMAL: cinq_classiques})
    cartes = paquet({Rarity.COMMON: 6})
    absences = Counter[str]()
    n = 12_000
    for graine in range(n):
        booster = tirer_booster(random.Random(graine), cartes, regles)
        (absente,) = set(cartes[Rarity.COMMON]) - set(booster.cartes)
        absences[absente] += 1
    for carte in cartes[Rarity.COMMON]:
        assert_proche(absences[carte], n, 1 / 6)


@pytest.mark.parametrize(
    "nombres",
    [
        # 4 classiques : assez pour les 4 premières cartes d'un normal, mais pas si la 5e est
        # aussi une classique.
        {**TOUT_JUSTE, Rarity.COMMON: 4},
        # Une rareté absente du jeu.
        {Rarity.COMMON: 5, Rarity.RARE: 2, Rarity.EPIC: 2},
        # Une seule rare : assez pour un normal, mais un golden peut en demander 2. Refusé
        # même si le golden ne sort qu'une fois sur 500.
        {**TOUT_JUSTE, Rarity.RARE: 1},
        {**TOUT_JUSTE, Rarity.EPIC: 1},
        # Aucune carte.
        {},
    ],
)
def test_un_jeu_de_cartes_trop_petit_est_refuse(nombres: dict[Rarity, int]) -> None:
    cartes = paquet(nombres)
    with pytest.raises(ValueError):
        verifier_cartes(cartes)
    # Et tirer_booster vérifie avant de tirer.
    with pytest.raises(ValueError):
        tirer_booster(random.Random(0), cartes)


def test_le_message_d_erreur_dit_ce_qui_manque() -> None:
    with pytest.raises(ValueError, match="golden : 2 carte\\(s\\) RARE nécessaires, 1"):
        verifier_cartes(paquet({**TOUT_JUSTE, Rarity.RARE: 1}))


def test_les_cartes_sont_distinguees_par_position_pas_par_egalite() -> None:
    # Des objets tous « égaux » entre eux (== renvoie toujours True) : le tirage ne doit
    # pas croire qu'une carte est déjà prise parce qu'elle est égale à une autre.
    class Carte:
        def __eq__(self, autre: object) -> bool:
            return True

        __hash__ = object.__hash__

    cartes = {r: [Carte() for _ in range(n)] for r, n in TOUT_JUSTE.items()}
    booster = tirer_booster(random.Random(0), cartes, REGLES_NORMAL)
    # 5 objets distincts (comparés par identité).
    assert len({id(c) for c in booster.cartes}) == TAILLE_BOOSTER


# --- Test statistique : 100 000 boosters ----------------------------------------------------

N = 100_000


def assert_proche(observe: int, total: int, probabilite: float) -> None:
    """`observe` succès sur `total` essais, pour une probabilité attendue `probabilite`.

    Loi binomiale : moyenne n·p, écart-type √(n·p·(1-p)). On tolère 5 écarts-types.
    """
    attendu = total * probabilite
    ecart_type = math.sqrt(total * probabilite * (1 - probabilite))
    assert abs(observe - attendu) <= 5 * ecart_type, (
        f"{observe} observés, {attendu:.0f} attendus (± {5 * ecart_type:.0f})"
    )


def test_statistique_des_vraies_regles() -> None:
    rng = random.Random(20261205)
    boosters = [tirer_booster(rng, CARTES) for _ in range(N)]
    normaux = [b for b in boosters if b.type_booster == BoosterType.NORMAL]

    # Type : 0,2 % de golden (≈ 200 sur 100 000).
    golden = REGLES.types_booster[BoosterType.GOLDEN].chance
    assert_proche(N - len(normaux), N, golden)

    # 5e carte d'un normal : 74 % classique, 5 % Spé, 20 % rare, 1 % épique.
    cinquiemes = Counter(rarete_de(b.cartes[4]) for b in normaux)
    assert set(cinquiemes) == set(CINQUIEME_CARTE)
    for rarete, taux in CINQUIEME_CARTE.items():
        assert_proche(cinquiemes[rarete], len(normaux), taux)

    # Dans une rareté, chaque carte a la même chance. Classiques des emplacements 1 à 4 :
    # environ 400 000 tirages sur 116 cartes. Toutes doivent sortir, autant les unes que
    # les autres.
    classiques = Counter(c for b in normaux for c in b.cartes[:4])
    assert set(classiques) == set(CARTES[Rarity.COMMON])
    for carte in CARTES[Rarity.COMMON]:
        assert_proche(classiques[carte], 4 * len(normaux), 1 / len(CARTES[Rarity.COMMON]))

    # Pareil pour les rares en 5e carte (≈ 20 000 tirages sur 86 cartes).
    rares = Counter(b.cartes[4] for b in normaux if rarete_de(b.cartes[4]) == Rarity.RARE)
    for carte in CARTES[Rarity.RARE]:
        assert_proche(rares[carte], rares.total(), 1 / len(CARTES[Rarity.RARE]))


def test_statistique_du_golden() -> None:
    # Seulement ≈ 200 golden sur 100 000 boosters normaux : trop peu pour vérifier ses taux.
    # On force donc 100 000 golden.
    rng = random.Random(20261206)
    boosters = [tirer_booster(rng, CARTES, REGLES_GOLDEN) for _ in range(N)]

    # 4e carte : les taux de la 5e d'un normal.
    quatriemes = Counter(rarete_de(b.cartes[3]) for b in boosters)
    assert set(quatriemes) == set(CINQUIEME_CARTE)
    for rarete, taux in CINQUIEME_CARTE.items():
        assert_proche(quatriemes[rarete], N, taux)

    # 5e carte : 85 % rare, 15 % épique.
    cinquiemes = Counter(rarete_de(b.cartes[4]) for b in boosters)
    assert set(cinquiemes) == set(CINQUIEME_CARTE_GOLDEN)
    for rarete, taux in CINQUIEME_CARTE_GOLDEN.items():
        assert_proche(cinquiemes[rarete], N, taux)
