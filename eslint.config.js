import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'test/artifacts', 'android/**/build'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ['android/**/*.mjs'], rules: { 'no-undef': 'off' } },
  { rules: { 'no-empty': ['error', { allowEmptyCatch: true }] } },
);
