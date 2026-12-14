import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import App from "./App";
import { initSecureSession } from "./services/secureSession";

import "./index.css";

// Load the saved sign-in from secure storage before the first screen, so the
// app can restore the session straight away (instant on the website).
initSecureSession().finally(() => {
    ReactDOM.createRoot(document.getElementById("root")).render(
        <React.StrictMode>
            <BrowserRouter>
                <App />
            </BrowserRouter>
        </React.StrictMode>
    );
});
