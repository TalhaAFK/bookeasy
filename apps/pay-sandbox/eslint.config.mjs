import { nodeConfig } from '../../eslint.base.mjs';

export default [
  ...nodeConfig(import.meta.dirname),
  // node:test's describe() and it() return promises that the runner itself awaits.
  { files: ['**/*.test.ts'], rules: { '@typescript-eslint/no-floating-promises': 'off' } },
];
