import coreWebVitals from 'eslint-config-next/core-web-vitals';
import typescript from 'eslint-config-next/typescript';

/** Next 16 ships flat configs, so they are spread directly. */
const config = [
  {
    ignores: [
      '.next/**',
      '.next-*/**',
      'dist/**',
      'node_modules/**',
      'src/generated/**',
      'docs/**',
      'public/wizmoni-sdk/**',
      '.wizmoni/**',
    ],
  },
  ...coreWebVitals,
  ...typescript,
  {
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
];

export default config;
