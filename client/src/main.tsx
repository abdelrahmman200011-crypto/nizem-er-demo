import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
// خط Cairo مضمَّن داخل البرنامج — يعمل بدون إنترنت
import '@fontsource/cairo/arabic-400.css';
import '@fontsource/cairo/arabic-600.css';
import '@fontsource/cairo/arabic-700.css';
import '@fontsource/cairo/arabic-800.css';
import '@fontsource/cairo/latin-400.css';
import '@fontsource/cairo/latin-700.css';
import './index.css';
import { AuthProvider } from './auth';
import { ToastProvider, PromptProvider } from './ui';
import App from './App';
import ErrorBoundary from './ErrorBoundary';
import { registerServiceWorker } from './mobile/detect';

registerServiceWorker();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <PromptProvider>
          <AuthProvider>
            <ErrorBoundary full>
              <App />
            </ErrorBoundary>
          </AuthProvider>
        </PromptProvider>
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
);
