import type sqlTypes from 'mssql';
import {
  cltWfPayloadSchema,
  DESIGNNO_MAX_LENGTH,
  type CltWfInput,
} from '../shared/cltWfSchema.js';
import type { EnrichedClothWfRecord, ErpDesignInfo } from '../shared/workflowLogic.js';
import { ConfigurationError, loadDbConfig, type AppDbConfig } from './config.js';
import {
  fetchEnrichedErpDataForDesigns,
  searchIbpoDesignsFromErp,
  type DesignErpEnrichment,
} from './erpQueries.js';
import {
  buildAuthorizedInsertStatement,
  buildAuthorizedSelectStatement,
  UnauthorizedDatabaseOperationError,
} from './sqlBuilder.js';

export interface DbRequestLike {
  input(name: string, type: unknown, value: unknown): DbRequestLike;
  query(command: string): Promise<{
    rowsAffected?: number[];
    recordset?: Array<Record<string, unknown>>;
  }>;
}

export interface DbPoolLike {
  connected?: boolean;
  request(): DbRequestLike;
  close(): Promise<void>;
}

export class DatabaseOperationError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 500) {
    super(message);
    this.name = 'DatabaseOperationError';
    this.statusCode = statusCode;
  }
}

type MssqlModule = typeof sqlTypes;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export interface DbQueryOptions {
  forceRefresh?: boolean;
}

const BASE_CACHE_TTL_MS = 5_000;
const ENRICHED_CACHE_TTL_MS = 10_000;
const IBPO_DEFAULT_CACHE_TTL_MS = 20_000;
const IBPO_SEARCH_CACHE_TTL_MS = 5_000;
const DESIGN_ERP_CACHE_TTL_MS = 10_000;
const MAX_IBPO_CACHE_ENTRIES = 50;
const MAX_DESIGN_ERP_CACHE_ENTRIES = 100;

let mssqlModulePromise: Promise<MssqlModule> | null = null;
let sharedPoolPromise: Promise<sqlTypes.ConnectionPool> | null = null;
let cacheEpoch = 0;

let baseRecordsCache: CacheEntry<CltWfInput[]> | null = null;
let inFlightBasePromise: Promise<CltWfInput[]> | null = null;

let enrichedRecordsCache: CacheEntry<EnrichedClothWfRecord[]> | null = null;
let inFlightEnrichedPromise: Promise<EnrichedClothWfRecord[]> | null = null;

const ibpoCache = new Map<string, CacheEntry<ErpDesignInfo[]>>();
const inFlightIbpo = new Map<string, Promise<ErpDesignInfo[]>>();

const designErpCache = new Map<string, CacheEntry<DesignErpEnrichment>>();
const inFlightDesignErp = new Map<string, Promise<DesignErpEnrichment>>();

export function invalidateCltWfCaches(): void {
  cacheEpoch += 1;
  baseRecordsCache = null;
  inFlightBasePromise = null;
  enrichedRecordsCache = null;
  inFlightEnrichedPromise = null;
}

function setBoundedCache<T>(
  map: Map<string, CacheEntry<T>>,
  key: string,
  value: T,
  ttlMs: number,
  maxSize: number,
): void {
  if (map.size >= maxSize && !map.has(key)) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      map.delete(oldestKey);
    }
  }
  map.set(key, { value, expiresAt: Date.now() + ttlMs });
}

async function getMssql(): Promise<MssqlModule> {
  if (!mssqlModulePromise) {
    mssqlModulePromise = import('mssql').then((mod) => mod.default ?? (mod as unknown as MssqlModule));
  }
  return mssqlModulePromise;
}

export function preloadDbDriver(): void {
  void getMssql().catch(() => {
    mssqlModulePromise = null;
  });
}

export async function warmupDatabase(
  options: { preloadInitialData?: boolean } = {},
): Promise<void> {
  try {
    const sql = await getMssql();
    await getConnectionPool(sql);
    if (options.preloadInitialData) {
      await Promise.allSettled([
        listEnrichedClothWfRecords(),
        listIbpoDesigns(''),
      ]);
    }
  } catch {
    // Allow startup even if SQL Server is temporarily unreachable; first live request retries cleanly
  }
}

function createPoolConfig(cfg: AppDbConfig): sqlTypes.config {
  return {
    server: cfg.server,
    port: cfg.port,
    database: cfg.database,
    user: cfg.user,
    password: cfg.password,
    connectionTimeout: 8000,
    requestTimeout: 15000,
    pool: {
      max: 16,
      min: 4,
      idleTimeoutMillis: 30000,
    },
    options: {
      encrypt: cfg.encrypt,
      trustServerCertificate: cfg.trustServerCertificate,
      enableArithAbort: true,
    },
  };
}

