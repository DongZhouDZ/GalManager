import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import App from "./App";
import { QuickNoteWindow } from "./components/QuickNoteWindow";

function resolveWindowLabel(): string {
  try {
    return getCurrentWindow().label;
  } catch {
    return new URLSearchParams(window.location.search).get("window") || "main";
  }
}

const windowLabel = resolveWindowLabel();

function RootEntry() {
  if (windowLabel === "quick-note") {
    return <QuickNoteWindow />;
  }
  return <App />;
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <RootEntry />
  </React.StrictMode>
);
