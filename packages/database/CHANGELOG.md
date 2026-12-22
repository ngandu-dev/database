# @ngandu-dev/database

## 3.0.9

### Patch Changes

- Stop the logging middleware from exposing credentials. Passwords, tokens, keys, and connection strings are redacted at any depth, including primary and replica settings and URLs, and clients and pools are logged by class name only. If you log connections, check whether existing logs contain credentials.
- Parse string literals with the rules of the connected platform. Parameters after a literal ending in a backslash, such as `'C:\'`, were missed on PostgreSQL, SQLite, and SQL Server.
- Resolve the platform before the first write of a primary/replica connection, which failed with "Database platform is not resolved yet" when it used a query builder or typed parameters.

## 3.0.8

### Patch Changes

- Keep the transaction open after permission errors and request timeouts. Previously the connection forgot the transaction, so later statements could run outside it and commit on their own. Only a lost connection now resets the transaction state. Code that catches such an error in a manually started transaction must call `rollBack()`; `transactional()` already does.
- Report the original error from `transactional()` instead of a failed rollback, so deadlocks surface as `DeadlockException`.
- End the transaction when commit or rollback fails, so the connection can be used again. If the outcome is unknown, the MySQL or PostgreSQL connection is discarded instead of going back to the pool.
- Keep the outer transaction when a nested commit fails, and mark it rollback-only when a nested rollback fails.
- Reset the nesting level when a transaction cannot be started.
- Roll back open MySQL transactions on `close()` before returning the connection to the pool.
- Share one driver connection between concurrent first calls.
- Classify network errors on established connections as `ConnectionLost` for MySQL, PostgreSQL, and SQL Server, and return the lost connection to its pool.

## 3.0.7

### Patch Changes

- Export exception classes at runtime from `@ngandu-dev/database/exception`, `/types`, `/platforms`, and `/driver`, so they work with `instanceof`. The documented names `NoActiveTransactionException`, `RollbackOnlyException`, `NoKeyValueException`, `DriverRequiredException`, and `UnknownDriverException` are now aliases of the classes that are thrown.
- Register built-in types when `@ngandu-dev/database/types` is imported or a connection is created. Code that called `Type.addType()` for a built-in name must now use `Type.overrideType()`, or remove the call.
- Stop deriving SQL from class names, which minification renamed. Defaults such as `CURRENT_TIMESTAMP` are no longer quoted as strings, and MariaDB platforms are recognised in the published build.
- Preserve class names in the published build, so `error.name` is meaningful.
- Share classes and the type registry between entry points in the CommonJS build.
- Test the built package in both module formats before publishing.

## 3.0.6

### Patch Changes

- Raise the `semver` minimum to 7.8.6 to resolve a ReDoS advisory, and update the locked development dependency graph to patched versions.
- Document how to connect to MySQL 8 with recent `mysql2` releases, which no longer retrieve the server public key over unencrypted connections by default.
- Updated dependencies
  - @ngandu-dev/query-builder@3.0.5

## 3.0.5

### Patch Changes

- Update the locked dependency graph to patched development tools and require quality checks, tests, and a security audit to pass before publishing stable tags. Raise MCP SDK dependency minimums to 2.3.1, update the SQL Server driver dependency to remove sprintf-js, and update the native build dependency on Undici within its supported major version.
- Updated dependencies
  - @ngandu-dev/query-builder@3.0.4

## 3.0.4

### Patch Changes

- Run release automation on stable tag pushes, publish npm packages through trusted publishing, and create GitHub releases with generated notes. Leave prereleases to manual publishing.
- Updated dependencies
  - @ngandu-dev/query-builder@3.0.3

## 3.0.3

### Added

- Added platform-owned database-listing SQL for PostgreSQL, MySQL/MariaDB, and SQL Server consumers such as `@ngandu-dev/database-mcp`.

## 3.0.2

### Changed

- Replaced duplicated query models, binding enums, SQL builders, and platform exceptions with compatibility re-exports from `@ngandu-dev/query-builder`.
- Made `Connection` and `AbstractPlatform` explicitly implement the standalone query-builder contracts.
- Expanded `@ngandu-dev/database/query` to expose the canonical query model and expression symbols.
- Added `ConnectedQueryBuilder`, a compatibility façade that extends the standalone builder while delegating all execution and fetch operations to `Connection`.
- Allowed `Connection#executeQuery()` and `Connection#executeStatement()` to execute standalone query-builder instances after resolving the active database platform.

### Fixed

- Fixed array expansion when bindings originate from the standalone query-builder package.
- Unified DB2, MySQL, and SQL Server locking behavior across the standalone and database-backed query surfaces.

## 2.0.0

### Changed

- Renamed the package from `@devscast/datazen` to `@ngandu-dev/database`.
- Moved development into the `ngandu-dev/database` monorepo.
- Replaced the bundled query-builder implementation with the shared `@ngandu-dev/query-builder` package.
- Standardized the build, quality, test, documentation, and release configuration.

### Removed

- Removed support for the former package coordinate. Consumers must update their imports.

# Final Doctrine Parity & Production-Ready Release

## 1.1.4

- Added `compilerOptions.ignoreDeprecations = "6.0"` to silence the TypeScript 6 `baseUrl` deprecation surfaced by `tsup` during DTS generation, restoring `bun run build`.
- Removed the unused `typescript` peer dependency and marked the runtime database adapters (`mysql2`, `mssql`, `pg`, `sqlite3`) as optional peers so consumers only need to install the drivers they actually use.

## 1.1.2

