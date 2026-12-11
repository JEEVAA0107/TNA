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

let mssqlModulePromise: Promise<MssqlModule> | null = null;
let sharedPoolPromise: Promise<sqlTypes.ConnectionPool> | null = null;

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

function createPoolConfig(cfg: AppDbConfig): sqlTypes.config {
  return {
    server: cfg.server,
    port: cfg.port,
    database: cfg.database,
    user: cfg.user,
    password: cfg.password,
    connectionTimeout: 8000,
    requestTimeout: 10000,
    pool: {
      max: 5,
      min: 0,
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

export async function listClothWfRecords(poolOverride?: DbPoolLike): Promise<CltWfInput[]> {
  try {
    const { schema, table } = resolveTarget(poolOverride);
    const sqlText = buildAuthorizedSelectStatement(schema, table);
    const sql = poolOverride ? null : await getMssql();
    const pool = poolOverride ?? (await getConnectionPool(sql!));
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
  } catch (err) {
    throw mapDatabaseError(err);
  }
}

export async function listEnrichedClothWfRecords(): Promise<EnrichedClothWfRecord[]> {
  try {
    const cfg = loadDbConfig();
    const sql = await getMssql();
    const pool = await getConnectionPool(sql);
    const records = await listClothWfRecords(pool);

    const enrichmentMap = await fetchEnrichedErpDataForDesigns(
      sql,
      pool,
      cfg.erpDatabase,
      records.map((r) => r.DESIGNNO),
    );

    return records.map((record) => {
      const key = record.DESIGNNO.trim().toUpperCase();
      const info = enrichmentMap.get(key);
      return {
        record,
        ibpoNo: info?.ibpoNo ?? null,
        orderDate: info?.orderDate ?? null,
        targetDate: info?.targetDate ?? null,
        targetTotalDays: info?.targetTotalDays ?? null,
        stageActuals: info?.stageActuals ?? {},
      };
    });
  } catch (err) {
    throw mapDatabaseError(err);
  }
}

export async function listIbpoDesigns(searchQuery = ''): Promise<ErpDesignInfo[]> {
  try {
    const cfg = loadDbConfig();
    const sql = await getMssql();
    const pool = await getConnectionPool(sql);
    return await searchIbpoDesignsFromErp(sql, pool, cfg.erpDatabase, searchQuery);
  } catch (err) {
    throw mapDatabaseError(err);
  }
}

export async function getSingleDesignErpDetails(
  designNo: string,
): Promise<DesignErpEnrichment> {
  try {
    const cfg = loadDbConfig();
    const sql = await getMssql();
    const pool = await getConnectionPool(sql);
    const trimmed = designNo.trim();
    const map = await fetchEnrichedErpDataForDesigns(sql, pool, cfg.erpDatabase, [trimmed]);
    return (
      map.get(trimmed.toUpperCase()) ?? {
        ibpoNo: null,
        orderDate: null,
        targetDate: null,
        targetTotalDays: null,
        stageActuals: {},
      }
    );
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

    return { rowsAffected: affected };
  } catch (err) {
    throw mapDatabaseError(err);
  }
}
