import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

import { expect, it } from "vitest";

it("loads the SQL Server driver under Node.js", () => {
  const cliPath = resolve(import.meta.dirname, "../../dist/cli.js");
  const result = spawnSync(process.execPath, [cliPath], {
    encoding: "utf8",
    env: {
      ...process.env,
      DATABASE_URL: "mssql://datazen:unused@127.0.0.1:1/datazen?encrypt=false",
    },
    input: "",
    timeout: 20_000,
  });

  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Failed to connect to 127.0.0.1:1");
}, 30_000);
