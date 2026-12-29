import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { ThemeProvider } from './ThemeContext';
import { AuthProvider } from './AuthContext';
import { BrandingProvider } from './context/BrandingContext';
import { LocaleProvider } from './context/LocaleContext';
import { restoreSsoReturn } from './utils/ssoReturn';
import TicketFeedback from './pages/TicketFeedback';
import './index.css';
import './styles/auth.css';
import './styles/theme-modes.css';

class ErrorBoundary extends React.Component {
  state = { error: null };
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: '2rem', maxWidth: 600 }}>
          <h1 style={{ color: 'var(--text)' }}>Something went wrong</h1>
          <p style={{ color: 'var(--text-muted)' }}>The app hit an error. Details below may help fix it.</p>
          <pre
            style={{
              background: 'var(--surface)',
              padding: '1rem',
              borderRadius: 8,
              overflow: 'auto',
              fontSize: '0.85rem',
              color: 'var(--text)',
              border: '1px solid var(--border)',
            }}
          >
            {this.state.error?.message || String(this.state.error)}
          </pre>
          <p style={{ color: 'var(--text-muted)', marginTop: '1rem' }}>
            Check the browser console (F12) for more. Make sure the local API is running.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            style={{ marginTop: '1rem' }}
            onClick={() => window.location.reload()}
          >
            Reload page
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

const feedbackMatch = window.location.pathname.match(/^\/feedback\/([^/]+)\/?$/);
if (!feedbackMatch) restoreSsoReturn();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ThemeProvider>
      <BrandingProvider>
        <LocaleProvider>
          {feedbackMatch ? (
            <ErrorBoundary>
              <TicketFeedback token={feedbackMatch[1]} />
            </ErrorBoundary>
          ) : (
            <AuthProvider>
              <ErrorBoundary>
                <App />
              </ErrorBoundary>
            </AuthProvider>
          )}
        </LocaleProvider>
      </BrandingProvider>
    </ThemeProvider>
  </React.StrictMode>
);
