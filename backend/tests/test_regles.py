"""Tests des règles du jeu et du calcul de la recharge (app.regles).

Fonctions pures : pas de base, pas d'horloge. Les dates sont fixées à la main.
"""

import dataclasses
import random
from datetime import UTC, datetime, timedelta

import pytest

from app.models import Rarity
from app.regles import REGLES, Stock, prochaine_recharge, recharger

# Un instant quelconque, fixe : les tests ne dépendent pas de l'heure à laquelle ils tournent.
T0 = datetime(2026, 12, 4, 12, 0, tzinfo=UTC)
HEURE = timedelta(hours=1)


# --- Les règles elles-mêmes -----------------------------------------------------------------


def test_les_regles_sont_celles_du_doc_de_conception() -> None:
    assert REGLES.stock_depart == 24
    assert REGLES.stock_max == 48
    assert REGLES.duree_recharge == HEURE
    assert REGLES.taux_cinquieme_carte == {
        Rarity.COMMON: 0.74,
        Rarity.SPE: 0.05,
        Rarity.RARE: 0.20,
        Rarity.EPIC: 0.01,
    }
    assert REGLES.chance_golden == 0.002
    assert REGLES.taux_cinquieme_carte_golden == {Rarity.RARE: 0.85, Rarity.EPIC: 0.15}


@pytest.mark.parametrize(
    "changement",
    [
        # Somme qui ne fait pas 100 %.
        {"taux_cinquieme_carte": {Rarity.COMMON: 0.74, Rarity.RARE: 0.20}},
        {"taux_cinquieme_carte_golden": {Rarity.RARE: 0.85, Rarity.EPIC: 0.25}},
        # Taux nul ou négatif (même si la somme fait 100 %).
        {"taux_cinquieme_carte_golden": {Rarity.RARE: 1.0, Rarity.EPIC: 0.0}},
        {"taux_cinquieme_carte_golden": {Rarity.RARE: 1.1, Rarity.EPIC: -0.1}},
        {"chance_golden": 1.5},
        {"chance_golden": -0.1},
        {"duree_recharge": timedelta(hours=-1)},
        {"stock_depart": 60},
        {"stock_depart": -1},
        {"duree_recharge": timedelta(0)},
    ],
)
def test_des_regles_incoherentes_sont_refusees(changement: dict[str, object]) -> None:
    # dataclasses.replace : copie de REGLES avec quelques champs changés ; __post_init__
    # vérifie la copie comme il a vérifié l'original.
    with pytest.raises(ValueError):
        dataclasses.replace(REGLES, **changement)  # type: ignore[arg-type]


def test_les_regles_ne_se_modifient_pas() -> None:
    with pytest.raises(dataclasses.FrozenInstanceError):
        REGLES.stock_max = 1000  # type: ignore[misc]


# --- recharger ------------------------------------------------------------------------------


def test_moins_d_une_heure_ne_recharge_rien() -> None:
    stock = Stock(10, T0)
    assert recharger(stock, T0 + timedelta(minutes=59)) == stock


def test_une_recharge_par_heure_entiere() -> None:
    assert recharger(Stock(10, T0), T0 + 3 * HEURE) == Stock(13, T0 + 3 * HEURE)


def test_le_temps_entame_compte_pour_la_recharge_suivante() -> None:
    # 3 h 40 : 3 boosters, et `depuis` avance de 3 h tout juste (pas de 3 h 40).
    stock = recharger(Stock(10, T0), T0 + timedelta(hours=3, minutes=40))

    assert stock == Stock(13, T0 + 3 * HEURE)
    # Le suivant arrive 20 minutes plus tard, pas une heure.
    assert prochaine_recharge(stock) == T0 + 4 * HEURE


def test_le_stock_s_arrete_au_plafond() -> None:
    # 100 heures d'absence avec 10 boosters : 48, pas 110.
    maintenant = T0 + 100 * HEURE
    assert recharger(Stock(10, T0), maintenant) == Stock(48, maintenant)


def test_atteindre_le_plafond_tout_juste() -> None:
    maintenant = T0 + 2 * HEURE
    assert recharger(Stock(46, T0), maintenant) == Stock(48, maintenant)


def test_un_stock_plein_repart_de_maintenant() -> None:
    # Plein depuis longtemps : aucune recharge ne s'est accumulée pendant ce temps. Après
    # l'ouverture suivante, le prochain booster arrivera une heure plus tard, pas tout de suite.
    maintenant = T0 + 30 * HEURE
    assert recharger(Stock(48, T0), maintenant) == Stock(48, maintenant)


def test_un_depuis_dans_le_futur_ne_retire_rien() -> None:
    # Horloge recalée en arrière : on ne fait rien plutôt que de retirer des boosters.
    stock = Stock(10, T0)
    assert recharger(stock, T0 - 5 * HEURE) == stock


def test_un_stock_vide_se_recharge() -> None:
    assert recharger(Stock(0, T0), T0 + HEURE) == Stock(1, T0 + HEURE)


