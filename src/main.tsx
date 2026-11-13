import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

// Type system (bundled locally — the app is zero-backend and must stay offline):
//  - Bricolage Grotesque: display + big numbers (characterful, high-contrast)
//  - Public Sans: body & UI text
//  - JetBrains Mono: genuine data only — problem ids, dates, counts
import "@fontsource-variable/bricolage-grotesque/index.css";
import "@fontsource/public-sans/400.css";
import "@fontsource/public-sans/500.css";
import "@fontsource/public-sans/600.css";
import "@fontsource-variable/jetbrains-mono/index.css";

import App from "./App";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
