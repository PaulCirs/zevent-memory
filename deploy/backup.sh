#!/usr/bin/env bash
# Sauvegarde de la base de PROD (pile deploy/compose.yaml, qui doit tourner).
#
#   deploy/backup.sh
#
# Fait un pg_dump dans $BACKUP_DIR (défaut : /srv/zevent-memory/backups) et garde :
#   - daily/   les 7 derniers jours,
#   - weekly/  les 4 derniers dimanches,
#   - monthly/ les 6 derniers premiers du mois.
# Une sauvegarde du dimanche ou du 1er est copiée dans weekly/ ou monthly/ : chaque dossier
# a ainsi son propre compte, indépendant des autres.
#
# Prévu pour tourner chaque nuit par cron sur le serveur (installé à la mise en ligne, 4.6) :
#   30 4 * * * /chemin/du/repo/deploy/backup.sh >> /srv/zevent-memory/backups/backup.log 2>&1
#
# Ces sauvegardes restent sur le VPS : une copie ailleurs est indispensable (disque perdu,
# serveur effacé). Voir 4.6.

# -e : s'arrête à la première erreur ; -u : erreur sur une variable non définie ;
# -o pipefail : une erreur au milieu d'un « | » compte aussi.
set -euo pipefail

DOSSIER_DEPLOY="$(cd "$(dirname "$0")" && pwd)"
BACKUP_DIR="${BACKUP_DIR:-/srv/zevent-memory/backups}"

# Combien de sauvegardes garder dans chaque dossier.
GARDER_QUOTIDIENNES=7
GARDER_HEBDOMADAIRES=4
GARDER_MENSUELLES=6

compose() {
    # Compose lit deploy/.env parce qu'il est à côté de compose.yaml.
    docker compose -f "$DOSSIER_DEPLOY/compose.yaml" "$@"
}

# Fichiers créés lisibles par leur seul propriétaire : un dump contient toute la base, dont
# les hachages des mots de passe.
umask 077

# Date calculée une seule fois : un dump lancé à 23 h 59 ne doit pas changer de jour en
# cours de route.
JOUR="$(date +%F)"           # 2026-12-04
JOUR_SEMAINE="$(date +%u)"   # 1 = lundi … 7 = dimanche
JOUR_MOIS="$(date +%d)"      # 01 … 31

mkdir -p "$BACKUP_DIR/daily" "$BACKUP_DIR/weekly" "$BACKUP_DIR/monthly"
FICHIER="$BACKUP_DIR/daily/zevent-memory-$JOUR.dump"

echo "$(date '+%F %T') sauvegarde vers $FICHIER"

# pg_dump tourne DANS le conteneur db (pas besoin de PostgreSQL sur le serveur) et écrit sur
# sa sortie standard, que l'on redirige vers un fichier du serveur.
#   -T : pas de terminal, sinon Docker abîmerait les octets du dump.
#   -Fc : format « custom » de PostgreSQL, compressé, lu par pg_restore.
#   $POSTGRES_USER… : variables du conteneur (d'où sh -c et les guillemets simples).
# On écrit d'abord dans un .tmp : si le dump échoue au milieu, aucun fichier tronqué ne
# passe pour une sauvegarde valide.
compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$FICHIER.tmp"

# Vérifie que le fichier est un dump lisible (pg_restore --list lit son sommaire sans rien
# restaurer).
compose exec -T db pg_restore --list < "$FICHIER.tmp" > /dev/null
mv "$FICHIER.tmp" "$FICHIER"

if [ "$JOUR_SEMAINE" = 7 ]; then
    cp "$FICHIER" "$BACKUP_DIR/weekly/"
fi
if [ "$JOUR_MOIS" = 01 ]; then
    cp "$FICHIER" "$BACKUP_DIR/monthly/"
fi

# Garde les N plus récentes d'un dossier, supprime les autres. Le nom contient la date au
# format AAAA-MM-JJ : trié à l'envers, le plus récent est en tête.
garder() {
    local dossier="$1" nombre="$2"
    find "$dossier" -maxdepth 1 -name '*.dump' | sort -r | tail -n +"$((nombre + 1))" |
        xargs -r rm -f --
}
garder "$BACKUP_DIR/daily" "$GARDER_QUOTIDIENNES"
garder "$BACKUP_DIR/weekly" "$GARDER_HEBDOMADAIRES"
garder "$BACKUP_DIR/monthly" "$GARDER_MENSUELLES"

echo "$(date '+%F %T') terminé ($(du -h "$FICHIER" | cut -f1))"
