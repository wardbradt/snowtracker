import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.tsx';
import { PageBoundary } from './components/PageBoundary.tsx';
import { UnitsProvider } from './context/UnitsContext.tsx';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <UnitsProvider>
      <PageBoundary>
        <App />
      </PageBoundary>
    </UnitsProvider>
  </React.StrictMode>
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Service worker registration optional in non-HTTPS contexts
    });
  });
}
