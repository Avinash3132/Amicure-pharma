import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";
import { initTheme } from "@/store/theme.store";

initTheme();

// V2-C-07: installable app shell. Registered in production only, so the dev server's HMR is never
// shadowed by a stale cached shell. The worker has no push handler by design — web push needs FCM
// approval (blocker B8), so nothing unsupported is promised.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js");
  });
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
