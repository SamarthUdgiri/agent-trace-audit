import js from "@eslint/js";
import eslintConfigPrettier from "eslint-config-prettier";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/dist-report/**",
      "skills/*/scripts/audit.mjs",
      "playwright-report/**",
      "test-results/**",
      ".superpowers/**",
      "node_modules/**",
      "coverage/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["packages/core/src/**/*.ts"],
    languageOptions: {
      globals: globals.es2022,
    },
    rules: {
      "no-restricted-globals": [
        "error",
        "process",
        "Buffer",
        "__dirname",
        "__filename",
        "window",
        "document",
      ],
      "no-restricted-imports": [
        "error",
        {
          patterns: ["node:*"],
          paths: ["fs", "path", "os", "process", "child_process", "crypto", "url"],
        },
      ],
    },
  },
  {
    files: ["packages/core/tests/**/*.ts"],
    languageOptions: {
      globals: globals.es2022,
    },
  },
  {
    files: [
      "packages/cli/**/*.{ts,mts,mjs}",
      "*.config.{ts,mts,mjs}",
      "packages/*/vitest.config.ts",
    ],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    files: ["apps/web/**/*.{ts,tsx}"],
    ignores: ["apps/web/**/*.worker.ts"],
    languageOptions: {
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
    },
  },
  {
    files: ["apps/web/**/*.worker.ts"],
    languageOptions: {
      globals: globals.worker,
    },
  },
  eslintConfigPrettier,
);
