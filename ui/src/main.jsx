/**
 * The View entry. The person's screen over the same app their agent operates:
 * same-origin calls are the person, so the browser needs no token.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "./app.css";
import App from "./App.jsx";
import { ToastProvider } from "./bits.jsx";
// Importing the bridge starts the system-owned update watcher (see updater.js).
import "./updater.js";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <ToastProvider>
      <App />
    </ToastProvider>
  </StrictMode>,
);
