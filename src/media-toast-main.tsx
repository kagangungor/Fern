import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./MediaToast.css";
import "./surfaces.css";
import { initTheme } from "./theme";
import { MediaToastApp } from "./MediaToast";

initTheme({ backdrop: true });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MediaToastApp />
  </StrictMode>
);
