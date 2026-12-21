import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Connection } from "../../connection";
import { DriverManager } from "../../driver-manager";
import { ConnectionLost } from "../../exception/connection-lost";
import { DeadlockException } from "../../exception/deadlock-exception";
import { DriverException } from "../../exception/driver-exception";
import { ForeignKeyConstraintViolationException } from "../../exception/foreign-key-constraint-violation-exception";
import { AbstractMySQLPlatform } from "../../platforms/abstract-mysql-platform";
import { PostgreSQLPlatform } from "../../platforms/postgresql-platform";
import { SQLitePlatform } from "../../platforms/sqlite-platform";
import { SQLServerPlatform } from "../../platforms/sqlserver-platform";
import { createFunctionalDriverManagerParams } from "./_helpers/functional-connection-factory";
import { useFunctionalTestCase } from "./_helpers/functional-test-case";

describe("Functional/TransactionFailureTest", () => {
  const functional = useFunctionalTestCase();
  let connection: Connection;

  beforeEach(async () => {
    connection = functional.connection();
    await functional.dropTableIfExists("tx_failure_child");
    await functional.dropTableIfExists("tx_failure");
    await connection.executeStatement(
      `CREATE TABLE tx_failure (id INTEGER NOT NULL PRIMARY KEY, val INTEGER NOT NULL)${
        connection.getDatabasePlatform() instanceof AbstractMySQLPlatform ? " ENGINE=InnoDB" : ""
      }`,
    );
  });

  afterEach(async () => {
    while (connection.isTransactionActive()) {
      await connection.rollBack();
    }
    await functional.dropTableIfExists("tx_failure_child");
    await functional.dropTableIfExists("tx_failure");
  });

  it("keeps the transaction open after a permission error", async ({ skip }) => {
    if (!(connection.getDatabasePlatform() instanceof AbstractMySQLPlatform)) {
      skip();
    }

    await expectTransactionToSurvive(connection, "SELECT * FROM mysql.user");
  });

  it("keeps the transaction open after a request timeout", async ({ skip }) => {
    if (!(connection.getDatabasePlatform() instanceof SQLServerPlatform)) {
      skip();
    }

    // The mssql request timeout defaults to 15 seconds.
    await expectTransactionToSurvive(connection, "WAITFOR DELAY '00:00:30'");
  }, 40_000);

  it("ends the transaction when a deferred constraint makes commit fail", async ({ skip }) => {
    const platform = connection.getDatabasePlatform();
    if (platform instanceof SQLitePlatform) {
      await connection.executeStatement("PRAGMA foreign_keys = ON");
    } else if (!(platform instanceof PostgreSQLPlatform)) {
      skip();
    }

    await connection.executeStatement(
      "CREATE TABLE tx_failure_child (parent INTEGER REFERENCES tx_failure (id) DEFERRABLE INITIALLY DEFERRED)",
    );

    await expect(
      connection.transactional(async (target) => {
        await target.executeStatement("INSERT INTO tx_failure_child (parent) VALUES (42)");
      }),
    ).rejects.toBeInstanceOf(ForeignKeyConstraintViolationException);
    expect(connection.isTransactionActive()).toBe(false);

    await connection.transactional(async (target) => {
      await target.executeStatement("INSERT INTO tx_failure (id, val) VALUES (1, 1)");
    });
    expect(await count(connection, "tx_failure")).toBe(1);
    expect(await count(connection, "tx_failure_child")).toBe(0);
  });

  it("reports the deadlock and leaves the victim usable", async ({ skip }) => {
    if (connection.getDatabasePlatform() instanceof SQLitePlatform) {
      skip();
    }

    await connection.executeStatement("INSERT INTO tx_failure (id, val) VALUES (1, 0)");
    await connection.executeStatement("INSERT INTO tx_failure (id, val) VALUES (2, 0)");

    const other = await functional.createConnection();
    try {
      const locked = barrier(2);
      const run = (target: Connection, first: number, second: number) =>
        target.transactional(async (outer) => {
          await outer.executeStatement(`UPDATE tx_failure SET val = val + 1 WHERE id = ${first}`);
          await locked();
          await outer.transactional(async (inner) => {
            await inner.executeStatement(
              `UPDATE tx_failure SET val = val + 1 WHERE id = ${second}`,
            );
          });
        });

      const results = await Promise.allSettled([run(connection, 1, 2), run(other, 2, 1)]);
      const failures = results.filter((result) => result.status === "rejected");

      expect(failures).toHaveLength(1);
      expect(failures[0]?.reason).toBeInstanceOf(DeadlockException);

      for (const target of [connection, other]) {
        expect(target.isTransactionActive()).toBe(false);
        await target.transactional(async (retry) => {
          await retry.executeStatement("UPDATE tx_failure SET val = val + 1 WHERE id = 1");
        });
      }
      expect(Number(await connection.fetchOne("SELECT val FROM tx_failure WHERE id = 1"))).toBe(3);
    } finally {
      await other.close();
    }
  }, 30_000);

  it("returns pooled connections after losing them inside a transaction", async ({ skip }) => {
    const platform = connection.getDatabasePlatform();
    let kill: string;
    let identify: string;
    if (platform instanceof AbstractMySQLPlatform) {
      identify = "SELECT CONNECTION_ID()";
      kill = "KILL ";
    } else if (platform instanceof PostgreSQLPlatform) {
      identify = "SELECT pg_backend_pid()";
      kill = "SELECT pg_terminate_backend(";
    } else {
      skip();
      return;
    }

    const dedicated = DriverManager.getConnection(
      await createFunctionalDriverManagerParams(functional.getTarget(), "pool"),
    );
    try {
      // More iterations than any default pool size: a leaked connection would block the loop.
      for (let index = 0; index < 12; index += 1) {
        await dedicated.beginTransaction();
        const id = String(await dedicated.fetchOne(identify));
        await connection.executeStatement(kill + id + (kill.endsWith("(") ? ")" : ""));
        await expect(dedicated.fetchOne(identify)).rejects.toBeInstanceOf(ConnectionLost);
        expect(dedicated.isTransactionActive()).toBe(false);
      }
      expect(Number(await dedicated.fetchOne("SELECT 1"))).toBe(1);
    } finally {
      await dedicated.close();
    }
  }, 20_000);
});

async function expectTransactionToSurvive(connection: Connection, failingSql: string) {
  await connection.beginTransaction();
  await connection.executeStatement("INSERT INTO tx_failure (id, val) VALUES (1, 1)");
  await expect(connection.executeQuery(failingSql)).rejects.toBeInstanceOf(DriverException);

  expect(connection.getTransactionNestingLevel()).toBe(1);
  await connection.executeStatement("INSERT INTO tx_failure (id, val) VALUES (2, 2)");
  await connection.rollBack();

  expect(await count(connection, "tx_failure")).toBe(0);
}

async function count(connection: Connection, table: string): Promise<number> {
  return Number(await connection.fetchOne(`SELECT COUNT(*) FROM ${table}`));
}

function barrier(size: number): () => Promise<void> {
  let waiting = 0;
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });

  return async () => {
    waiting += 1;
    if (waiting === size) {
      open();
    }
    await opened;
  };
}
