import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import tseslint from "typescript-eslint";

const PLUGIN_INVARIANTS = [
  {
    selector: "MemberExpression[object.name='navigator'][property.name='language']",
    message: "Plugins must use the `locale` from the viewer context, not navigator.language.",
  },
  {
    selector: "CallExpression[callee.property.name='startsWith'][arguments.0.value=/^zh/i]",
    message: "Plugins must route locale selection through @anyfile/i18n, not startsWith(\"zh\").",
  },
  {
    selector: "AssignmentExpression[left.property.name='innerHTML']",
    message: "Do not assign innerHTML directly; build DOM with textContent or sanitize inside a <template>.",
  },
  {
    selector: "FunctionDeclaration[id.name='isAbortError'], VariableDeclarator[id.name='isAbortError']",
    message: "Use isViewerAbortError from @anyfile/viewer-protocol instead of a local isAbortError copy.",
  },
];

const TEST_INVARIANTS = [
  {
    selector: "MemberExpression[object.name=/^(it|describe|test)$/][property.name=/^(skip|only|todo)$/]",
    message: "Do not commit focused or skipped tests (.skip, .only, .todo).",
  },
];

const PROBE_FORBIDDEN_GLOBALS = [
  "window",
  "document",
  "DOMParser",
  "navigator",
  "Worker",
  "OffscreenCanvas",
  "localStorage",
  "sessionStorage",
  "XMLHttpRequest",
  "HTMLElement",
  "HTMLCanvasElement",
].map((name) => ({
  name,
  message: `probe.ts runs in both browser and Node/Agent hosts and must not access browser-only global "${name}".`,
}));

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["viewer/**/*.{ts,tsx}", "src/**/*.{ts,tsx}"],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
    },
  },
  {
    files: ["**/*.test.{ts,tsx}"],
    rules: { "no-restricted-syntax": ["error", ...TEST_INVARIANTS] },
  },
  {
    files: ["viewer/plugins/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: { "no-restricted-syntax": ["error", ...PLUGIN_INVARIANTS] },
  },
  {
    files: ["viewer/plugins/**/*.test.{ts,tsx}"],
    rules: { "no-restricted-syntax": ["error", ...PLUGIN_INVARIANTS, ...TEST_INVARIANTS] },
  },
  {
    files: ["viewer/plugins/*/src/probe.ts"],
    rules: { "no-restricted-globals": ["error", ...PROBE_FORBIDDEN_GLOBALS] },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "public/vendor/**",
    "third_party/**",
    "next-env.d.ts",
    "services/feedback/dist/**",
    "services/feedback/worker-configuration.d.ts",
    "viewer/agent/dist/**",
    "**/.wrangler/**",
  ]),
]);

export default eslintConfig;
