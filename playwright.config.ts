import { defineConfig } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixtureOrigin } from "./tests/e2e/fixtures.ts";

const localStateDirectory = join(tmpdir(), `elfrontend-e2e-${randomUUID()}`);

export default defineConfig({
  testDir: "./tests/e2e",
  workers: process.env.CI ? 1 : undefined,
  use: { baseURL: fixtureOrigin },
  metadata: { localStateDirectory },
  webServer: {
    command: "node tests/e2e/test-server.ts",
    url: fixtureOrigin,
    env: { ELFRONTEND_PLAYWRIGHT_STATE: localStateDirectory },
    gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
  },
});
