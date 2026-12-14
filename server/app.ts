import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import {
  cltWfPayloadSchema,
  DESIGNNO_MAX_LENGTH,
  type CltWfInput,
} from '../shared/cltWfSchema.js';
import type { EnrichedClothWfRecord, ErpDesignInfo } from '../shared/workflowLogic.js';
import { getSafeTargetMetadata, type SafeTargetMetadata } from './config.js';
import {
  DatabaseOperationError,
  getSingleDesignErpDetails,
  insertCltWfRecord,
  invalidateCltWfCaches,
  listClothWfRecords,
  listEnrichedClothWfRecords,
  listIbpoDesigns,
  type DbQueryOptions,
} from './db.js';
import type { DesignErpEnrichment } from './erpQueries.js';

export interface AppDependencies {
  listRecords?: (options?: DbQueryOptions) => Promise<CltWfInput[]>;
  listEnrichedRecords?: (options?: DbQueryOptions) => Promise<EnrichedClothWfRecord[]>;
  searchIbpo?: (query: string, options?: DbQueryOptions) => Promise<ErpDesignInfo[]>;
  getDesignErpDetails?: (
    designNo: string,
    options?: DbQueryOptions,
  ) => Promise<DesignErpEnrichment>;
  insertRecord?: (record: CltWfInput) => Promise<{ rowsAffected: number }>;
  getMetadata?: () => SafeTargetMetadata;
  serveStatic?: boolean;
}

function isForceRefresh(val: unknown): boolean {
  return val === '1' || val === 'true';
}

function setServerTimingHeader(res: Response, startNs: bigint): void {
  const durationMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
  res.setHeader('Server-Timing', `app;dur=${durationMs.toFixed(1)}`);
}

declare const __TNA_PROD_BUNDLE__: boolean | undefined;

interface CachedStaticAsset {
  raw: Buffer;
  gzip: Buffer | null;
  contentType: string;
  cacheControl: string;
  etag: string;
}

const STATIC_MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg']);

function loadStaticAssetCache(rootDir: string): Map<string, CachedStaticAsset> {
  const assets = new Map<string, CachedStaticAsset>();

  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (!entry.isFile()) {
        continue;
      }
      const relPosix = `/${path.relative(rootDir, fullPath).split(path.sep).join('/')}`;
      const ext = path.extname(entry.name).toLowerCase();
      const raw = fs.readFileSync(fullPath);
      const gzip =
        COMPRESSIBLE_EXTS.has(ext) && raw.byteLength > 512
          ? zlib.gzipSync(raw, { level: 6 })
          : null;
      const hash = crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16);
      const cacheControl =
        relPosix === '/index.html'
          ? 'no-cache'
          : relPosix.startsWith('/assets/')
            ? 'public, max-age=31536000, immutable'
            : 'public, max-age=3600';

      assets.set(relPosix, {
        raw,
        gzip,
        contentType: STATIC_MIME_TYPES[ext] ?? 'application/octet-stream',
        cacheControl,
        etag: `"${hash}"`,
      });
    }
  };

  walk(rootDir);
  return assets;
}

function sendCachedAsset(req: Request, res: Response, asset: CachedStaticAsset): void {
  res.setHeader('Content-Type', asset.contentType);
  res.setHeader('Cache-Control', asset.cacheControl);
  res.setHeader('ETag', asset.etag);
  res.setHeader('Vary', 'Accept-Encoding');

  if (req.headers['if-none-match'] === asset.etag) {
    res.status(304).end();
    return;
  }

  const acceptEncoding = String(req.headers['accept-encoding'] ?? '');
  const useGzip = Boolean(asset.gzip) && acceptEncoding.includes('gzip');
  const body = useGzip ? asset.gzip! : asset.raw;

  if (useGzip) {
    res.setHeader('Content-Encoding', 'gzip');
  }
  res.setHeader('Content-Length', String(body.byteLength));

  if (req.method === 'HEAD') {
    res.status(200).end();
    return;
  }
  res.status(200).send(body);
}

