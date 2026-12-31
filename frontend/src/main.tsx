import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import ErrorBoundary, { reloadForNewVersion } from "./components/ErrorBoundary";
import "./index.css";

// A tab left open across a new deploy asks for page files that no longer exist: reload to get the new ones.
window.addEventListener("vite:preloadError", event => { if (reloadForNewVersion()) event.preventDefault(); });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
