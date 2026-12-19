const SAFE_ERROR_NAMES = new Set([
  'AbortError',
  'AggregateError',
  'APIError',
  'AssertionError',
  'DatabaseError',
  'Error',
  'EvalError',
  'GoogleGenerativeAIError',
  'HttpError',
  'ProviderError',
  'RangeError',
  'ReferenceError',
  'SQLiteError',
  'SonarQubeError',
  'SyntaxError',
  'TimeoutError',
  'TirionError',
  'TypeError',
  'URIError',
  'VortexError',
  'WorkerLeaseError',
  'ZodError',
]);

const SAFE_ERROR_CODES = new Set([
  'ABORTED',
  'ALREADY_EXISTS',
  'CANCELLED',
  'DATA_LOSS',
  'DEADLINE_EXCEEDED',
  'EACCES',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'EEXIST',
  'EHOSTUNREACH',
  'EIO',
  'EISDIR',
  'ELOOP',
  'EMFILE',
  'EMLINK',
  'ENETUNREACH',
  'ENFILE',
  'ENOENT',
  'ENOMEM',
  'ENOSPC',
  'ENOTDIR',
  'ENOTEMPTY',
  'ENOTFOUND',
  'EPIPE',
  'EPERM',
  'ETIMEDOUT',
  'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
  'ERR_HTTP2_STREAM_CANCEL',
  'ERR_INVALID_ARG_TYPE',
  'ERR_INVALID_ARG_VALUE',
  'ERR_MODULE_NOT_FOUND',
  'ERR_NETWORK',
  'ERR_OUT_OF_RANGE',
  'ERR_PACKAGE_PATH_NOT_EXPORTED',
  'ERR_REQUIRE_ESM',
  'ERR_SOCKET_CLOSED',
  'ERR_SQLITE_ERROR',
  'ERR_STREAM_PREMATURE_CLOSE',
  'ERR_UNKNOWN_FILE_EXTENSION',
  'ERR_UNSUPPORTED_DIR_IMPORT',
  'FAILED_PRECONDITION',
  'INTERNAL',
  'INVALID_ARGUMENT',
  'NOT_FOUND',
  'PERMISSION_DENIED',
  'RESOURCE_EXHAUSTED',
  'UNAUTHENTICATED',
  'UNAVAILABLE',
  'UNKNOWN',
  'UNIMPLEMENTED',
  'WORKER_LEASE_FENCED',
  'WORKER_LEASE_LOST',
  'OUT_OF_RANGE',
  'SQLITE_ABORT',
  'SQLITE_AUTH',
  'SQLITE_BUSY',
  'SQLITE_BUSY_RECOVERY',
  'SQLITE_BUSY_SNAPSHOT',
  'SQLITE_BUSY_TIMEOUT',
  'SQLITE_CANTOPEN',
  'SQLITE_CONSTRAINT',
  'SQLITE_CONSTRAINT_CHECK',
  'SQLITE_CONSTRAINT_FOREIGNKEY',
  'SQLITE_CONSTRAINT_NOTNULL',
  'SQLITE_CONSTRAINT_PRIMARYKEY',
  'SQLITE_CONSTRAINT_UNIQUE',
  'SQLITE_CORRUPT',
  'SQLITE_ERROR',
  'SQLITE_FULL',
  'SQLITE_INTERNAL',
  'SQLITE_INTERRUPT',
  'SQLITE_IOERR',
  'SQLITE_LOCKED',
  'SQLITE_LOCKED_SHAREDCACHE',
  'SQLITE_MISMATCH',
  'SQLITE_MISUSE',
  'SQLITE_NOMEM',
  'SQLITE_NOTADB',
  'SQLITE_NOTFOUND',
  'SQLITE_NOLFS',
  'SQLITE_PERM',
  'SQLITE_PROTOCOL',
  'SQLITE_EMPTY',
  'SQLITE_FORMAT',
  'SQLITE_RANGE',
  'SQLITE_READONLY',
  'SQLITE_SCHEMA',
  'SQLITE_TOOBIG',
  'SQLITE_NOTICE',
  'SQLITE_WARNING',
]);