def test_pile_une_heure_donne_une_recharge() -> None:
    # Borne exacte : à 1 h tout juste, le booster est gagné (pas une seconde plus tard).
    assert recharger(Stock(10, T0), T0 + HEURE) == Stock(11, T0 + HEURE)


def test_une_heure_moins_une_seconde_ne_recharge_rien() -> None:
    stock = Stock(10, T0)
    assert recharger(stock, T0 + HEURE - timedelta(seconds=1)) == stock


def test_une_heure_cinquante_neuf_donne_une_seule_recharge() -> None:
    assert recharger(Stock(10, T0), T0 + timedelta(hours=1, minutes=59)) == Stock(11, T0 + HEURE)


def test_un_booster_avant_le_plafond_garde_le_temps_entame() -> None:
    # 47 + 1 h 30 → 48 : le plafond est atteint, le compteur repart de maintenant.
    maintenant = T0 + timedelta(hours=1, minutes=30)
    assert recharger(Stock(47, T0), maintenant) == Stock(48, maintenant)


def test_un_stock_au_dessus_du_plafond_n_est_pas_reduit() -> None:
    # Au-dessus de 48 (futur stock bonus, correction de l'admin) : la recharge n'ajoute rien,
    # mais ne retire rien non plus.
    maintenant = T0 + 10 * HEURE
    assert recharger(Stock(60, T0), maintenant) == Stock(60, maintenant)
    assert prochaine_recharge(Stock(60, maintenant)) is None


def test_recharger_suit_les_regles_passees_en_argument() -> None:
    regles = dataclasses.replace(
        REGLES, stock_depart=2, stock_max=5, duree_recharge=timedelta(minutes=30)
    )
    assert recharger(Stock(1, T0), T0 + HEURE, regles) == Stock(3, T0 + HEURE)
    assert recharger(Stock(1, T0), T0 + 10 * HEURE, regles) == Stock(5, T0 + 10 * HEURE)


# --- Propriétés, vérifiées sur des milliers de cas ------------------------------------------
# Plutôt que quelques exemples choisis à la main, on vérifie des règles qui doivent TOUJOURS
# être vraies, sur beaucoup de situations tirées au hasard (graine fixe : même tirage à chaque
# lancement, un échec se reproduit donc à l'identique).


def _situations(nombre: int) -> list[tuple[Stock, datetime, datetime]]:
    """`nombre` triplets (stock, t1, t2) avec t1 <= t2, durées de 0 à 4 jours à la minute."""
    rng = random.Random(1234)
    situations = []
    for _ in range(nombre):
        stock = Stock(rng.randint(0, REGLES.stock_max), T0)
        t1 = T0 + timedelta(minutes=rng.randint(0, 4 * 24 * 60))
        t2 = t1 + timedelta(minutes=rng.randint(0, 4 * 24 * 60))
        situations.append((stock, t1, t2))
    return situations


SITUATIONS = _situations(5000)


def test_le_stock_ne_baisse_jamais_et_ne_depasse_jamais_le_plafond() -> None:
    for stock, t1, _ in SITUATIONS:
        apres = recharger(stock, t1)
        assert stock.nombre <= apres.nombre <= REGLES.stock_max, (stock, t1)


def test_depuis_n_est_jamais_apres_maintenant_ni_avant_l_ancien() -> None:
    for stock, t1, _ in SITUATIONS:
        apres = recharger(stock, t1)
        assert stock.depuis <= apres.depuis <= t1, (stock, t1)


def test_la_prochaine_recharge_est_dans_moins_d_une_heure() -> None:
    for stock, t1, _ in SITUATIONS:
        apres = recharger(stock, t1)
        prochaine = prochaine_recharge(apres)
        if prochaine is not None:
            assert t1 < prochaine <= t1 + REGLES.duree_recharge, (stock, t1)


def test_recalculer_en_deux_fois_donne_le_meme_resultat_qu_en_une() -> None:
    # La propriété la plus importante : le stock est enregistré à chaque ouverture, donc
    # recalculé en plusieurs fois. Si le résultat dépendait du moment des calculs
    # intermédiaires, ouvrir un booster au mauvais moment ferait gagner ou perdre une recharge.
    for stock, t1, t2 in SITUATIONS:
        en_deux_fois = recharger(recharger(stock, t1), t2)
        en_une_fois = recharger(stock, t2)
        assert en_deux_fois.nombre == en_une_fois.nombre, (stock, t1, t2)
        assert prochaine_recharge(en_deux_fois) == prochaine_recharge(en_une_fois), (
            stock,
            t1,
            t2,
        )


def test_recalculer_au_meme_instant_ne_change_rien() -> None:
    for stock, t1, _ in SITUATIONS:
        une_fois = recharger(stock, t1)
        assert recharger(une_fois, t1) == une_fois, (stock, t1)


# --- prochaine_recharge ---------------------------------------------------------------------


def test_prochaine_recharge_une_heure_apres_depuis() -> None:
    assert prochaine_recharge(Stock(10, T0)) == T0 + HEURE


def test_pas_de_prochaine_recharge_quand_le_stock_est_plein() -> None:
    assert prochaine_recharge(Stock(48, T0)) is None
