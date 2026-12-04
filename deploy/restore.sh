#!/usr/bin/env bash
# Restaure la base de PROD depuis un dump fait par backup.sh. EFFACE la base actuelle.
#
#   deploy/restore.sh /srv/zevent-memory/backups/daily/zevent-memory-2026-12-04.dump
#
# Étapes :
#   1. sauvegarde de sécurité de la base actuelle (au cas où on s'est trompé de fichier) ;
#   2. arrêt de l'API (plus aucun joueur ne peut écrire pendant la restauration) ;
#   3. base supprimée puis recréée vide, et dump restauré dedans ;
#   4. migrations (un dump ancien peut dater d'avant les dernières) puis redémarrage de l'API.

# -E : le `trap … ERR` plus bas s'applique aussi dans les fonctions (sans lui, une erreur
# dans compose() n'afficherait pas comment revenir en arrière).
set -Eeuo pipefail

DOSSIER_DEPLOY="$(cd "$(dirname "$0")" && pwd)"
BACKUP_DIR="${BACKUP_DIR:-/srv/zevent-memory/backups}"

compose() {
    docker compose -f "$DOSSIER_DEPLOY/compose.yaml" "$@"
}

if [ "$#" -ne 1 ] || [ ! -f "$1" ]; then
    echo "Usage : $0 <fichier .dump>" >&2
    exit 1
fi
DUMP="$1"

# Vérifie le fichier AVANT de toucher à quoi que ce soit.
compose exec -T db pg_restore --list < "$DUMP" > /dev/null

echo "La base de prod va être REMPLACÉE par : $DUMP"
read -r -p "Taper OUI pour continuer : " reponse
if [ "$reponse" != OUI ]; then
    echo "Annulé."
    exit 1
fi

umask 077
mkdir -p "$BACKUP_DIR"
SECURITE="$BACKUP_DIR/avant-restauration-$(date +%F-%H%M%S).dump"
echo "Sauvegarde de sécurité : $SECURITE"
compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$SECURITE"

# À partir d'ici, un échec peut laisser la base vide : on dit comment revenir en arrière.
trap 'echo "ÉCHEC. Pour revenir à la base d avant : $0 $SECURITE" >&2' ERR

compose stop api

# Supprimer et recréer la base (plutôt que pg_restore --clean) : un objet qui n'existe pas
# dans le dump, par exemple une table ajoutée par une migration plus récente, ne reste pas.
# WITH (FORCE) coupe les connexions encore ouvertes. On se connecte à la base « postgres »,
# car on ne peut pas supprimer la base à laquelle on est connecté.
compose exec -T db sh -c '
    psql -U "$POSTGRES_USER" -d postgres -v ON_ERROR_STOP=1 \
        -c "DROP DATABASE IF EXISTS \"$POSTGRES_DB\" WITH (FORCE)" \
        -c "CREATE DATABASE \"$POSTGRES_DB\""
'

# --single-transaction : tout ou rien. --exit-on-error : s'arrête à la première erreur au
# lieu de continuer en laissant une base à moitié restaurée.
compose exec -T db sh -c \
    'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --single-transaction --exit-on-error' \
    < "$DUMP"

# Le dump contient la table alembic_version : upgrade head n'applique que les migrations
# plus récentes que lui (et ne fait rien s'il est à jour).
compose run --rm api alembic upgrade head
compose start api

echo "Restauration terminée."