async function getConnectionPool(sql: MssqlModule): Promise<sqlTypes.ConnectionPool> {
  const cfg = loadDbConfig();

  if (!sharedPoolPromise) {
    const pool = new sql.ConnectionPool(createPoolConfig(cfg));
    pool.on('error', () => {
      sharedPoolPromise = null;
    });
    sharedPoolPromise = pool.connect().catch((err) => {
      sharedPoolPromise = null;
      throw err;
    });
  }

  return sharedPoolPromise;
}

export async function closeConnectionPool(): Promise<void> {
  if (!sharedPoolPromise) {
    return;
  }
  const current = sharedPoolPromise;
  sharedPoolPromise = null;
  try {
    const pool = await current;
    await pool.close();
  } catch {
    // Ignore close errors during shutdown
  }
}

interface SqlErrorShape {
  code?: string;
  number?: number;
  message?: string;
  originalError?: {
    info?: {
      number?: number;
      message?: string;
    };
    message?: string;
    number?: number;
    code?: string;
  };
}

function extractSqlIdentifierDetail(err: SqlErrorShape, pattern: RegExp): string | null {
  const rawMessage =
    err.originalError?.info?.message ?? err.originalError?.message ?? err.message ?? '';
  const match = rawMessage.match(pattern);
  return match?.[1] ? match[1].trim() : null;
}

export function mapDatabaseError(err: unknown): DatabaseOperationError {
  if (err instanceof DatabaseOperationError) {
    return err;
  }
  if (err instanceof ConfigurationError) {
    return new DatabaseOperationError(err.message, 500);
  }
  if (err instanceof UnauthorizedDatabaseOperationError) {
    return new DatabaseOperationError(err.message, 403);
  }

  const sqlErr = (err ?? {}) as SqlErrorShape;
  const errNum = sqlErr.number ?? sqlErr.originalError?.info?.number ?? sqlErr.originalError?.number;
  const errCode = sqlErr.code ?? sqlErr.originalError?.code;

  switch (errNum) {
    case 208: {
      const invalidObject = extractSqlIdentifierDetail(sqlErr, /Invalid object name '([^']{1,128})'/i);
      const detail = invalidObject ? ` (SQL Server reported invalid object: "${invalidObject}")` : '';
      return new DatabaseOperationError(
        `Target table [dbo].[cloth_wf] was not found in the configured database${detail}. No automatic database changes were attempted.`,
        422,
      );
    }
    case 207: {
      const invalidColumn = extractSqlIdentifierDetail(sqlErr, /Invalid column name '([^']{1,128})'/i);
      const detail = invalidColumn ? ` (SQL Server reported invalid column: "${invalidColumn}")` : '';
      return new DatabaseOperationError(
        `Column mismatch: one or more mapped columns do not exist in [dbo].[cloth_wf]${detail}. No automatic database changes were attempted.`,
        422,
      );
    }
    case 515:
      return new DatabaseOperationError(
        'A required database column in [dbo].[cloth_wf] cannot be NULL. Check that all table columns match the form.',
        422,
      );
    case 2627:
    case 2601:
      return new DatabaseOperationError(
        'Duplicate entry: a record with the same Design No or unique constraint already exists in [dbo].[cloth_wf].',
        409,
      );
    case 2628:
    case 8152:
      return new DatabaseOperationError(
        'One of the submitted values exceeds the maximum length allowed by [dbo].[cloth_wf].',
        400,
      );
    case 220:
    case 245:
    case 8114:
    case 8115:
      return new DatabaseOperationError(
        'Data type or numeric range mismatch against the [dbo].[cloth_wf] column definition.',
        400,
      );
    case 229:
    case 230:
      return new DatabaseOperationError(
        'Database permission error: the configured SQL account lacks required SELECT or INSERT permission on [dbo].[cloth_wf].',
        403,
      );
    case 18456:
    case 4060:
      return new DatabaseOperationError(
        'Database login or database selection failed. Verify server environment configuration.',
        503,
      );
    default:
      break;
  }

  if (
    errCode === 'ELOGIN' ||
    errCode === 'ETIMEOUT' ||
    errCode === 'ESOCKET' ||
    errCode === 'ECONNREFUSED' ||
    errCode === 'ENOTFOUND'
  ) {
    return new DatabaseOperationError(
      'Unable to reach SQL Server. Please check network access and database server availability.',
      503,
    );
  }

  return new DatabaseOperationError(
    'Database insert operation failed due to an unexpected SQL Server error.',
    500,
  );
}

