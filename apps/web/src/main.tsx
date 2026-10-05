import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { registerSW } from 'virtual:pwa-register';
import { AuthProvider } from './lib/auth';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';

// The service worker serves the saved copy of the app first. Reload as soon as a new version is
// installed, so a deploy shows up on the next visit instead of the one after.
registerSW({ immediate: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
);
