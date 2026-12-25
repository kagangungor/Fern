import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./launcher/Launcher.css";
import "./surfaces.css";
import { initTheme } from "./theme";
import { LauncherApp } from "./launcher/LauncherApp";

initTheme({ backdrop: true, zoomed: false });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <LauncherApp />
  </StrictMode>
);
