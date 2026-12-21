import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import sqlite3 from "sqlite3";
import { describe, expect, it } from "vitest";
import type * as Main from "../../_index";
import type * as Exceptions from "../../exception/_index";
import type * as Platforms from "../../platforms/_index";
import type * as TypesModule from "../../types/_index";

const packageRoot = resolve(import.meta.dirname, "../../..");
const require = createRequire(import.meta.url);

type Format = "cjs" | "esm";

async function load<T>(format: Format, entry: string): Promise<T> {
  const file = resolve(packageRoot, "dist", `${entry}.${format === "cjs" ? "cjs" : "js"}`);
  return (format === "cjs" ? require(file) : await import(pathToFileURL(file).href)) as T;
}

/** Evaluates code in a new process so that no other entry point has been loaded. */
function runFresh(format: Format, entry: string, names: string, body: string): string {
  const specifier = `@ngandu-dev/database${entry}`;
  const code =
    format === "cjs"
      ? `const { ${names} } = require("${specifier}"); ${body}`
      : `import { ${names} } from "${specifier}"; ${body}`;
  const inputType = format === "cjs" ? "commonjs" : "module";

  return execFileSync(process.execPath, [`--input-type=${inputType}`, "-e", code], {
    cwd: packageRoot,
    encoding: "utf8",
  }).trim();
}

async function connect(format: Format): Promise<Main.Connection> {
  const { DriverManager } = await load<typeof Main>(format, "index");
  const client = await new Promise<sqlite3.Database>((done, reject) => {
    const database = new sqlite3.Database(":memory:", (error) =>
      error === null ? done(database) : reject(error),
    );
  });

  return DriverManager.getConnection({
    client: client as unknown as Record<string, unknown>,
    driver: "sqlite3",
    ownsClient: true,
  });
}

describe.each<Format>(["esm", "cjs"])("built package (%s)", (format) => {
  it("throws exceptions that match the exported classes", async () => {
    const exceptions = await load<typeof Exceptions>(format, "exception");
    const connection = await connect(format);

    try {
      await connection.executeStatement("CREATE TABLE items (id INTEGER PRIMARY KEY)");
      await connection.executeStatement("INSERT INTO items (id) VALUES (1)");
      const error = await connection
        .executeStatement("INSERT INTO items (id) VALUES (1)")
        .catch((reason: unknown) => reason);

      expect(error).toBeInstanceOf(exceptions.UniqueConstraintViolationException);
      expect(error).toBeInstanceOf(exceptions.DriverException);
      expect((error as Error).name).toBe("UniqueConstraintViolationException");
      expect(error).not.toBeInstanceOf(exceptions.DeadlockException);
    } finally {
      await connection.close();
    }
  });

  it("matches the documented transaction exception names", async () => {
    const exceptions = await load<typeof Exceptions>(format, "exception");
    const connection = await connect(format);

    try {
      await expect(connection.commit()).rejects.toBeInstanceOf(
        exceptions.NoActiveTransactionException,
      );
      await connection.beginTransaction();
      connection.setRollbackOnly();
      await expect(connection.commit()).rejects.toBeInstanceOf(exceptions.RollbackOnlyException);
      await connection.rollBack();
    } finally {
      await connection.close();
    }
  });

  it("exports the conversion exceptions thrown by types", async () => {
    const { Type, UnknownColumnType } = await load<typeof TypesModule>(format, "types");

    expect(() => Type.getType("missing")).toThrow(UnknownColumnType);
  });

  it("registers built-in types when only the types entry point is loaded", () => {
    const output = runFresh(
      format,
      "/types",
      "IntegerType, Type, Types",
      "console.log(Type.getType(Types.INTEGER) instanceof IntegerType);",
    );

    expect(output).toBe("true");
  });

  it("registers built-in types when only the main entry point is loaded", () => {
    const output = runFresh(
      format,
      "",
      "DriverManager",
      'const connection = DriverManager.getConnection({ driver: "sqlite3", client: {} });' +
        "console.log(connection.getDatabase());" +
        'console.log(typeof connection.convertToDatabaseValue === "function");',
    );

    expect(output.split("\n").at(-1)).toBe("true");
  });

  it("shares registered types between entry points", async () => {
    const { Type, StringType } = await load<typeof TypesModule>(format, "types");
    class UpperCaseType extends StringType {
      public override convertToNodeValue(value: unknown): unknown {
        return String(value).toUpperCase();
      }
    }
    Type.addType("upper_case", UpperCaseType);
    const connection = await connect(format);

    try {
      await connection.resolveDatabasePlatform();
      expect(connection.convertToNodeValue("abc", "upper_case")).toBe("ABC");
    } finally {
      await connection.close();
    }
  });

  it("keeps default expressions unquoted", async () => {
    const { MySQLPlatform, SQLitePlatform } = await load<typeof Platforms>(format, "platforms");
    const { Type, Types } = await load<typeof TypesModule>(format, "types");

    for (const platform of [new MySQLPlatform(), new SQLitePlatform()]) {
      const declare = (type: string, value: unknown) =>
        platform.getDefaultValueDeclarationSQL({ default: value, type: Type.getType(type) });

      expect(declare(Types.DATETIME_MUTABLE, "CURRENT_TIMESTAMP")).toBe(
        " DEFAULT CURRENT_TIMESTAMP",
      );
      expect(declare(Types.DATE_IMMUTABLE, "CURRENT_DATE")).toBe(" DEFAULT CURRENT_DATE");
      expect(declare(Types.TIME_MUTABLE, "CURRENT_TIME")).toBe(" DEFAULT CURRENT_TIME");
      expect(declare(Types.INTEGER, 5)).toBe(" DEFAULT 5");
      expect(declare(Types.BOOLEAN, true)).toBe(" DEFAULT 1");
      expect(declare(Types.STRING, "CURRENT_TIMESTAMP")).toBe(" DEFAULT 'CURRENT_TIMESTAMP'");
    }
  });

  it("recognises MariaDB platforms after minification", async () => {
    const { MariaDB110700Platform, MySQL84Platform } = await load<typeof Platforms>(
      format,
      "platforms",
    );

    expect(new MariaDB110700Platform().isMariaDB()).toBe(true);
    expect(new MySQL84Platform().isMariaDB()).toBe(false);
  });
});
