import dotenv from 'dotenv';
import { z } from 'zod';
import { CLT_WF_ALLOWED_SCHEMA, CLT_WF_ALLOWED_TABLE } from '../shared/cltWfSchema.js';

dotenv.config({ quiet: true });

const booleanFromEnv = z
  .enum(['true', 'false'])
  .default('false')
  .transform((val) => val === 'true');

const SAFE_DB_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DB_SERVER: z.string().trim().min(1),
  DB_PORT: z.coerce.number().int().min(1).max(65535).default(1433),
  DB_NAME: z.string().trim().min(1),
  DB_ERP_NAME: z
    .string()
    .trim()
    .regex(SAFE_DB_IDENTIFIER, 'Invalid ERP database identifier')
    .default('Dinesh_Weaving_ERP'),
  DB_USER: z.string().trim().min(1),
  DB_PASSWORD: z.string().min(1),
  DB_ENCRYPT: booleanFromEnv,
  DB_TRUST_SERVER_CERTIFICATE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((val) => val === 'true'),
  DB_ALLOWED_SCHEMA: z.string().trim().default(CLT_WF_ALLOWED_SCHEMA),
  DB_ALLOWED_TABLE: z.string().trim().default(CLT_WF_ALLOWED_TABLE),
});

export interface AppDbConfig {
  server: string;
  port: number;
  database: string;
  erpDatabase: string;
  user: string;
  password: string;
  encrypt: boolean;
  trustServerCertificate: boolean;
  allowedSchema: typeof CLT_WF_ALLOWED_SCHEMA;
  allowedTable: typeof CLT_WF_ALLOWED_TABLE;
}

export interface SafeTargetMetadata {
  database: string;
  erpDatabase: string;
  schema: typeof CLT_WF_ALLOWED_SCHEMA;
  table: typeof CLT_WF_ALLOWED_TABLE;
  mode: 'SELECT_AND_INSERT';
  configured: boolean;
}

export class ConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigurationError';
  }
}

export function loadServerPort(): number {
  const rawPort = Number(process.env.PORT ?? 4000);
  if (Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535) {
    return rawPort;
  }
  return 4000;
}

export function loadDbConfig(): AppDbConfig {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const missingKeys = parsed.error.issues.map((issue) => issue.path.join('.')).filter(Boolean);
    throw new ConfigurationError(
      `Missing or invalid server database environment configuration (${missingKeys.join(', ')}).`,
    );
  }

  const data = parsed.data;
  if (data.DB_ALLOWED_SCHEMA !== CLT_WF_ALLOWED_SCHEMA || data.DB_ALLOWED_TABLE !== CLT_WF_ALLOWED_TABLE) {
    throw new ConfigurationError(
      `Unauthorized target table configuration. Only [${CLT_WF_ALLOWED_SCHEMA}].[${CLT_WF_ALLOWED_TABLE}] is permitted.`,
    );
  }

  return {
    server: data.DB_SERVER,
    port: data.DB_PORT,
    database: data.DB_NAME,
    erpDatabase: data.DB_ERP_NAME,
    user: data.DB_USER,
    password: data.DB_PASSWORD,
    encrypt: data.DB_ENCRYPT,
    trustServerCertificate: data.DB_TRUST_SERVER_CERTIFICATE,
    allowedSchema: CLT_WF_ALLOWED_SCHEMA,
    allowedTable: CLT_WF_ALLOWED_TABLE,
  };
}

export function getSafeTargetMetadata(): SafeTargetMetadata {
  try {
    const cfg = loadDbConfig();
    return {
      database: cfg.database,
      erpDatabase: cfg.erpDatabase,
      schema: cfg.allowedSchema,
      table: cfg.allowedTable,
      mode: 'SELECT_AND_INSERT',
      configured: true,
    };
  } catch {
    return {
      database: process.env.DB_NAME?.trim() || 'Dinesh_Weaving_Master',
      erpDatabase: process.env.DB_ERP_NAME?.trim() || 'Dinesh_Weaving_ERP',
      schema: CLT_WF_ALLOWED_SCHEMA,
      table: CLT_WF_ALLOWED_TABLE,
      mode: 'SELECT_AND_INSERT',
      configured: false,
    };
  }
}