function resolveTarget(poolOverride?: DbPoolLike): { schema: string; table: string } {
  if (poolOverride) {
    return { schema: 'dbo', table: 'cloth_wf' };
  }
  const cfg = loadDbConfig();
  return { schema: cfg.allowedSchema, table: cfg.allowedTable };
}

async function queryClothWfRows(
  pool: DbPoolLike,
  schema: string,
  table: string,
): Promise<CltWfInput[]> {
  const sqlText = buildAuthorizedSelectStatement(schema, table);
  const result = await pool.request().query(sqlText);
  const rows = result.recordset ?? [];

  const records: CltWfInput[] = [];
  for (const row of rows) {
    const parsed = cltWfPayloadSchema.safeParse({
      DESIGNNO: row.DESIGNNO ?? '',
      GREYYARN: row.GREYYARN,
      DYEDYARN: row.DYEDYARN,
      WARPINGANDSIZING: row.WARPINGANDSIZING,
      WEAVING: row.WEAVING,
      GINSPECTION: row.GINSPECTION ?? 0,
      PROCESSING: row.PROCESSING,
      FINISHING: row.FINISHING,
      INSPECTION: row.INSPECTION,
      DISPATCH: row.DISPATCH,
    });
    if (parsed.success) {
      records.push(parsed.data);
    }
  }

  return records;
}

export async function listClothWfRecords(
  poolOverride?: DbPoolLike,
  options: DbQueryOptions = {},
): Promise<CltWfInput[]> {
  try {
    const { schema, table } = resolveTarget(poolOverride);
    if (poolOverride) {
      return await queryClothWfRows(poolOverride, schema, table);
    }

    const forceRefresh = Boolean(options.forceRefresh);
    if (!forceRefresh && baseRecordsCache && baseRecordsCache.expiresAt > Date.now()) {
      return baseRecordsCache.value;
    }

    if (forceRefresh || !inFlightBasePromise) {
      const epoch = cacheEpoch;
      const run = (async () => {
        const sql = await getMssql();
        const pool = await getConnectionPool(sql);
        const records = await queryClothWfRows(pool, schema, table);
        if (epoch === cacheEpoch) {
          baseRecordsCache = { value: records, expiresAt: Date.now() + BASE_CACHE_TTL_MS };
        }
        return records;
      })().finally(() => {
        if (inFlightBasePromise === run) {
          inFlightBasePromise = null;
        }
      });
      inFlightBasePromise = run;
    }

    return await inFlightBasePromise;
  } catch (err) {
    throw mapDatabaseError(err);
  }
}

export async function listEnrichedClothWfRecords(
  options: DbQueryOptions = {},
): Promise<EnrichedClothWfRecord[]> {
  try {
    const forceRefresh = Boolean(options.forceRefresh);
    if (!forceRefresh && enrichedRecordsCache && enrichedRecordsCache.expiresAt > Date.now()) {
      return enrichedRecordsCache.value;
    }

    if (forceRefresh || !inFlightEnrichedPromise) {
      const epoch = cacheEpoch;
      const run = (async () => {
        const cfg = loadDbConfig();
        const sql = await getMssql();
        const pool = await getConnectionPool(sql);

        const records =
          !forceRefresh && baseRecordsCache && baseRecordsCache.expiresAt > Date.now()
            ? baseRecordsCache.value
            : await queryClothWfRows(pool, cfg.allowedSchema, cfg.allowedTable);

        if (epoch === cacheEpoch) {
          baseRecordsCache = { value: records, expiresAt: Date.now() + BASE_CACHE_TTL_MS };
        }

        const enrichmentMap = await fetchEnrichedErpDataForDesigns(
          sql,
          pool,
          cfg.erpDatabase,
          records.map((r) => r.DESIGNNO),
        );

        const enriched = records.map((record) => {
          const key = record.DESIGNNO.trim().toUpperCase();
          const info = enrichmentMap.get(key);
          if (info) {
            setBoundedCache(
              designErpCache,
              key,
              info,
              DESIGN_ERP_CACHE_TTL_MS,
              MAX_DESIGN_ERP_CACHE_ENTRIES,
            );
          }
          return {
            record,
            ibpoNo: info?.ibpoNo ?? null,
            orderDate: info?.orderDate ?? null,
            targetDate: info?.targetDate ?? null,
            targetTotalDays: info?.targetTotalDays ?? null,
            stageActuals: info?.stageActuals ?? {},
          };
        });

        if (epoch === cacheEpoch) {
          enrichedRecordsCache = {
            value: enriched,
            expiresAt: Date.now() + ENRICHED_CACHE_TTL_MS,
          };
        }

        return enriched;
      })().finally(() => {
        if (inFlightEnrichedPromise === run) {
          inFlightEnrichedPromise = null;
        }
      });
      inFlightEnrichedPromise = run;
    }

    return await inFlightEnrichedPromise;
  } catch (err) {
    throw mapDatabaseError(err);
  }
}

