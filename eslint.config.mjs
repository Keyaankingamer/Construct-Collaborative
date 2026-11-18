// Lint: `npm run lint`. Type-aware rules are left out to keep it fast; `npm run typecheck` covers types.
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import globals from "globals";

export default tseslint.config(
  { ignores: ["**/dist/**", "node_modules/**", "app/src-tauri/target/**", "app/src-tauri/gen/**", "tools/devrelay/main.min.js", "addon/c3runtime/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node, SDK: "readonly" } },
    rules: {
      "@typescript-eslint/no-explicit-any": "off", // tests poke at protocol messages
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "no-empty": ["error", { allowEmptyCatch: true }],
      "@typescript-eslint/no-unused-expressions": ["error", { allowShortCircuit: true, allowTernary: true }],
      // Construct shows a crash dialog for any unhandled rejection (D19): floating promises must go
      // through quiet() — enforced in review; the type-aware rule would need full type info.
    },
  },
);
