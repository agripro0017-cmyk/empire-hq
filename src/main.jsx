import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./style.css";
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  let refreshing = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });
  window.addEventListener("load", async () => {
    try {
      const registration = await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
      const checkForUpdate = () => registration.update().catch(() => {});
      checkForUpdate();
      window.addEventListener("focus", checkForUpdate);
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") checkForUpdate();
      });
      window.setInterval(checkForUpdate, 60 * 60 * 1000);
    } catch (error) {
      console.warn("EMPIRE HQ update check unavailable", error);
    }
  });
}
createRoot(document.getElementById("root")).render(<React.StrictMode><App /></React.StrictMode>);