export async function listIbpoDesigns(
  searchQuery = '',
  options: DbQueryOptions = {},
): Promise<ErpDesignInfo[]> {
  try {
    const trimmed = searchQuery.trim().slice(0, 50);
    const cacheKey = trimmed.toUpperCase();
    const forceRefresh = Boolean(options.forceRefresh);

    if (!forceRefresh) {
      const cached = ibpoCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.value;
      }
      const existingFlight = inFlightIbpo.get(cacheKey);
      if (existingFlight) {
        return await existingFlight;
      }
    }

    const ttlMs = cacheKey === '' ? IBPO_DEFAULT_CACHE_TTL_MS : IBPO_SEARCH_CACHE_TTL_MS;
    const run = (async () => {
      const cfg = loadDbConfig();
      const sql = await getMssql();
      const pool = await getConnectionPool(sql);
      const result = await searchIbpoDesignsFromErp(sql, pool, cfg.erpDatabase, trimmed);
      setBoundedCache(ibpoCache, cacheKey, result, ttlMs, MAX_IBPO_CACHE_ENTRIES);
      return result;
    })().finally(() => {
      if (inFlightIbpo.get(cacheKey) === run) {
        inFlightIbpo.delete(cacheKey);
      }
    });

    inFlightIbpo.set(cacheKey, run);
    return await run;
  } catch (err) {
    throw mapDatabaseError(err);
  }
}

export async function getSingleDesignErpDetails(
  designNo: string,
  options: DbQueryOptions = {},
): Promise<DesignErpEnrichment> {
  try {
    const trimmed = designNo.trim();
    const key = trimmed.toUpperCase();
    const forceRefresh = Boolean(options.forceRefresh);

    if (!forceRefresh) {
      const cached = designErpCache.get(key);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.value;
      }
      const existingFlight = inFlightDesignErp.get(key);
      if (existingFlight) {
        return await existingFlight;
      }
    }

    const run = (async () => {
      const cfg = loadDbConfig();
      const sql = await getMssql();
      const pool = await getConnectionPool(sql);
      const map = await fetchEnrichedErpDataForDesigns(sql, pool, cfg.erpDatabase, [trimmed]);
      const details = map.get(key) ?? {
        ibpoNo: null,
        orderDate: null,
        targetDate: null,
        targetTotalDays: null,
        stageActuals: {},
      };
      setBoundedCache(
        designErpCache,
        key,
        details,
        DESIGN_ERP_CACHE_TTL_MS,
        MAX_DESIGN_ERP_CACHE_ENTRIES,
      );
      return details;
    })().finally(() => {
      if (inFlightDesignErp.get(key) === run) {
        inFlightDesignErp.delete(key);
      }
    });

    inFlightDesignErp.set(key, run);
    return await run;
  } catch (err) {
    throw mapDatabaseError(err);
  }
}

export async function insertCltWfRecord(
  record: CltWfInput,
  poolOverride?: DbPoolLike,
): Promise<{ rowsAffected: number }> {
  try {
    const { schema, table } = resolveTarget(poolOverride);

    const { sqlText, parameters } = buildAuthorizedInsertStatement(schema, table, record);
    const sql = poolOverride ? null : await getMssql();
    const pool = poolOverride ?? (await getConnectionPool(sql!));
    const request = pool.request();

    for (const param of parameters) {
      if (sql) {
        const sqlType = param.sqlType === 'NVarChar' ? sql.NVarChar(DESIGNNO_MAX_LENGTH) : sql.Int;
        request.input(param.name, sqlType, param.value);
      } else {
        request.input(param.name, param.sqlType, param.value);
      }
    }

    const result = await request.query(sqlText);
    const affected = result.rowsAffected?.[0] ?? 0;

    if (affected !== 1) {
      throw new DatabaseOperationError(
        'Insert completed without confirming 1 affected row in [dbo].[cloth_wf].',
        500,
      );
    }

    if (!poolOverride) {
      invalidateCltWfCaches();
    }

    return { rowsAffected: affected };
  } catch (err) {
    throw mapDatabaseError(err);
  }
}
