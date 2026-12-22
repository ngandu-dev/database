import { inspect } from "node:util";

import mssql from "mssql";
import mysql from "mysql2/promise";
import pg from "pg";
import { describe, expect, it } from "vitest";

import { redactConnectionParams } from "../../logging/redact-connection-params";

const SECRET = "s3cr3t/p@ss";

function dump(value: unknown): string {
  return inspect(value, { depth: null, getters: true, showHidden: true });
}

describe("redactConnectionParams", () => {
  it("does not expose the credentials of real clients and pools", async () => {
    const config = { host: "127.0.0.1", password: SECRET, user: "app" };
    const mysqlPool = mysql.createPool(config);
    const pgPool = new pg.Pool(config);
    const pgClient = new pg.Client(config);
    const mssqlPool = new mssql.ConnectionPool({ ...config, server: "127.0.0.1" });

    const redacted = redactConnectionParams({
      client: pgClient,
      connection: mssqlPool,
      nested: { pool: mysqlPool },
      pool: pgPool,
    });

    expect(dump(mysqlPool)).toContain(SECRET);
    expect(dump(redacted)).not.toContain(SECRET);
    expect(redacted.client).toBe("[Client]");
    await Promise.all([mysqlPool.end(), pgPool.end()]);
  });

  it("redacts nested credentials and keeps the other parameters", () => {
    const params = {
      driver: "mysql2",
      password: SECRET,
      port: 3306,
      primary: { host: "primary", password: SECRET },
      replica: [{ host: "replica", password: SECRET }],
      ssl: { key: SECRET, passphrase: SECRET, rejectUnauthorized: true },
    };

    expect(redactConnectionParams(params)).toEqual({
      driver: "mysql2",
      password: "<redacted>",
      port: 3306,
      primary: { host: "primary", password: "<redacted>" },
      replica: [{ host: "replica", password: "<redacted>" }],
      ssl: { key: "<redacted>", passphrase: "<redacted>", rejectUnauthorized: true },
    });
    expect(params.primary.password).toBe(SECRET);
  });

  it.each([
    "accessToken",
    "accountKey",
    "clientSecret",
    "connectionString",
    "passwd",
    "privateKey",
    "pwd",
  ])("redacts %s", (key) => {
    expect(redactConnectionParams({ [key]: SECRET })).toEqual({ [key]: "<redacted>" });
  });

  it("redacts passwords in URLs", () => {
    expect(
      redactConnectionParams({
        plain: "https://example.com/a:b",
        query: "postgres://host/app?user=app&password=hunter2&ssl=1",
        url: `mysql://app:${SECRET}@host:3306/app`,
      }),
    ).toEqual({
      plain: "https://example.com/a:b",
      query: "postgres://host/app?user=app&password=<redacted>&ssl=1",
      url: "mysql://app:<redacted>@host:3306/app",
    });
  });

  it("handles functions and circular references", () => {
    const options: Record<string, unknown> = { authenticate: () => SECRET };
    options.self = options;

    expect(redactConnectionParams({ options })).toEqual({
      options: { authenticate: "[Function]", self: "[Circular]" },
    });
  });
});
