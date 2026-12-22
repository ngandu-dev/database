const REDACTED = "<redacted>";
const SECRET_KEY =
  /pass(word|wd|phrase)|pwd|secret|token|credential|private_?key|(access|api|account)_?key|connection_?string|^(key|pfx)$/i;
const URL_PASSWORD = /^([a-z][a-z0-9+.-]*:\/\/[^:/?#@\s]*:).*@/i;
const URL_SECRET_PARAMETER =
  /([?&][^=&#]*(?:pass(?:word|wd|phrase)|pwd|secret|token)[^=&#]*=)[^&#]*/gi;

/**
 * Copies connection parameters for logging without credentials.
 *
 * Clients, pools and other class instances are replaced by their class name, because they often
 * hold the credentials they were created with.
 */
export function redactConnectionParams(params: Record<string, unknown>): Record<string, unknown> {
  return redactRecord(params, []);
}

function redactRecord(
  record: Record<string, unknown>,
  ancestors: readonly object[],
): Record<string, unknown> {
  const path = [...ancestors, record];

  return Object.fromEntries(
    Object.entries(record).map(([key, value]) => [
      key,
      SECRET_KEY.test(key) && value !== undefined && value !== null
        ? REDACTED
        : redactValue(value, path),
    ]),
  );
}

function redactValue(value: unknown, ancestors: readonly object[]): unknown {
  if (typeof value === "string") {
    return redactUrl(value);
  }

  if (typeof value === "function") {
    return "[Function]";
  }

  if (value === null || typeof value !== "object") {
    return value;
  }

  if (ancestors.includes(value)) {
    return "[Circular]";
  }

  if (Array.isArray(value)) {
    const path = [...ancestors, value];
    return value.map((item) => redactValue(item, path));
  }

  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype === null || prototype === Object.prototype) {
    return redactRecord(value as Record<string, unknown>, ancestors);
  }

  const name: unknown = value.constructor?.name;
  return `[${typeof name === "string" && name !== "" ? name : "Object"}]`;
}

function redactUrl(value: string): string {
  if (!value.includes("://")) {
    return value;
  }

  return value
    .replace(URL_PASSWORD, `$1${REDACTED}@`)
    .replace(URL_SECRET_PARAMETER, `$1${REDACTED}`);
}
