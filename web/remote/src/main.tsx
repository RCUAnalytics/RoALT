import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { AppBoundary } from "./components/AppBoundary";

if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch((err: unknown) => console.warn("remote: service worker not registered", err));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppBoundary>
      <App />
    </AppBoundary>
  </StrictMode>,
);
