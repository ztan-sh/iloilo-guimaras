import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";

// Errors catch real bugs (undefined names, broken hook order). Style and
// unused-code findings are warnings so they never block a release.
export default [
    { ignores: ["dist/**", "android/**", "node_modules/**", "src/pages/Admin/AdminDashboard.jsx",
        // Older passenger web pages that are no longer routed in App.jsx.
        "src/pages/passenger/Payment.jsx"] },
    js.configs.recommended,
    {
        files: ["**/*.{js,jsx,mjs}"],
        languageOptions: {
            ecmaVersion: "latest",
            sourceType: "module",
            globals: { ...globals.browser, ...globals.node },
            parserOptions: { ecmaFeatures: { jsx: true } }
        },
        plugins: { "react-hooks": reactHooks },
        rules: {
            "react-hooks/rules-of-hooks": "error",
            "react-hooks/exhaustive-deps": "warn",
            "no-unused-vars": ["warn", { varsIgnorePattern: "^[A-Z_]", argsIgnorePattern: "^_", caughtErrors: "none" }],
            "no-empty": ["warn", { allowEmptyCatch: true }],
            "no-useless-escape": "warn",
            "no-case-declarations": "warn",
            "no-prototype-builtins": "warn"
        }
    }
];
