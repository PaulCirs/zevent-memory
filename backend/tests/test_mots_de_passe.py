"""Tests du hachage des mots de passe (app.mots_de_passe)."""

from argon2 import PasswordHasher

from app.mots_de_passe import doit_rehacher, hacher, verifier


def test_le_hachage_est_argon2id_et_ne_contient_pas_le_mot_de_passe() -> None:
    hachage = hacher("secret123")

    assert hachage.startswith("$argon2id$")
    assert "secret123" not in hachage


def test_deux_hachages_du_meme_mot_de_passe_different_grace_au_sel() -> None:
    assert hacher("secret123") != hacher("secret123")


def test_le_bon_mot_de_passe_est_accepte() -> None:
    assert verifier(hacher("secret123"), "secret123")


def test_un_mauvais_mot_de_passe_est_refuse() -> None:
    assert not verifier(hacher("secret123"), "Secret123")


def test_un_hachage_illisible_est_refuse_sans_exception() -> None:
    assert not verifier("pas-un-hachage", "secret123")


def test_les_caracteres_non_ascii_sont_supportes() -> None:
    assert verifier(hacher("mot de passe à accents 🃏"), "mot de passe à accents 🃏")


def test_un_hachage_aux_reglages_actuels_n_a_pas_besoin_d_etre_rehache() -> None:
    assert not doit_rehacher(hacher("secret123"))


def test_un_hachage_aux_anciens_reglages_doit_etre_rehache() -> None:
    ancien = PasswordHasher(time_cost=1, memory_cost=8192).hash("secret123")

    assert doit_rehacher(ancien)
    # Il reste valide en attendant : l'utilisateur peut toujours se connecter.
    assert verifier(ancien, "secret123")
