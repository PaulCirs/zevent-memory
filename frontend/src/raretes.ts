import type { Rarete } from './api'

// Les noms affichés par le site d'origine (champ rarityLabel de data/cards/cards.json).
export const NOM_RARETE: Record<Rarete, string> = {
  COMMON: 'Classique',
  SPE: 'Spé',
  RARE: 'Rare',
  EPIC: 'Épique',
}

// Au pluriel : « 3 Classiques ». « Spé » (abréviation) ne prend pas de s.
export const NOM_RARETE_PLURIEL: Record<Rarete, string> = {
  COMMON: 'Classiques',
  SPE: 'Spé',
  RARE: 'Rares',
  EPIC: 'Épiques',
}

/** De la plus courante à la plus rare. */
export const ORDRE_RARETES: Rarete[] = ['COMMON', 'SPE', 'RARE', 'EPIC']

// Classes de couleur de chaque rareté (couleurs dans @theme de index.css). Écrites en
// entier, jamais fabriquées (`text-${…}`) : Tailwind cherche les classes telles quelles dans
// le code, et ne générerait pas une classe assemblée au moment de l'exécution.
export const COULEUR_RARETE: Record<Rarete, { texte: string; fond: string }> = {
  COMMON: { texte: 'text-classique', fond: 'bg-classique' },
  SPE: { texte: 'text-spe', fond: 'bg-spe' },
  RARE: { texte: 'text-rare', fond: 'bg-rare' },
  EPIC: { texte: 'text-epique-texte', fond: 'bg-epique' },
}
