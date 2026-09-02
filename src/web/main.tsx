import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";

// Registered only for installability (manifest requires a controlling SW); no caching.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // Installability is a nice-to-have; ignore registration failures.
    });
  });
}

createRoot(document.getElementById("root")!).render(<App />);
