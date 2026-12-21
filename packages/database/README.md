# @ngandu-dev/database

[![npm](https://img.shields.io/npm/v/@ngandu-dev/database)](https://www.npmjs.com/package/@ngandu-dev/database)
[![downloads](https://img.shields.io/npm/dt/@ngandu-dev/database)](https://www.npmjs.com/package/@ngandu-dev/database)
[![Tests](https://github.com/ngandu-dev/database/actions/workflows/test.yml/badge.svg)](https://github.com/ngandu-dev/database/actions/workflows/test.yml)
[![License](https://img.shields.io/npm/l/@ngandu-dev/database)](LICENSE)

A TypeScript database abstraction layer with connections, drivers, platforms, schema tools, portable types, and transactions.

## Features

- MySQL, MariaDB, PostgreSQL, SQLite, and SQL Server drivers
- Query execution, prepared statements, transactions, and read replicas
- Schema inspection and manipulation
- Portable database types, logging middleware, and result conversion
- Query construction through `@ngandu-dev/query-builder`

## Requirements

- Node.js 20 or newer
- One supported database driver for the database you use

## Installation

```sh
bun add @ngandu-dev/database mysql2
```

Use `pg`, `sqlite3`, or `mssql` instead of `mysql2` for another platform.

### MySQL 8 authentication

Recent `mysql2` releases, including 3.27.0, refuse to request the server's RSA public key over an unencrypted connection. MySQL 8 accounts that use `caching_sha2_password` can then fail with `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED`. When you create the `mysql2` connection or pool, use one of these options:

- `ssl`: connect over TLS (recommended).
- `serverPublicKey`: supply the server's trusted public key in PEM format.
- `allowPublicKeyRetrieval: true`: accept an untrusted key. Anyone on the network path could recover the password, so limit this to local development.

## Quick start

```ts
import { DriverManager } from "@ngandu-dev/database";

const connection = DriverManager.getConnection({
  driver: "mysql2",
  host: "127.0.0.1",
  database: "app",
  user: "app",
  password: "secret",
});

const users = await connection
  .createQueryBuilder()
  .select("id", "email")
  .from("users")
  .where("active = :active")
  .setParameter("active", true)
  .fetchAllAssociative();
```

## Usage

Detailed guides are available in [`docs/`](docs), including configuration, transactions, platforms, portability, types, and schema support.

`connection.createQueryBuilder()` returns a connected builder. It has the same construction API as `@ngandu-dev/query-builder`, plus the legacy execution and fetch helpers. Those helpers are thin delegates: `Connection` remains the only component that connects, resolves the database platform, binds parameters, executes SQL, and converts driver errors.

For construction without a connection, import `StandaloneQueryBuilder` from `@ngandu-dev/database/query` or import `QueryBuilder` directly from `@ngandu-dev/query-builder`.

## Development

From the monorepo root:

```sh
bun install --frozen-lockfile
bun run --filter @ngandu-dev/database format
bun run --filter @ngandu-dev/database typecheck
```

## Testing

```sh
bun run --filter @ngandu-dev/database test
bun run --filter @ngandu-dev/database test:functional:local
```

## Contributing

See the repository [contributing guide](../../CONTRIBUTING.md), [Code of Conduct](../../CODE_OF_CONDUCT.md), and pull request template.

## Security

Please report vulnerabilities privately according to the repository [security policy](../../SECURITY.md).

## License

Released under the [MIT License](LICENSE).

## Contributors

<a href="https://github.com/ngandu-dev/database/graphs/contributors" title="Show all contributors">
  <img src="https://contrib.rocks/image?repo=ngandu-dev/database" alt="Contributors" />
</a>
