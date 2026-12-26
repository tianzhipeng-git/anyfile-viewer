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
    files: ["viewer/plugins/**/*.{ts,tsx}"],
    rules: { "no-restricted-syntax": ["error", ...PLUGIN_INVARIANTS] },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "public/vendor/pdfjs/**",
    "public/vendor/libraw/**",
    "public/vendor/libheif/**",
    "public/vendor/ogv/**",
    "public/vendor/stet/**",
    "public/vendor/occt-import-js/**",
    "public/vendor/web-ifc/**",
    "public/vendor/laz-perf/**",
    "third_party/heif-wasm/**",
    "third_party/ffmpeg-playback/**",
    "public/vendor/ffmpeg-playback/**",
    "third_party/stet-wasm/**",
    "third_party/occt-import-js/**",
    "third_party/laz-perf/**",
    "third_party/libmobi/**",
    "third_party/comic-archive/**",
    "public/vendor/libmobi/**",
    "public/vendor/comic-archive/**",
    "third_party/libredwg/**",
    "third_party/mppgo/**",
    "third_party/libvisio/**",
    "third_party/libmspub/**",
    "third_party/libcdr/**",
    "third_party/djvulibre/**",
    "third_party/readstat/**",
    "public/vendor/readstat/**",
    "public/vendor/h5wasm/**",
    "public/vendor/libvisio/**",
    "public/vendor/libmspub/**",
    "public/vendor/libcdr/**",
    "public/vendor/mppgo/**",
    "public/vendor/libredwg/**",
    "public/vendor/djvulibre/**",
    "public/vendor/duckdb/**",
    "public/vendor/sqljs/**",
    "public/vendor/three/**",
    "next-env.d.ts",
    "services/feedback/dist/**",
    "services/feedback/worker-configuration.d.ts",
    "viewer/agent/dist/**",
    "**/.wrangler/**",
  ]),
]);

export default eslintConfig;
