import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["shared/test/**/*.test.ts", "server/test/**/*.test.ts", "core/test/**/*.test.ts", "app/test/**/*.test.ts"],
  },
});
