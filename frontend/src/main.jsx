import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import App from './App.jsx';
import { applyTheme } from './lib/theme.js';
import { captureInviteTokenFromLocation } from './lib/inviteToken.js';
import { captureLinkCodeFromLocation } from './lib/pairLink.js';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import '@fontsource/nunito/latin-800.css';
import './index.css';

// Stamp the stored (or system) theme onto <html> before React renders, so the app paints
// straight into the right palette instead of flashing the default first.
applyTheme();

// #1094: an invite link's one-time token leaves the address bar and history before anything else runs (lib/inviteToken.js).
captureInviteTokenFromLocation();
// #1237: so does the code in a TV's QR link (`#/pair?code=…`), held in memory for the approval page (lib/pairLink.js).
captureLinkCodeFromLocation();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </React.StrictMode>
);
