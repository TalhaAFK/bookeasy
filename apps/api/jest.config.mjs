/** Unit tests: fast, no database or Redis. */
export default {
  rootDir: 'src',
  testRegex: '.*\\.spec\\.ts$',
  moduleFileExtensions: ['ts', 'js', 'json'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/../tsconfig.json' }] },
  // Generated Prisma code uses ESM-style './file.js' imports for .ts files.
  moduleNameMapper: { '^(\\.{1,2}/.*)\\.js$': '$1' },
  testEnvironment: 'node',
  collectCoverageFrom: ['**/*.ts', '!generated/**', '!main.ts', '!**/*.module.ts'],
  coverageDirectory: '../coverage',
};
