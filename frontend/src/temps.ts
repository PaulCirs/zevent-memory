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
