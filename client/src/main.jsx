import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import App from "./App";
import { initSecureSession } from "./services/secureSession";

import "./index.css";

// Load the saved sign-in from secure storage before the first screen, so the
// app can restore the session straight away (instant on the website).
// The app always renders, even if secure storage fails or is slow: the
// promise is raced against a timer and errors are ignored here.
let rendered = false;
const render = () => {
    if (rendered) return;
    rendered = true;
    ReactDOM.createRoot(document.getElementById("root")).render(
        <React.StrictMode>
            <BrowserRouter>
                <App />
            </BrowserRouter>
        </React.StrictMode>
    );
};
const fallback = setTimeout(render, 3000);
Promise.resolve()
    .then(() => initSecureSession())
    .catch(error => console.warn("Session start-up failed:", error))
    .finally(() => { clearTimeout(fallback); render(); });
