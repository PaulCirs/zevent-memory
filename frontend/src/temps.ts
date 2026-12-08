import { useEffect, useState } from 'react'

/** Durée restante pour un compte à rebours : « 4:05 », « 59:59 », « 1:00:00 ».
 *
 * Arrondi à la seconde SUPÉRIEURE : avec 4,2 s restantes on affiche 0:05, et « 0:00 »
 * n'apparaît qu'une fois l'échéance vraiment atteinte.
 */
export function formaterDuree(millisecondes: number): string {
  const total = Math.max(0, Math.ceil(millisecondes / 1000))
  const heures = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secondes = total % 60
  // padStart : « 5 » → « 05 », pour toujours deux chiffres après les deux-points.
  const ss = String(secondes).padStart(2, '0')
  if (heures > 0) {
    return `${String(heures)}:${String(minutes).padStart(2, '0')}:${ss}`
  }
  return `${String(minutes)}:${ss}`
}

const MINUTE = 60_000
const HEURE = 60 * MINUTE
const JOUR = 24 * HEURE

/** Temps écoulé depuis un évènement : « à l'instant », « il y a 5 min », « il y a 3 h »,
 * « il y a 2 j ». Arrondi à l'unité INFÉRIEURE : 59 min restent « il y a 59 min ».
 *
 * Moins d'une minute, ou une durée négative (horloges un peu décalées) : « à l'instant ».
 */
export function formaterIlYa(millisecondes: number): string {
  if (millisecondes < MINUTE) {
    return 'à l’instant'
  }
  if (millisecondes < HEURE) {
    return `il y a ${String(Math.floor(millisecondes / MINUTE))} min`
  }
  if (millisecondes < JOUR) {
    return `il y a ${String(Math.floor(millisecondes / HEURE))} h`
  }
  return `il y a ${String(Math.floor(millisecondes / JOUR))} j`
}

/** L'heure actuelle (Date.now()), remise à jour toutes les `intervalle` ms.
 *
 * Le composant qui l'utilise est réaffiché à chaque mise à jour : c'est ce qui fait
 * avancer un compte à rebours.
 */
export function useMaintenant(intervalle = 1000): number {
  const [maintenant, setMaintenant] = useState(() => Date.now())
  useEffect(() => {
    const minuteur = setInterval(() => {
      setMaintenant(Date.now())
    }, intervalle)
    // Nettoyage : sans lui, le minuteur continuerait après la disparition du composant.
    return () => {
      clearInterval(minuteur)
    }
  }, [intervalle])
  return maintenant
}
