#!/usr/bin/env bash
# Déploie une version de ZEvent Memory sur le serveur (lancé en SSH, dans le clone du repo).
#
#   deploy/deploy.sh <hash complet du commit>
#
# La version est un commit de main : la CI y a publié les images
# ghcr.io/paulcirs/zevent-memory-{api,front}:<hash>. Pour revenir en arrière, relancer avec
# la version précédente (affichée au début et en cas d'échec).
#
# Étapes :
#   1. le clone passe sur ce commit (compose.yaml et scripts de la même version que les images) ;
#   2. téléchargement des images (un échec ici ne touche pas au site en ligne) ;
#   3. sauvegarde de la base, dans $BACKUP_DIR/deploiements (les 5 dernières gardées) ;
#   4. arrêt de l'API, migrations, import des cartes ;
#   5. redémarrage de la pile sur les nouvelles images, en attendant que l'API soit en bonne santé ;
#   6. suppression des images de nos anciennes versions (sauf la précédente).
#
# Prérequis sur le serveur : deploy/.env rempli (modèle : .env.example), images des cartes
# dans $CARDS_IMAGES_DIR.

# -e : s'arrête à la première erreur ; -u : erreur sur une variable non définie ;
# -o pipefail : une erreur au milieu d'un « | » compte aussi ; -E : le `trap … ERR` plus bas
# s'applique aussi dans les fonctions (sans lui, une erreur dans compose() ne l'afficherait pas).
set -Eeuo pipefail

# Tout le script est dans une fonction, appelée à la dernière ligne. Bash lit un script au fur
# et à mesure qu'il l'exécute ; or l'étape 1 (git checkout) peut modifier ce fichier pendant
# qu'il tourne. Une fonction est lue en entier avant de démarrer : le checkout ne la
# perturbe plus.
main() {
    if [ "$#" -ne 1 ] || ! [[ "$1" =~ ^[0-9a-f]{40}$ ]]; then
        echo "Usage : $0 <hash complet du commit, 40 caractères>" >&2
        echo "        (git rev-parse origin/main pour le dernier commit de main)" >&2
        exit 1
    fi
    local version="$1"

    # Pas de `local` : la fonction compose() (en bas) se sert aussi de racine.
    dossier_deploy="$(cd "$(dirname "$0")" && pwd)"
    racine="$(dirname "$dossier_deploy")"
    cd "$racine"

    if [ ! -f deploy/.env ]; then
        echo "deploy/.env manquant (modèle : deploy/.env.example)." >&2
        exit 1
    fi

    # Version en ligne avant ce déploiement : c'est elle qu'il faut relancer pour revenir en
    # arrière.
    local precedente
    precedente="$(sed -n 's/^ZEVENT_VERSION=//p' deploy/.env)"
    echo "== Déploiement de $version (en ligne : ${precedente:-aucune})"

    # Un fichier suivi par Git modifié à la main sur le serveur serait écrasé ou bloquerait le
    # checkout : on refuse plutôt que de le perdre. (deploy/.env est ignoré par Git.)
    if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
        echo "Des fichiers du repo ont été modifiés sur le serveur :" >&2
        git status --short --untracked-files=no >&2
        exit 1
    fi

    # Toute commande qui échoue désormais affiche comment revenir en arrière.
    trap 'echo "ÉCHEC du déploiement. Pour revenir à la version précédente : $0 $precedente" >&2' ERR

    echo "== 1. Passage du repo sur $version"
    git fetch --quiet origin
    # --detach : on se place sur le commit lui-même, pas sur une branche.
    git checkout --quiet --detach "$version"

    # Compose prend les variables du shell AVANT celles de deploy/.env : toutes les
    # commandes qui suivent utilisent la nouvelle version, sans toucher encore au fichier.
    export ZEVENT_VERSION="$version"

    echo "== 2. Téléchargement des images"
    compose pull --quiet

    echo "== 3. Sauvegarde de la base"
    # --wait : attend que PostgreSQL soit prêt (healthcheck). Utile au premier déploiement,
    # quand rien ne tourne encore.
    compose up -d --wait db
    # Pas backup.sh : il nomme ses fichiers par jour, et un déploiement écraserait la
    # sauvegarde de la nuit (deux déploiements dans la journée : on perdrait la dernière bonne
    # copie). Les sauvegardes de déploiement ont leur dossier, à la seconde près, les 5
    # dernières gardées.
    local dossier_sauvegardes="${BACKUP_DIR:-/srv/zevent-memory/backups}/deploiements"
    local sauvegarde
    sauvegarde="$dossier_sauvegardes/avant-$(date +%F-%H%M%S)-${precedente:-aucune}.dump"
    mkdir -p "$dossier_sauvegardes"
    # Même commande que backup.sh : .tmp, puis vérification, puis nom définitif.
    (umask 077 && compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' \
        > "$sauvegarde.tmp")
    compose exec -T db pg_restore --list < "$sauvegarde.tmp" > /dev/null
    mv "$sauvegarde.tmp" "$sauvegarde"
    echo "Sauvegarde : $sauvegarde"
    find "$dossier_sauvegardes" -maxdepth 1 -name 'avant-*.dump' | sort -r | tail -n +6 |
        xargs -r rm -f --

    echo "== 4. Migrations et import des cartes (API arrêtée, le site répond 502 un instant)"
    # L'ancienne API ne doit pas écrire dans une base en cours de migration, ni lire un
    # schéma qu'elle ne connaît pas.
    compose stop api
    compose run --rm api alembic upgrade head
    compose run --rm api python -m app.import_cards

    echo "== 5. Redémarrage sur la nouvelle version"
    # La version est écrite dans deploy/.env : un `docker compose up` lancé plus tard à la
    # main reprendra bien celle-ci.
    sed -i "s/^ZEVENT_VERSION=.*/ZEVENT_VERSION=$version/" deploy/.env
    # Recrée les conteneurs dont l'image a changé. --wait : attend que l'API réponde à son
    # healthcheck (/api/health) ; si elle n'y arrive pas, le déploiement échoue.
    compose up -d --wait

    echo "== 6. Nettoyage des anciennes images"
    # Seulement NOS images, et on garde la précédente pour pouvoir revenir en arrière vite.
    # Jamais de `docker image prune -a` : le serveur héberge aussi les conteneurs de l'ami.
    # `|| true` après grep : grep renvoie une erreur quand il ne garde aucune ligne (rien à
    # supprimer), ce qui, avec pipefail, ferait échouer un déploiement réussi.
    local image
    for image in ghcr.io/paulcirs/zevent-memory-api ghcr.io/paulcirs/zevent-memory-front; do
        docker images "$image" --format '{{.Repository}}:{{.Tag}}' |
            { grep -v -e ":$version\$" -e ":${precedente:-aucune}\$" || true; } |
            xargs -r docker image rm --force > /dev/null
    done

    trap - ERR
    echo "== Terminé : $version est en ligne."
}

compose() {
    docker compose -f "$racine/deploy/compose.yaml" "$@"
}

main "$@"
