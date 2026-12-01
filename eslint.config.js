import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

export default defineConfig([
  globalIgnores(["dist", "src-tauri/target", "src-tauri/gen", "src/bindings"]),
  {
    files: ["**/*.{ts,tsx}"],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
    ],
    languageOptions: { globals: globals.browser },
    rules: {
      // 보안: 동적 코드 실행 금지
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      // 보안: HTML 문자열 삽입 금지. 테이블명·코멘트는 항상 텍스트로만 렌더링한다
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: "dangerouslySetInnerHTML은 쓰지 않는다. 텍스트로 렌더링한다.",
        },
        {
          selector: "AssignmentExpression[left.property.name=/^(innerHTML|outerHTML)$/]",
          message: "innerHTML/outerHTML 대입은 쓰지 않는다.",
        },
        {
          selector: "CallExpression[callee.property.name=/^(insertAdjacentHTML|write|writeln)$/]",
          message: "HTML 문자열을 DOM에 넣는 API는 쓰지 않는다.",
        },
      ],
    },
  },
]);
