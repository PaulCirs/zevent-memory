import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
// Police Inter, servie par notre site (fichiers copiés au build), pas par Google Fonts :
// aucune requête vers un site tiers, et elle marche hors ligne en dev.
import '@fontsource-variable/inter'
import './index.css'
import App from './App.tsx'

const root = document.getElementById('root')
if (root === null) {
  throw new Error('Élément #root introuvable dans index.html')
}

// BrowserRouter lit l'adresse de la barre du navigateur (/connexion, /…). Il est ici et
// pas dans App : les tests, eux, entourent App d'un MemoryRouter, dont l'adresse se fixe
// sans navigateur.
createRoot(root).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