const SQLITE_CODES_BY_PRIMARY_RESULT = new Map<number, string>([
  [1, 'SQLITE_ERROR'],
  [2, 'SQLITE_INTERNAL'],
  [3, 'SQLITE_PERM'],
  [4, 'SQLITE_ABORT'],
  [5, 'SQLITE_BUSY'],
  [6, 'SQLITE_LOCKED'],
  [7, 'SQLITE_NOMEM'],
  [8, 'SQLITE_READONLY'],
  [9, 'SQLITE_INTERRUPT'],
  [10, 'SQLITE_IOERR'],
  [11, 'SQLITE_CORRUPT'],
  [12, 'SQLITE_NOTFOUND'],
  [13, 'SQLITE_FULL'],
  [14, 'SQLITE_CANTOPEN'],
  [15, 'SQLITE_PROTOCOL'],
  [16, 'SQLITE_EMPTY'],
  [17, 'SQLITE_SCHEMA'],
  [18, 'SQLITE_TOOBIG'],
  [19, 'SQLITE_CONSTRAINT'],
  [20, 'SQLITE_MISMATCH'],
  [21, 'SQLITE_MISUSE'],
  [22, 'SQLITE_NOLFS'],
  [23, 'SQLITE_AUTH'],
  [24, 'SQLITE_FORMAT'],
  [25, 'SQLITE_RANGE'],
  [26, 'SQLITE_NOTADB'],
  [27, 'SQLITE_NOTICE'],
  [28, 'SQLITE_WARNING'],
]);

const SQLITE_ERROR_CODES = new Set(
  [...SAFE_ERROR_CODES].filter((code) => code.startsWith('SQLITE_'))
);
const PROVIDER_ERROR_NAMES = new Set([
  'APIError',
  'GoogleGenerativeAIError',
  'HttpError',
  'ProviderError',
  'SonarQubeError',
  'TirionError',
  'VortexError',
]);
const PROVIDER_ERROR_CODES = new Set([
  'ALREADY_EXISTS',
  'CANCELLED',
  'DATA_LOSS',
  'DEADLINE_EXCEEDED',
  'FAILED_PRECONDITION',
  'INTERNAL',
  'INVALID_ARGUMENT',
  'NOT_FOUND',
  'PERMISSION_DENIED',
  'RESOURCE_EXHAUSTED',
  'UNAUTHENTICATED',
  'UNAVAILABLE',
  'UNKNOWN',
  'UNIMPLEMENTED',
]);
const LEASE_ERROR_CODES = new Set(['WORKER_LEASE_FENCED', 'WORKER_LEASE_LOST']);

export type WorkerFailureCategory = 'lease' | 'provider' | 'storage' | 'validation' | 'unknown';

export interface WorkerFailureClassification {
  readonly errorName: string;
  readonly errorCode: string | null;
  readonly category: WorkerFailureCategory;
}

function errorRecord(error: unknown): Record<string, unknown> | undefined {
  if (error === null || typeof error !== 'object') return undefined;
  return error as Record<string, unknown>;
}

function propertyValue(record: Record<string, unknown> | undefined, key: string): unknown {
  try {
    return record?.[key];
  } catch {
    return undefined;
  }
}

function safeErrorName(value: unknown): string {
  return typeof value === 'string' && SAFE_ERROR_NAMES.has(value) ? value : 'Error';
}

function safeErrorCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toUpperCase();
  return SAFE_ERROR_CODES.has(normalized) ? normalized : null;
}

function sqliteCodeFromNumber(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return null;
  const code = SQLITE_CODES_BY_PRIMARY_RESULT.get(value & 0xff);
  return code !== undefined && SQLITE_ERROR_CODES.has(code) ? code : null;
}

function errorCode(record: Record<string, unknown> | undefined): string | null {
  return (
    safeErrorCode(propertyValue(record, 'errstr')) ??
    sqliteCodeFromNumber(propertyValue(record, 'errcode')) ??
    safeErrorCode(propertyValue(record, 'errcode')) ??
    safeErrorCode(propertyValue(record, 'code'))
  );
}

function isLeaseMessage(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  return (
    value === 'The worker lease was lost.' ||
    value === 'Another worker currently holds this run lease.' ||
    value.startsWith('Worker lease is expired or fenced for run ')
  );
}

export function classifyWorkerFailure(error: unknown): WorkerFailureClassification {
  const record = errorRecord(error);
  const name = safeErrorName(propertyValue(record, 'name'));
  const code = errorCode(record);
  const message = propertyValue(record, 'message');
  const leaseFailure =
    name === 'WorkerLeaseError' ||
    (code !== null && LEASE_ERROR_CODES.has(code)) ||
    isLeaseMessage(message);
  const category: WorkerFailureCategory = leaseFailure
    ? 'lease'
    : name === 'ZodError'
      ? 'validation'
      : PROVIDER_ERROR_NAMES.has(name) || (code !== null && PROVIDER_ERROR_CODES.has(code))
        ? 'provider'
        : code !== null && (SQLITE_ERROR_CODES.has(code) || code === 'ERR_SQLITE_ERROR')
          ? 'storage'
          : 'unknown';
  return { errorName: name, errorCode: code, category };
}

export function formatWorkerFailureDiagnostic(classification: WorkerFailureClassification): string {
  return `Workflow execution failed (name=${classification.errorName}, category=${classification.category}, code=${classification.errorCode ?? 'unknown'}); sensitive provider details were not persisted.`;
}
