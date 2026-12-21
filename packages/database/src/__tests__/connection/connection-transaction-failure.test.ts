import { describe, expect, it } from "vitest";

import { Configuration } from "../../configuration";
import { Connection } from "../../connection";
import { PrimaryReadReplicaConnection } from "../../connections/primary-read-replica-connection";
import { MSSQLConnection } from "../../driver/mssql/connection";
import { MSSQLDriver } from "../../driver/mssql/driver";
import { MySQL2Driver } from "../../driver/mysql2/driver";
import { PgDriver } from "../../driver/pg/driver";
import { CommitFailedRollbackOnly } from "../../exception/commit-failed-rollback-only";
import { ConnectionException } from "../../exception/connection-exception";
import { ConnectionLost } from "../../exception/connection-lost";
import { DeadlockException } from "../../exception/deadlock-exception";

type Fail = (sql: string) => unknown;

/** Records on which connection every statement runs. */
class FakeServer {
  public readonly log: string[] = [];
  public fail: Fail = () => undefined;
  private transactions = 0;

  public async run(target: string, sql: string): Promise<void> {
    this.log.push(`${target}: ${sql}`);
    const error = this.fail(sql);
    if (error !== undefined) {
      throw error;
    }
  }

  public nextTransaction(): string {
    this.transactions += 1;
    return `tx${this.transactions}`;
  }
}

function mssqlPool(server: FakeServer) {
  const request = (target: string) => {
    const instance = {
      input: () => instance,
      query: async (sql: string) => {
        await server.run(target, sql);
        return { recordset: [], rowsAffected: [1] };
      },
    };
    return instance;
  };

  return {
    request: () => request("pool"),
    transaction: () => {
      const name = server.nextTransaction();
      return {
        begin: () => server.run(name, "BEGIN"),
        commit: () => server.run(name, "COMMIT"),
        request: () => request(name),
        rollback: () => server.run(name, "ROLLBACK"),
      };
    },
  };
}

function mysqlPool(server: FakeServer) {
  const execute = (target: string) => async (sql: string) => {
    await server.run(target, sql);
    return [{ affectedRows: 1 }, undefined];
  };

  return {
    getConnection: async () => {
      const name = server.nextTransaction();
      return {
        beginTransaction: () => server.run(name, "BEGIN"),
        commit: () => server.run(name, "COMMIT"),
        destroy: () => void server.log.push(`${name}: destroyed`),
        execute: execute(name),
        query: execute(name),
        release: () => void server.log.push(`${name}: released`),
        rollback: () => server.run(name, "ROLLBACK"),
      };
    },
    query: execute("pool"),
  };
}

function pgPool(server: FakeServer) {
  const query = (target: string) => async (sql: string) => {
    await server.run(target, sql);
    return { rowCount: 1, rows: [] };
  };

  return {
    connect: async () => {
      const name = server.nextTransaction();
      return {
        query: query(name),
        release: (destroy?: boolean) =>
          void server.log.push(`${name}: ${destroy ? "destroyed" : "released"}`),
      };
    },
    query: query("pool"),
  };
}

function mssql(server: FakeServer, configuration?: Configuration) {
  return new Connection(
    { pool: mssqlPool(server), serverVersion: "16.0" },
    new MSSQLDriver(),
    configuration,
  );
}

function mysql(server: FakeServer, configuration?: Configuration) {
  return new Connection(
    { pool: mysqlPool(server), serverVersion: "8.4.0" },
    new MySQL2Driver(),
    configuration,
  );
}

function pg(server: FakeServer) {
  return new Connection({ pool: pgPool(server), serverVersion: "16.0" }, new PgDriver());
}

function driverError(message: string, properties: Record<string, unknown>): Error {
  return Object.assign(new Error(message), properties);
}

