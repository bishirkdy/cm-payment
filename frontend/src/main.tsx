import React from "react";
import { createRoot } from "react-dom/client";
import { Provider } from "react-redux";
import { store } from "./store";
import { App } from "./pages/App";
import {ToastHost} from './components/ToastHost';
import "./styles/legacy.css";
import "./styles/migration.css";

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Provider store={store}>
      <App />
      <ToastHost />
    </Provider>
  </React.StrictMode>,
);
