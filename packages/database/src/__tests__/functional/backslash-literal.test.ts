import { describe, expect, it } from "vitest";

import { ArrayParameterType } from "../../array-parameter-type";
import { AbstractMySQLPlatform } from "../../platforms/abstract-mysql-platform";
import { PostgreSQLPlatform } from "../../platforms/postgresql-platform";
import { useFunctionalTestCase } from "./_helpers/functional-test-case";

describe("Functional/BackslashLiteralTest", () => {
  const functional = useFunctionalTestCase();

  it("binds parameters placed after a literal ending in a backslash", async () => {
    const connection = functional.connection();
    const literal =
      connection.getDatabasePlatform() instanceof AbstractMySQLPlatform ? "'C:\\\\'" : "'C:\\'";

    for (const [first, second, params] of [
      [":a", ":b", { a: "one", b: "two" }],
      ["?", "?", ["one", "two"]],
    ] as const) {
      const row = await connection.fetchAssociative(
        `SELECT ${literal} AS v1, 'x' AS v2 WHERE 'one' = ${first} AND 'y' <> 'z' AND 'two' = ${second}`,
        Array.isArray(params) ? [...params] : { ...params },
      );
      expect(row).toEqual({ v1: "C:\\", v2: "x" });
    }
  });

  it("expands array parameters placed after a literal ending in a backslash", async () => {
    const connection = functional.connection();
    const literal =
      connection.getDatabasePlatform() instanceof AbstractMySQLPlatform ? "'C:\\\\'" : "'C:\\'";

    const value = await connection.fetchOne(
      `SELECT ${literal} AS v WHERE 'b' IN (:values) AND 'x' = 'x'`,
      { values: ["a", "b"] },
      { values: ArrayParameterType.STRING },
    );
    expect(value).toBe("C:\\");
  });

  it("supports PostgreSQL escape string literals", async ({ skip }) => {
    const connection = functional.connection();
    if (!(connection.getDatabasePlatform() instanceof PostgreSQLPlatform)) {
      skip();
    }

    const value = await connection.fetchOne(
      "SELECT E'it\\'s 5:30?' WHERE 'one' = :a AND 'x' <> 'y'",
      { a: "one" },
    );
    expect(value).toBe("it's 5:30?");
  });
});