describe("Connection transaction failures", () => {
  it("runs statements inside the transaction after a SQL Server request timeout", async () => {
    const server = new FakeServer();
    server.fail = (sql) =>
      sql === "SLOW" ? driverError("Timeout", { code: "ETIMEOUT" }) : undefined;
    const connection = mssql(server);

    await connection.beginTransaction();
    await expect(connection.executeStatement("SLOW")).rejects.toBeInstanceOf(ConnectionException);
    await connection.executeStatement("NEXT");
    await connection.rollBack();

    expect(server.log).toEqual(["tx1: BEGIN", "tx1: SLOW", "tx1: NEXT", "tx1: ROLLBACK"]);
  });

  it("keeps the transaction and releases the connection after a MySQL permission error", async () => {
    const server = new FakeServer();
    server.fail = (sql) => (sql === "DENIED" ? driverError("denied", { errno: 1142 }) : undefined);
    const connection = mysql(server);

    await connection.beginTransaction();
    await expect(connection.executeStatement("DENIED")).rejects.toBeInstanceOf(ConnectionException);
    expect(connection.getTransactionNestingLevel()).toBe(1);
    await connection.rollBack();

    expect(server.log.slice(-2)).toEqual(["tx1: ROLLBACK", "tx1: released"]);
  });

  it("reports the deadlock when SQL Server has already rolled back", async () => {
    const server = new FakeServer();
    server.fail = (sql) => {
      if (sql === "VICTIM") {
        return driverError("deadlock", { code: "EREQUEST", number: 1205 });
      }
      return sql === "ROLLBACK" ? driverError("aborted", { code: "EABORT" }) : undefined;
    };
    const connection = mssql(server);

    await expect(
      connection.transactional((target) => target.executeStatement("VICTIM")),
    ).rejects.toBeInstanceOf(DeadlockException);

    server.fail = () => undefined;
    await connection.transactional((target) => target.executeStatement("RETRY"));
    expect(server.log.slice(-3)).toEqual(["tx2: BEGIN", "tx2: RETRY", "tx2: COMMIT"]);
  });

  it("can start a new SQL Server transaction after a failed commit", async () => {
    const server = new FakeServer();
    server.fail = (sql) =>
      sql === "COMMIT" ? driverError("aborted", { code: "EABORT" }) : undefined;
    const connection = mssql(server);

    await expect(connection.transactional(async () => undefined)).rejects.toThrow("aborted");

    server.fail = () => undefined;
    await connection.transactional(async () => undefined);
    expect(server.log.slice(-2)).toEqual(["tx2: BEGIN", "tx2: COMMIT"]);
  });

  it("commits only after pending SQL Server requests", async () => {
    const server = new FakeServer();
    const connection = new MSSQLConnection(mssqlPool(server), false);

    await connection.beginTransaction();
    await Promise.all([connection.exec("PENDING"), connection.commit()]);

    expect(server.log).toEqual(["tx1: BEGIN", "tx1: PENDING", "tx1: COMMIT"]);
  });

  it.each([
    ["mysql2", mysql],
    ["pg", pg],
  ])("discards the %s connection when ending the transaction fails", async (_name, create) => {
    for (const operation of ["COMMIT", "ROLLBACK"]) {
      const server = new FakeServer();
      server.fail = (sql) => (sql === operation ? new Error("unknown outcome") : undefined);
      const connection = create(server);

      await connection.beginTransaction();
      await expect(
        operation === "COMMIT" ? connection.commit() : connection.rollBack(),
      ).rejects.toThrow("unknown outcome");

      expect(server.log.at(-1)).toBe("tx1: destroyed");
      expect(connection.isTransactionActive()).toBe(false);
    }
  });

  it.each([
    ["mysql2", mysql],
    ["pg", pg],
    ["mssql", mssql],
  ])("leaves no open transaction when %s cannot begin one", async (_name, create) => {
    const server = new FakeServer();
    server.fail = (sql) => (sql === "BEGIN" ? new Error("cannot begin") : undefined);
    const connection = create(server);

    await expect(connection.beginTransaction()).rejects.toThrow("cannot begin");
    expect(connection.getTransactionNestingLevel()).toBe(0);

    server.fail = () => undefined;
    await connection.beginTransaction();
    expect(server.log.at(-1)).toBe("tx2: BEGIN");
  });

  it.each([
    ["mysql2", mysql],
    ["pg", pg],
  ])("rolls back before returning the %s connection on close", async (_name, create) => {
    const server = new FakeServer();
    const connection = create(server);

    await connection.beginTransaction();
    await connection.close();

    expect(server.log.slice(-2)).toEqual(["tx1: ROLLBACK", "tx1: released"]);
  });

  it.each([
    ["mysql2", mysql, driverError("read ECONNRESET", { code: "ECONNRESET", errno: -54 })],
    ["pg", pg, driverError("read ECONNRESET", { code: "ECONNRESET", errno: -54 })],
    ["mssql", mssql, driverError("Connection lost", { code: "ESOCKET", name: "RequestError" })],
  ])("ends the transaction when the %s connection is lost", async (_name, create, error) => {
    const server = new FakeServer();
    server.fail = () => error;
    const connection = create(server);
    server.fail = (sql) => (sql === "BEGIN" ? undefined : error);

    await connection.beginTransaction();
    await expect(connection.executeStatement("LOST")).rejects.toBeInstanceOf(ConnectionLost);
    expect(connection.isTransactionActive()).toBe(false);
    await Promise.resolve();
    expect(server.log).toContain("tx1: ROLLBACK");

    server.fail = () => undefined;
    await connection.beginTransaction();
    expect(server.log.at(-1)).toBe("tx2: BEGIN");
  });

  it("does not treat a failed SQL Server connection attempt as a lost connection", async () => {
    const server = new FakeServer();
    server.fail = () => driverError("refused", { code: "ESOCKET", name: "ConnectionError" });

    const error = await mssql(server)
      .executeStatement("ANY")
      .catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(ConnectionException);
    expect(error).not.toBeInstanceOf(ConnectionLost);
  });

  it("keeps the outer transaction when a nested commit fails", async () => {
    const server = new FakeServer();
    server.fail = (sql) =>
      sql.startsWith("RELEASE") ? driverError("no savepoint", { errno: 1305 }) : undefined;
    const connection = mysql(server);

    await connection.transactional(async (outer) => {
      await expect(outer.transactional(async () => undefined)).rejects.toThrow("no savepoint");
      expect(outer.getTransactionNestingLevel()).toBe(1);
      await outer.executeStatement("OUTER");
    });

    expect(server.log.slice(-3)).toEqual(["tx1: OUTER", "tx1: COMMIT", "tx1: released"]);
  });

  it("refuses to commit the outer transaction when a nested rollback fails", async () => {
    const server = new FakeServer();
    server.fail = (sql) =>
      sql.startsWith("ROLLBACK TO") ? driverError("no savepoint", { errno: 1305 }) : undefined;
    const connection = mysql(server);

    await expect(
      connection.transactional(async (outer) => {
        await expect(
          outer.transactional(async () => {
            throw new Error("inner");
          }),
        ).rejects.toThrow("inner");
      }),
    ).rejects.toBeInstanceOf(CommitFailedRollbackOnly);

    expect(server.log.slice(-2)).toEqual(["tx1: ROLLBACK", "tx1: released"]);
    expect(connection.isTransactionActive()).toBe(false);
  });

  it("starts a new transaction after a failed commit when auto-commit is disabled", async () => {
    const server = new FakeServer();
    server.fail = (sql) => (sql === "COMMIT" ? new Error("commit failed") : undefined);
    const connection = mysql(server, new Configuration({ autoCommit: false }));

    await connection.executeStatement("FIRST");
    await expect(connection.commit()).rejects.toThrow("commit failed");
    expect(connection.getTransactionNestingLevel()).toBe(1);
    await connection.executeStatement("SECOND");

    expect(server.log.at(-1)).toBe("tx2: SECOND");
  });

  it("opens one transaction when the first calls run concurrently", async () => {
    const server = new FakeServer();
    const connection = mysql(server, new Configuration({ autoCommit: false }));

    await Promise.all([connection.connect(), connection.connect(), connection.connect()]);

    expect(server.log).toEqual(["tx1: BEGIN"]);
    expect(connection.getTransactionNestingLevel()).toBe(1);
  });

  it("reconnects after the first connection attempt fails", async () => {
    const server = new FakeServer();
    server.fail = () => driverError("refused", { code: "ECONNREFUSED", errno: -61 });
    const connection = new Connection({ pool: mysqlPool(server) }, new MySQL2Driver());

    await expect(connection.connect()).rejects.toBeInstanceOf(ConnectionException);
    expect(connection.isConnected()).toBe(false);
  });

  it("does not reuse a lost primary connection", async () => {
    const server = new FakeServer();
    const connection = new PrimaryReadReplicaConnection(
      {
        primary: { pool: mysqlPool(server) },
        replica: [{ pool: mysqlPool(server) }],
        serverVersion: "8.4.0",
      },
      new MySQL2Driver(),
    );
    await connection.connect();
    await connection.beginTransaction();
    server.fail = () => driverError("gone", { errno: 2006 });
    await expect(connection.executeStatement("LOST")).rejects.toBeInstanceOf(ConnectionLost);

    server.fail = () => undefined;
    await connection.beginTransaction();
    expect(server.log.at(-1)).toBe("tx2: BEGIN");
  });
});
