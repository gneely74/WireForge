import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App.js";
import { ForgeGlobalStrip } from "./components/ForgeGlobalStrip.js";
import "./index.css";
import "./styles/forge-shell-wire.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <div className="forge-shell-root">
      <ForgeGlobalStrip />
      <div className="forge-shell-inner">
        <App />
      </div>
    </div>
  </React.StrictMode>
);
