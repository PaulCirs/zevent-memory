"""Hachage et vérification des mots de passe (Argon2id).

On ne stocke jamais un mot de passe, seulement son hachage : une fonction à sens unique, dont
on ne peut pas retrouver le mot de passe d'origine. Pour vérifier une connexion, on ne
« déchiffre » rien : on hache à nouveau ce que l'utilisateur tape et on compare.

Pourquoi Argon2id et pas SHA-256 : SHA-256 est conçu pour être rapide, donc un attaquant qui
vole la base peut tester des milliards de mots de passe par seconde. Argon2id est volontairement
lent et gourmand en mémoire (≈ 50 ms et 64 Mio par hachage avec les réglages par défaut), ce qui
rend ces essais en masse très coûteux.

Le hachage produit est une chaîne autonome, par exemple :
    $argon2id$v=19$m=65536,t=3,p=4$<sel>$<empreinte>
Elle contient l'algorithme, ses paramètres et le sel (valeur aléatoire propre à chaque hachage,
qui fait que deux utilisateurs avec le même mot de passe ont des hachages différents). C'est
pour ça qu'une seule colonne `users.password_hash` suffit.

Attention : ces fonctions sont lentes et bloquent le thread. Depuis une route async, les appeler
via `asyncio.to_thread(...)` pour ne pas geler le serveur pendant le calcul.
"""

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

# Réglages par défaut d'argon2-cffi (recommandations RFC 9106). Un seul objet pour tout le module.
_hacheur = PasswordHasher()


def hacher(mot_de_passe: str) -> str:
    """Renvoie le hachage Argon2id de `mot_de_passe`, à stocker dans `users.password_hash`."""
    return _hacheur.hash(mot_de_passe)


def verifier(hachage: str, mot_de_passe: str) -> bool:
    """Indique si `mot_de_passe` correspond à `hachage`.

    Renvoie False au lieu de lever une exception, y compris si le hachage stocké est illisible :
    l'appelant n'a qu'une question à se poser, « accepté ou pas ».
    """
    try:
        return _hacheur.verify(hachage, mot_de_passe)
    except VerificationError, InvalidHashError:
        # VerifyMismatchError (mauvais mot de passe) hérite de VerificationError.
        return False


def doit_rehacher(hachage: str) -> bool:
    """Indique si `hachage` a été calculé avec d'anciens réglages.

    Si on durcit un jour les paramètres, les anciens hachages restent valides. À la connexion
    réussie (seul moment où on a le mot de passe en clair), on le rehache avec les nouveaux.
    """
    return _hacheur.check_needs_rehash(hachage)
