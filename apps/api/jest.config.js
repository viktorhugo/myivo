/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  // *.e2e-spec.ts (convención de NestJS para tests de integración, p. ej.
  // aislamiento-cuentas.e2e-spec.ts) NO calza con *.spec.ts — "-spec.ts" no
  // termina en ".spec.ts" (el carácter antes de "spec" es un guion, no un
  // punto). Hace falta el patrón aparte, no alcanza con el genérico.
  testMatch: [
    '<rootDir>/test/**/*.spec.ts',
    '<rootDir>/test/**/*.e2e-spec.ts',
    '<rootDir>/src/**/*.spec.ts',
  ],
  // Creates and migrates the `<db>_test` database once per run.
  globalSetup: '<rootDir>/test/global-setup.ts',
  // Points tests at `<db>_test` and fixes env before ConfigModule reads `.env`.
  setupFiles: ['<rootDir>/test/jest.setup.ts'],
  // Runs after the framework is installed (so `expect.getState().testPath`
  // exists) but before the test file is loaded (so it still beats the env
  // validation that `ConfigModule.forRoot()` does at import time).
  setupFilesAfterEnv: ['<rootDir>/test/worker-por-archivo.ts'],
  // better-auth (y better-call, del que depende) se publican solo como ESM
  // (.mjs, sin build CJS) — Jest en modo CommonJS no puede requerirlos tal
  // cual ("Cannot use import statement outside a module"). transform agrega
  // babel-jest para .m?js (además del propio de ts-jest para .ts, que el
  // preset ya trae); transformIgnorePatterns vacío para que Jest no se salte
  // node_modules — enumerar a mano cada paquete ESM transitivo de
  // better-auth sería fácil de romper con la próxima actualización.
  transform: {
    // tsconfig.spec.json sets isolatedModules (file-by-file transpile): with
    // "module": "NodeNext" a full program fails to resolve some cross-file
    // types (e.g. sharp's merged namespace). Full type-checking stays in
    // `pnpm typecheck`.
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
    '^.+\\.m?jsx?$': 'babel-jest',
  },
  transformIgnorePatterns: [],
};
