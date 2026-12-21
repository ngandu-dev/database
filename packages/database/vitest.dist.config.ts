import { defineConfig } from "vitest/config";

// Runs against the built package: minification and entry-point bugs do not show up in source tests.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/__tests__/package/**/*.test.ts"],
    server: { deps: { external: [/\/dist\//] } },
  },
});
