import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./surfaces.css";
import "./MediaToast.css";
import { initTheme } from "./theme";
import { MediaToastApp } from "./MediaToast";

initTheme();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MediaToastApp />
  </StrictMode>
);
