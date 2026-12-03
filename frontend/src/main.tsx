import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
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
