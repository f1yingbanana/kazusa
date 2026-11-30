import js from "@eslint/js";
import vitest from "@vitest/eslint-plugin";
import prettier from "eslint-config-prettier/flat";
import tailwindcss from "eslint-plugin-tailwindcss";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import typescript from "typescript-eslint";

const TEST_FILES = ["**/*.test.ts", "**/*.test.tsx"];

/** The Next.js client: browser code, Tailwind classes, vitest unit tests. */
export default defineConfig([
  globalIgnores([
    ".next/",
    // Other build outputs (`KAZUSA_DIST_DIR`, e.g. `.next-lab`), gitignored too.
    ".next-*/",
    "next-env.d.ts",
    "node_modules/",
    "test-results/",
    "**/*.tsbuildinfo",
  ]),

  js.configs.recommended,
  { languageOptions: { globals: { ...globals.browser, ...globals.node } } },

  typescript.configs.recommendedTypeChecked,
  {
    rules: {
      "@typescript-eslint/no-misused-promises": [
        "error",
        { checksVoidReturn: false },
      ],
      "@typescript-eslint/require-await": "off",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", ignoreRestSiblings: true },
      ],
    },
  },
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },

  // eslint-plugin-tailwindcss config (Tailwind v4 reads the CSS entry file)
  {
    ...tailwindcss.configs.recommended,
    settings: {
      tailwindcss: {
        cssConfigPath: `${import.meta.dirname}/app/globals.css`,
      },
    },
  },

  // Keep ui/ generic on ui-sdk and features/ built only from ui/.
  {
    files: ["ui/**", "features/**", "app/**"],
    rules: {
      // Its fix rewrites leading-[1.4] as leading-1.4, a spacing multiple in v4.
      "tailwindcss/no-unnecessary-arbitrary-value": "off",
      // Existing ui/ and features/ intentionally use rounded-[1rem] etc.
      "tailwindcss/enforces-shorthand": "off",
    },
  },
  {
    files: ["ui/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/*", "@kazusa/*", "nuqs", "swr", "zustand"],
              message:
                "ui/ is a generic component library: it knows nothing about Kazusa or its data.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["features/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@ui-sdk/*"],
              message: "Build from ui/, which wraps ui-sdk in our look.",
            },
          ],
        },
      ],
    },
  },

  { files: TEST_FILES, ...vitest.configs.recommended },
  {
    files: TEST_FILES,
    rules: {
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-return": "off",
      "@typescript-eslint/unbound-method": "off",
    },
  },
  {
    files: ["**/*.{js,mjs,cjs}"],
    ...typescript.configs.disableTypeChecked,
  },

  prettier,
]);
