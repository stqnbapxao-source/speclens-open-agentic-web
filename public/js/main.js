/**
 * Browser entrypoint bootstrapping SpecLens Open Agentic Web Inspector & Trust Studio.
 */
import { StudioApp } from "./ui/StudioApp.js";

const app = new StudioApp();
if (document.readyState === "loading") {
  window.addEventListener("DOMContentLoaded", () => {
    app.init();
  });
} else {
  app.init();
}
