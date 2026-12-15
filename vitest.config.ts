import path from "node:path";
import { defineConfig } from "vitest/config";

// Tests run against the real test database (fabrica_portal_test), one file at a time
// because they share it. Run them with npm test, which sets the connection.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname) } },
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: ["tests/http/**"],
    environment: "node",
    globalSetup: ["tests/setup/migrate.ts"],
    fileParallelism: false,
  },
});