export function createApp(deps: AppDependencies = {}) {
  const app = express();
  const listBaseRecords =
    deps.listRecords ??
    (deps.listEnrichedRecords
      ? async (options?: DbQueryOptions) =>
          (await deps.listEnrichedRecords!(options)).map((item) => item.record)
      : (options?: DbQueryOptions) => listClothWfRecords(undefined, options));
  const listEnrichedRecords =
    deps.listEnrichedRecords ??
    (deps.listRecords
      ? async (options?: DbQueryOptions) => {
          const rows = await deps.listRecords!(options);
          return rows.map((record) => ({
            record,
            ibpoNo: null,
            orderDate: null,
            targetDate: null,
            targetTotalDays: null,
            stageActuals: {},
          }));
        }
      : (options?: DbQueryOptions) => listEnrichedClothWfRecords(options));
  const searchIbpo =
    deps.searchIbpo ?? ((q: string, options?: DbQueryOptions) => listIbpoDesigns(q, options));
  const getDesignErpDetails =
    deps.getDesignErpDetails ??
    ((dn: string, options?: DbQueryOptions) => getSingleDesignErpDetails(dn, options));
  const insertRecord = deps.insertRecord ?? ((record: CltWfInput) => insertCltWfRecord(record));
  const getMetadata = deps.getMetadata ?? getSafeTargetMetadata;
  const isBundledProd = typeof __TNA_PROD_BUNDLE__ !== 'undefined' && __TNA_PROD_BUNDLE__;
  const shouldServeStatic =
    deps.serveStatic ?? (isBundledProd || process.env.NODE_ENV === 'production');

  app.disable('x-powered-by');
  app.use(
    helmet({
      hsts: false,
      contentSecurityPolicy: shouldServeStatic
        ? {
            useDefaults: true,
            directives: {
              'upgrade-insecure-requests': null,
            },
          }
        : false,
    }),
  );

  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.use(express.json({ limit: '16kb' }));

  // Handle malformed JSON request bodies without leaking internal stack traces
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in (err as object)) {
      res.status(400).json({
        ok: false,
        error: 'Invalid JSON request payload.',
      });
      return;
    }
    next(err);
  });

  app.get('/api/health', (_req, res) => {
    const target = getMetadata();
    res.json({
      ok: true,
      service: 'tna-clt-wf-dashboard',
      target,
    });
  });

  app.get('/api/ibpo-designs', async (req, res) => {
    const startNs = process.hrtime.bigint();
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const forceRefresh = isForceRefresh(req.query.refresh);
    try {
      const designs = await searchIbpo(q, { forceRefresh });
      setServerTimingHeader(res, startNs);
      res.json({
        ok: true,
        count: designs.length,
        designs,
      });
    } catch (err) {
      if (err instanceof DatabaseOperationError) {
        res.status(err.statusCode).json({
          ok: false,
          error: err.message,
        });
        return;
      }
      res.status(500).json({
        ok: false,
        error: 'Unable to retrieve IBPO / Design numbers from ERP database.',
      });
    }
  });

  app.get('/api/erp-design-actuals', async (req, res) => {
    const startNs = process.hrtime.bigint();
    const raw = typeof req.query.designNo === 'string' ? req.query.designNo.trim() : '';
    if (!raw || raw.length > DESIGNNO_MAX_LENGTH) {
      res.status(400).json({
        ok: false,
        error: `designNo query parameter is required (1–${DESIGNNO_MAX_LENGTH} characters).`,
      });
      return;
    }

    const forceRefresh = isForceRefresh(req.query.refresh);
    try {
      const details = await getDesignErpDetails(raw, { forceRefresh });
      setServerTimingHeader(res, startNs);
      res.json({
        ok: true,
        designNo: raw,
        ...details,
      });
    } catch (err) {
      if (err instanceof DatabaseOperationError) {
        res.status(err.statusCode).json({
          ok: false,
          error: err.message,
        });
        return;
      }
      res.status(500).json({
        ok: false,
        error: 'Unable to retrieve ERP actual dates for this design.',
      });
    }
  });

  app.get('/api/cloth-wf', async (req, res) => {
    const startNs = process.hrtime.bigint();
    const includeMode = req.query.include === 'base' ? 'base' : 'full';
    const forceRefresh = isForceRefresh(req.query.refresh);
    try {
      if (includeMode === 'base') {
        const records = await listBaseRecords({ forceRefresh });
        const items: EnrichedClothWfRecord[] = records.map((record) => ({
          record,
          ibpoNo: null,
          orderDate: null,
          targetDate: null,
          targetTotalDays: null,
          stageActuals: {},
        }));
        setServerTimingHeader(res, startNs);
        res.json({
          ok: true,
          mode: 'base',
          count: records.length,
          records,
          items,
        });
        return;
      }

      const items = await listEnrichedRecords({ forceRefresh });
      setServerTimingHeader(res, startNs);
      res.json({
        ok: true,
        mode: 'full',
        count: items.length,
        records: items.map((item) => item.record),
        items,
      });
    } catch (err) {
      if (err instanceof DatabaseOperationError) {
        res.status(err.statusCode).json({
          ok: false,
          error: err.message,
        });
        return;
      }

      res.status(500).json({
        ok: false,
        error: 'Unable to load records from [dbo].[cloth_wf].',
      });
    }
  });

  app.post('/api/cloth-wf', async (req, res) => {
    const parsed = cltWfPayloadSchema.safeParse(req.body);

    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      const generalErrors: string[] = [];

      for (const issue of parsed.error.issues) {
        if (issue.code === 'unrecognized_keys' && issue.keys.length > 0) {
          generalErrors.push(`Unrecognized field(s) rejected: ${issue.keys.join(', ')}`);
        } else if (issue.path.length > 0) {
          const field = String(issue.path[0]);
          if (!fieldErrors[field]) {
            fieldErrors[field] = issue.message;
          }
        } else {
          generalErrors.push(issue.message);
        }
      }

      res.status(400).json({
        ok: false,
        error:
          generalErrors[0] ??
          Object.values(fieldErrors)[0] ??
          'Validation failed. Please review your input fields.',
        fieldErrors,
      });
      return;
    }

    try {
      const result = await insertRecord(parsed.data);
      invalidateCltWfCaches();
      const insertedAt = new Date().toISOString();

      res.status(201).json({
        ok: true,
        message: `Successfully inserted Design No "${parsed.data.DESIGNNO}" into [dbo].[cloth_wf].`,
        rowsAffected: result.rowsAffected,
        insertedAt,
        record: parsed.data,
      });
    } catch (err) {
      if (err instanceof DatabaseOperationError) {
        res.status(err.statusCode).json({
          ok: false,
          error: err.message,
        });
        return;
      }

      res.status(500).json({
        ok: false,
        error: 'Unable to insert record into [dbo].[cloth_wf].',
      });
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({
      ok: false,
      error: 'API endpoint not found or method not permitted.',
    });
  });

  if (shouldServeStatic) {
    const cwdDistDir = path.resolve(process.cwd(), 'dist', 'client');
    const relDistDir = typeof __dirname !== 'undefined' ? path.resolve(__dirname, '..', 'client') : cwdDistDir;
    const clientDistDir = fs.existsSync(cwdDistDir) ? cwdDistDir : relDistDir;
    if (fs.existsSync(clientDistDir)) {
      const staticCache = loadStaticAssetCache(clientDistDir);
      const indexAsset = staticCache.get('/index.html');

      app.use((req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          next();
          return;
        }
        const normalizedPath = req.path === '/' ? '/index.html' : req.path;
        const exactAsset = staticCache.get(normalizedPath);
        if (exactAsset) {
          sendCachedAsset(req, res, exactAsset);
          return;
        }
        if (indexAsset && !path.extname(normalizedPath)) {
          sendCachedAsset(req, res, indexAsset);
          return;
        }
        next();
      });

      app.use(
        express.static(clientDistDir, {
          maxAge: '1h',
          setHeaders: (res, filePath) => {
            if (filePath.endsWith('index.html')) {
              res.setHeader('Cache-Control', 'no-cache');
            }
          },
        }),
      );
      app.use((_req, res) => {
        res.sendFile(path.join(clientDistDir, 'index.html'));
      });
    }
  }

  return app;
}
