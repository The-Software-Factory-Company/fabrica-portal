import path from "node:path";
import { defineConfig } from "vitest/config";

// Access tests over HTTP against the built portal (next start), with the test database.
// Run them with npm run test:http, which builds first.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname) } },
  test: {
    include: ["tests/http/**/*.test.ts"],
    environment: "node",
    globalSetup: ["tests/setup/migrate.ts", "tests/setup/server.ts"],
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