- Refactored `fetchNumeric()`, `fetchAssociative()`, and `fetchOne()` across `Result`, `Connection`, `QueryBuilder`, portability wrappers, and all bundled drivers to return `undefined` instead of `false` when no row is available, and aligned unit tests and metadata-provider integrations with the new contract.
- Normalized bound query parameter values so `undefined` is treated as SQL `NULL` (`null`) before hitting driver statements, preventing mysql2 bind errors and aligning positional and named parameter flows.
- Updated remaining functional tests to assert `undefined` (instead of `false`) for empty single-row `fetch*` results and no-row guards.

# 1.1.1

- Added package subpath entry points like `@ngandu-dev/database/logging` that resolve directly from published `dist/*` artifacts, including compatibility for older TypeScript `moduleResolution: "node"` projects without shipping extra root wrapper folders.
- Fixed the bundled CommonJS MSSQL driver so requiring `@ngandu-dev/database` no longer fails with `createRequire()` receiving an undefined filename.
- Removed the internal `mssql` runtime module load and now bind MSSQL typed parameters less precisely via plain `request.input()` values.

## 1.1.0
- Doctrine/Datazen Alignment: Achieved deep functional parity across all major drivers (SQLite, MySQL, MariaDB, PostgreSQL, MSSQL) by porting hundreds of tests for schema management, data types, and platform-specific SQL expressions.
- Platform Enhancements: Overhauled SQLite with a robust table-rebuild flow for complex ALTER operations and refactored MySQL metadata providers to support non-blocking async I/O.
- Public API & Packaging: Cleaned up the export surface using folder-based _index.ts barrels and optimized package subpaths for better consumer tree-shaking.
- Test Infrastructure: Introduced a local Docker-backed functional runner (bun run test:functional:local) and orchestrated a high-concurrency CI pipeline covering multi-version database matrices.
- CI: Allowed MySQL 5.7 and all MariaDB functional matrix jobs to fail without failing the overall GitHub Actions run.

# API Stabilization & Documentation

## 1.0.3
- Architected a Doctrine-inspired schema foundation in src/schema/*, porting core assets (Table, Column, Index, FK), metadata processors, name parsers, and platform-specific schema managers.
- Achieved deep functional parity by replacing hundreds of placeholders with real, runtime-gated tests across the full database matrix (SQLite, MySQL, MariaDB, PostgreSQL, and SQL Server).
- Implemented robust schema diffing and building APIs, including the Comparator engine, TableDiff logic, and specialized editor builders for granular migrations.
- Hardened database-specific internals, notably a table-rebuild flow for complex SQLite alters and a full async refactor of MySQL metadata providers for non-blocking I/O.
- Modernized infrastructure and packaging via folder-based _index.ts barrels for better tree-shaking, a local Docker-backed functional runner, and multi-version CI orchestration.

## 1.0.2
- Ported the full Doctrine-inspired schema foundation (assets, managers, and metadata processors) alongside a high-fidelity diffing engine and table builders to handle complex migrations.
- Achieved deep functional parity across the database matrix (SQLite, MySQL, MariaDB, PostgreSQL, SQL Server) by replacing placeholders with real, multi-version CI-validated tests.
- Introduced TypeScript-friendly typed row propagation across Result, Connection, and QueryBuilder, enabling end-to-end type safety for associative fetch operations.
- Implemented Doctrine-style convenience DML methods (insert, update, delete) on Connection, featuring support for keyed type maps and IS NULL criteria handling.
- Optimized platform internals via a robust SQLite table-rebuild flow and a full async refactor for MySQL metadata providers to ensure non-blocking I/O.
- Streamlined infrastructure and packaging through folder-based _index.ts barrels, improved tree-shaking, and a dedicated local Docker-backed functional runner.

## 1.0.1
- Architected a complete Doctrine-inspired schema engine, featuring cross-platform managers, diffing logic, and a robust metadata introspection foundation.
- Achieved deep functional parity by replacing placeholders with real, multi-version CI-validated tests across the full database matrix (SQLite, MySQL, MariaDB, PostgreSQL, and SQL Server).
- Introduced TypeScript-friendly row propagation and implemented convenience DML methods (insert, update, delete) with support for keyed type maps.
- Refined transactional controls by integrating Doctrine-style autoCommit management and hardening nested savepoint behavior.
- Hardened platform-specific internals, including a complex table-rebuild flow for SQLite and a full async refactor for MySQL metadata providers.
- Published a comprehensive documentation suite covering QueryBuilder, Security, and Transactions, alongside a restructured README and multi-version CI orchestration.

# Initial Development & Doctrine Parity

## 0.0.1
- Launched Datazen TypeScript, a unified database abstraction layer porting the core power of Doctrine DBAL to the Node ecosystem with native support for MySQL, PostgreSQL, and SQL Server.
- Architected a comprehensive schema engine, including cross-platform managers (MySQL, MSSQL, Oracle, DB2), a robust diffing engine (Comparator), and metadata processors for precise database introspection.
- Achieved deep functional parity by validating the library against a massive multi-version test matrix, hardening internals like SQLite’s complex table-rebuild logic and MySQL’s async metadata providers.
- Enhanced the TypeScript DX with end-to-end typed row propagation, convenience DML methods (insert, update, delete), and Doctrine-style autoCommit management.
- Shipped a full middleware and utility stack, featuring DSN parsing, array parameter expansion, and pluggable logging/portability layers with sensitive data redaction.
- Finalized a "Production-Ready" documentation suite, covering everything from QueryBuilder and security boundaries to transaction demarcation and custom driver extensions.
