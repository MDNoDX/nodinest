import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    // The installed apps have their own tools.
    "apps/**",
    // pdf.js worker + decoders copied by scripts/assets/copy-pdfjs.mjs
    "public/pdfjs/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    ".next-build/**",
    ".next-e2e/**",
    "playwright-report/**",
    "test-results/**",
  ]),
]);

export default eslintConfig;
