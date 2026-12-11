import {
  CLT_WF_ALLOWED_SCHEMA,
  CLT_WF_ALLOWED_TABLE,
  CLT_WF_COLUMN_NAMES,
  type CltWfColumnName,
  type CltWfInput,
} from '../shared/cltWfSchema.js';

const SAFE_SQL_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ALLOWED_COLUMN_SET = new Set<string>(CLT_WF_COLUMN_NAMES);

export interface BoundParameter {
  name: CltWfColumnName;
  sqlType: 'NVarChar' | 'Int';
  value: string | number;
}

export interface AuthorizedInsertStatement {
  sqlText: string;
  parameters: BoundParameter[];
}

export class UnauthorizedDatabaseOperationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnauthorizedDatabaseOperationError';
  }
}

function assertAuthorizedTarget(schema: string, table: string): void {
  if (schema !== CLT_WF_ALLOWED_SCHEMA || table !== CLT_WF_ALLOWED_TABLE) {
    throw new UnauthorizedDatabaseOperationError(
      `Refused SQL build: only [${CLT_WF_ALLOWED_SCHEMA}].[${CLT_WF_ALLOWED_TABLE}] is authorized.`,
    );
  }

  if (!SAFE_SQL_IDENTIFIER.test(schema) || !SAFE_SQL_IDENTIFIER.test(table)) {
    throw new UnauthorizedDatabaseOperationError('Invalid SQL target identifier.');
  }
}

export function buildAuthorizedSelectStatement(schema: string, table: string): string {
  assertAuthorizedTarget(schema, table);
  const quotedColumns = CLT_WF_COLUMN_NAMES.map((col) => `[${col}]`).join(', ');
  return `SELECT ${quotedColumns} FROM [${schema}].[${table}] ORDER BY [DESIGNNO] ASC;`;
}

export function buildAuthorizedInsertStatement(
  schema: string,
  table: string,
  record: CltWfInput,
): AuthorizedInsertStatement {
  assertAuthorizedTarget(schema, table);

  const inputKeys = Object.keys(record);
  for (const key of inputKeys) {
    if (!ALLOWED_COLUMN_SET.has(key)) {
      throw new UnauthorizedDatabaseOperationError(
        `Refused SQL build: column "${key}" is not in the authorized cloth_wf allowlist.`,
      );
    }
  }

  const quotedColumns = CLT_WF_COLUMN_NAMES.map((col) => `[${col}]`).join(', ');
  const paramPlaceholders = CLT_WF_COLUMN_NAMES.map((col) => `@${col}`).join(', ');
  const sqlText = `INSERT INTO [${schema}].[${table}] (${quotedColumns}) VALUES (${paramPlaceholders});`;

  const parameters: BoundParameter[] = CLT_WF_COLUMN_NAMES.map((col) => {
    const val = record[col];
    if (col === 'DESIGNNO') {
      return {
        name: col,
        sqlType: 'NVarChar',
        value: String(val),
      };
    }
    return {
      name: col,
      sqlType: 'Int',
      value: Number(val),
    };
  });

  return { sqlText, parameters };
}
