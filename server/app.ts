import fs from 'node:fs';
import path from 'node:path';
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
  listEnrichedClothWfRecords,
  listIbpoDesigns,
} from './db.js';
import type { DesignErpEnrichment } from './erpQueries.js';

export interface AppDependencies {
  listRecords?: () => Promise<CltWfInput[]>;
  listEnrichedRecords?: () => Promise<EnrichedClothWfRecord[]>;
  searchIbpo?: (query: string) => Promise<ErpDesignInfo[]>;
  getDesignErpDetails?: (designNo: string) => Promise<DesignErpEnrichment>;
  insertRecord?: (record: CltWfInput) => Promise<{ rowsAffected: number }>;
  getMetadata?: () => SafeTargetMetadata;
  serveStatic?: boolean;
}

export function createApp(deps: AppDependencies = {}) {
  const app = express();
  const listEnrichedRecords =
    deps.listEnrichedRecords ??
    (deps.listRecords
      ? async () => {
          const rows = await deps.listRecords!();
          return rows.map((record) => ({
            record,
            ibpoNo: null,
            orderDate: null,
            targetDate: null,
            targetTotalDays: null,
            stageActuals: {},
          }));
        }
      : () => listEnrichedClothWfRecords());
  const searchIbpo = deps.searchIbpo ?? ((q: string) => listIbpoDesigns(q));
  const getDesignErpDetails =
    deps.getDesignErpDetails ?? ((dn: string) => getSingleDesignErpDetails(dn));
  const insertRecord = deps.insertRecord ?? ((record: CltWfInput) => insertCltWfRecord(record));
  const getMetadata = deps.getMetadata ?? getSafeTargetMetadata;
  const shouldServeStatic = deps.serveStatic ?? process.env.NODE_ENV === 'production';

  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: shouldServeStatic ? undefined : false,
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
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    try {
      const designs = await searchIbpo(q);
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
    const raw = typeof req.query.designNo === 'string' ? req.query.designNo.trim() : '';
    if (!raw || raw.length > DESIGNNO_MAX_LENGTH) {
      res.status(400).json({
        ok: false,
        error: `designNo query parameter is required (1–${DESIGNNO_MAX_LENGTH} characters).`,
      });
      return;
    }

    try {
      const details = await getDesignErpDetails(raw);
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

  app.get('/api/cloth-wf', async (_req, res) => {
    try {
      const items = await listEnrichedRecords();
      res.json({
        ok: true,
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
    const clientDistDir = path.resolve(process.cwd(), 'dist', 'client');
    if (fs.existsSync(clientDistDir)) {
      app.use(express.static(clientDistDir));
      app.use((_req, res) => {
        res.sendFile(path.join(clientDistDir, 'index.html'));
      });
    }
  }

  return app;
}
