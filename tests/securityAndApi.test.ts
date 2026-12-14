import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { cltWfPayloadSchema, CLT_WF_COLUMN_NAMES } from '../shared/cltWfSchema.js';
import {
  addDaysToDateStr,
  calculateAllocationSummary,
  computeDesignWorkflow,
  diffDaysDateStr,
  findCurrentStageColumn,
  formatDisplayDate,
  sortWorkflowsByUrgency,
  toDateOnlyFromDbValue,
} from '../shared/workflowLogic.js';
import { createApp } from '../server/app.js';
import {
  insertCltWfRecord,
  listClothWfRecords,
  mapDatabaseError,
  type DbPoolLike,
  type DbQueryOptions,
} from '../server/db.js';
import {
  fetchEnrichedErpDataForDesigns,
  searchIbpoDesignsFromErp,
} from '../server/erpQueries.js';
import {
  buildAuthorizedInsertStatement,
  buildAuthorizedSelectStatement,
  UnauthorizedDatabaseOperationError,
} from '../server/sqlBuilder.js';
import {
  buildDesignsSummaryCsv,
  buildSingleTimelineCsv,
  escapeCsvCell,
} from '../client/utils/exportWorkflow.js';

const VALID_SAMPLE = {
  DESIGNNO: 'DES001',
  GREYYARN: 100,
  DYEDYARN: 80,
  WARPINGANDSIZING: 75,
  WEAVING: 70,
  GINSPECTION: 68,
  PROCESSING: 65,
  FINISHING: 60,
  INSPECTION: 55,
  DISPATCH: 50,
};

test('cltWfPayloadSchema accepts valid values and trims DESIGNNO', () => {
  const parsed = cltWfPayloadSchema.parse({
    ...VALID_SAMPLE,
    DESIGNNO: '  DES003  ',
    GREYYARN: '120',
  });

  assert.equal(parsed.DESIGNNO, 'DES003');
  assert.equal(parsed.GREYYARN, 120);
  assert.deepEqual(Object.keys(parsed), [...CLT_WF_COLUMN_NAMES]);
});

test('cltWfPayloadSchema rejects extra unmapped keys, decimals, negative values, and DESIGNNO > 50', () => {
  const withExtra = cltWfPayloadSchema.safeParse({
    ...VALID_SAMPLE,
    EXTRA_COLUMN: 'hack',
  });
  assert.equal(withExtra.success, false);

  const withDecimal = cltWfPayloadSchema.safeParse({
    ...VALID_SAMPLE,
    WEAVING: '70.5',
  });
  assert.equal(withDecimal.success, false);

  const withNegative = cltWfPayloadSchema.safeParse({
    ...VALID_SAMPLE,
    DISPATCH: -1,
  });
  assert.equal(withNegative.success, false);

  const withTooLongDesign = cltWfPayloadSchema.safeParse({
    ...VALID_SAMPLE,
    DESIGNNO: 'D'.repeat(51),
  });
  assert.equal(withTooLongDesign.success, false);

  const withEmptyDesign = cltWfPayloadSchema.safeParse({
    ...VALID_SAMPLE,
    DESIGNNO: '   ',
  });
  assert.equal(withEmptyDesign.success, false);
});

test('SQL builder strictly allows only [dbo].[cloth_wf] for SELECT and parameterized INSERT', () => {
  const selectSql = buildAuthorizedSelectStatement('dbo', 'cloth_wf');
  assert.equal(
    selectSql,
    'SELECT [DESIGNNO], [GREYYARN], [DYEDYARN], [WARPINGANDSIZING], [WEAVING], [GINSPECTION], [PROCESSING], [FINISHING], [INSPECTION], [DISPATCH] FROM [dbo].[cloth_wf] ORDER BY [DESIGNNO] ASC;',
  );

  const built = buildAuthorizedInsertStatement('dbo', 'cloth_wf', VALID_SAMPLE);
  assert.equal(
    built.sqlText,
    'INSERT INTO [dbo].[cloth_wf] ([DESIGNNO], [GREYYARN], [DYEDYARN], [WARPINGANDSIZING], [WEAVING], [GINSPECTION], [PROCESSING], [FINISHING], [INSPECTION], [DISPATCH]) VALUES (@DESIGNNO, @GREYYARN, @DYEDYARN, @WARPINGANDSIZING, @WEAVING, @GINSPECTION, @PROCESSING, @FINISHING, @INSPECTION, @DISPATCH);',
  );
  assert.equal(built.parameters.length, 10);
  assert.equal(built.parameters[5]?.name, 'GINSPECTION');
  assert.equal(built.parameters[5]?.value, 68);
  assert.equal(built.parameters[0]?.sqlType, 'NVarChar');
  assert.equal(built.parameters[1]?.sqlType, 'Int');

  assert.throws(
    () => buildAuthorizedSelectStatement('dbo', 'other_table'),
    UnauthorizedDatabaseOperationError,
  );
  assert.throws(
    () => buildAuthorizedInsertStatement('dbo', 'other_table', VALID_SAMPLE),
    UnauthorizedDatabaseOperationError,
  );
  assert.throws(
    () => buildAuthorizedInsertStatement('sys', 'cloth_wf', VALID_SAMPLE),
    UnauthorizedDatabaseOperationError,
  );
});

test('buildAuthorizedInsertStatement treats SQL injection strings strictly as parameter values', () => {
  const malicious = {
    ...VALID_SAMPLE,
    DESIGNNO: "DES001'; DROP TABLE cloth_wf; --",
  };
  const built = buildAuthorizedInsertStatement('dbo', 'cloth_wf', malicious);

  assert.ok(!built.sqlText.includes('DROP TABLE'));
  assert.equal(built.parameters[0]?.value, "DES001'; DROP TABLE cloth_wf; --");
});

test('insertCltWfRecord and listClothWfRecords use [dbo].[cloth_wf] only', async () => {
  const boundInputs: Array<{ name: string; value: unknown }> = [];
  const executedQueries: string[] = [];

  const fakePool: DbPoolLike = {
    connected: true,
    request() {
      const req = {
        input(name: string, _type: unknown, value: unknown) {
          boundInputs.push({ name, value });
          return req;
        },
        async query(command: string) {
          executedQueries.push(command);
          if (command.startsWith('SELECT ')) {
            return { recordset: [{ ...VALID_SAMPLE, GINSPECTION: null }] };
          }
          return { rowsAffected: [1] };
        },
      };
      return req;
    },
    async close() {},
  };

  const rows = await listClothWfRecords(fakePool);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.DESIGNNO, 'DES001');
  assert.equal(rows[0]?.GINSPECTION, 0);
  assert.match(executedQueries[0] ?? '', /^SELECT .* FROM \[dbo\]\.\[cloth_wf\]/);

  const result = await insertCltWfRecord(VALID_SAMPLE, fakePool);
  assert.equal(result.rowsAffected, 1);
  assert.match(executedQueries[1] ?? '', /^INSERT INTO \[dbo\]\.\[cloth_wf\]/);
  assert.equal(boundInputs.length, 10);
  assert.deepEqual(boundInputs[0], { name: 'DESIGNNO', value: 'DES001' });
});

test('workflowLogic computes date-only sequential Plan Dates, buffer remaining, and ERP Plan-vs-Actual comparisons', () => {
  assert.equal(addDaysToDateStr('2026-12-01', 45), '2027-01-15');
  assert.equal(diffDaysDateStr('2026-12-08', '2026-12-10'), -2);
  assert.equal(diffDaysDateStr('2026-12-23', '2026-12-20'), 3);
  assert.equal(formatDisplayDate('2026-12-08'), '08 Dec 2026');
  assert.equal(toDateOnlyFromDbValue(new Date('2026-12-10T00:00:00.000Z')), '2026-12-10');

  const allocBuffer = calculateAllocationSummary(
    {
      GREYYARN: 5,
      DYEDYARN: 5,
      WARPINGANDSIZING: 8,
      WEAVING: 7,
      GINSPECTION: 3,
      PROCESSING: 6,
      FINISHING: 5,
      INSPECTION: 5,
      DISPATCH: 4,
    },
    55,
  );
  assert.equal(allocBuffer.totalAllocatedDays, 48);
  assert.equal(allocBuffer.bufferRemainingDays, 7);
  assert.equal(allocBuffer.state, 'buffer_available');

  const sample48 = {
    DESIGNNO: 'DEPL000-11498',
    GREYYARN: 5,
    DYEDYARN: 5,
    WARPINGANDSIZING: 8,
    WEAVING: 7,
    GINSPECTION: 3,
    PROCESSING: 6,
    FINISHING: 5,
    INSPECTION: 5,
    DISPATCH: 4,
  };

  const wf = computeDesignWorkflow(
    {
      record: sample48,
      ibpoNo: '11498',
      orderDate: '2026-12-05',
      targetDate: '2027-01-29',
      targetTotalDays: 55,
      stageActuals: {
        // Stage 1: Dec 05 -> Dec 10; Actual Dec 08 => 2 Days Early (green)
        GREYYARN: { actualDate: '2026-12-08', qty: 450, sourceTable: 'dbo.Yarn_Delivery' },
        // Stage 2: Dec 10 -> Dec 15; Actual Dec 15 => On Time (green)
        DYEDYARN: { actualDate: '2026-12-15', qty: 440, sourceTable: 'dbo.Yarn_Received' },
        // Stage 3: Dec 15 -> Dec 23; Actual Dec 26 => 3 Days Delayed (red)
        WARPINGANDSIZING: { actualDate: '2026-12-26', qty: 1200, sourceTable: 'dbo.Warp_Received' },
      },
    },
    undefined,
    '2026-12-10',
  );

  assert.equal(wf.ibpoNo, '11498');
  assert.equal(wf.stages.length, 9);
  assert.equal(wf.expectedFinishDate, '2027-01-22');
  assert.equal(wf.targetFinishDate, '2027-01-29');
  assert.equal(wf.completedStages, 3);
  assert.equal(wf.inProgressStages, 1);
  assert.equal(wf.overallStatus, 'In Progress');
  assert.equal(wf.schedulePerformance, 'Delayed');

  assert.equal(wf.stages[0]?.column, 'GREYYARN');
  assert.equal(wf.stages[0]?.label, 'Grey Yarn / Grey Fabric');
  assert.equal(wf.stages[0]?.planStartDate, '2026-12-05');
  assert.equal(wf.stages[0]?.planEndDate, '2026-12-10');
  assert.equal(wf.stages[0]?.status, 'Early');
  assert.equal(wf.stages[0]?.statusDetail, '2 Days Early');
  assert.equal(wf.stages[0]?.color, 'green');
  assert.equal(wf.stages[0]?.actualQty, 450);

  assert.equal(wf.stages[1]?.planEndDate, '2026-12-15');
  assert.equal(wf.stages[1]?.status, 'On Time');
  assert.equal(wf.stages[1]?.color, 'green');

  assert.equal(wf.stages[2]?.planEndDate, '2026-12-23');
  assert.equal(wf.stages[2]?.status, 'Delayed');
  assert.equal(wf.stages[2]?.statusDetail, '3 Days Delayed');
  assert.equal(wf.stages[2]?.color, 'red');

  // First uncompleted stage after completed stages becomes In Progress (orange)
  assert.equal(wf.stages[3]?.status, 'In Progress');
  assert.equal(wf.stages[3]?.color, 'orange');
  assert.equal(wf.stages[3]?.actualDate, null);

  assert.equal(wf.stages[4]?.column, 'GINSPECTION');
  assert.equal(wf.stages[4]?.label, 'Greigh Inspection');
  assert.equal(wf.stages[4]?.stageNumber, 5);
  assert.equal(wf.stages[4]?.planStartDate, '2026-12-30');
  assert.equal(wf.stages[4]?.planEndDate, '2027-01-02');
  assert.equal(wf.stages[4]?.status, 'Pending');
  assert.equal(wf.stages[4]?.color, 'grey');
  assert.equal(wf.stages[4]?.actualDate, null);

  // Current stage after Stage 3 completed is Stage 4 (WEAVING)
  assert.equal(findCurrentStageColumn(wf), 'WEAVING');

  // If ERP actuals exist on stages 4..6 (like DEPL000-12566), current stage moves to Stage 7 (FINISHING)
  const midStageWf = computeDesignWorkflow(
    {
      record: sample48,
      ibpoNo: '12566',
      orderDate: '2026-12-09',
      targetDate: null,
      targetTotalDays: null,
      stageActuals: {
        WEAVING: { actualDate: '2026-12-09', qty: 29, sourceTable: 'dbo.Vendor_Cloth_Inw' },
        GINSPECTION: { actualDate: '2026-12-09', qty: 29, sourceTable: 'dbo.Production_Cloth_Chk' },
        PROCESSING: { actualDate: '2026-12-09', qty: 29, sourceTable: 'dbo.Cloth_Delivery' },
      },
    },
    undefined,
    '2026-12-11',
  );
  assert.equal(findCurrentStageColumn(midStageWf), 'FINISHING');

  // Urgent orders (fewer total days) sort to the front ahead of longer designs
  const longWf = computeDesignWorkflow(
    {
      record: { ...VALID_SAMPLE, DESIGNNO: 'DES_LONG' },
      ibpoNo: null,
      orderDate: '2026-12-05',
      targetDate: null,
      targetTotalDays: null,
      stageActuals: {},
    },
    undefined,
    '2026-12-10',
  );
  const shortWf = computeDesignWorkflow(
    {
      record: { ...sample48, DESIGNNO: 'DES_URGENT', WEAVING: 1, WARPINGANDSIZING: 1 },
      ibpoNo: null,
      orderDate: '2026-12-05',
      targetDate: null,
      targetTotalDays: null,
      stageActuals: {},
    },
    undefined,
    '2026-12-10',
  );
  const sorted = sortWorkflowsByUrgency([longWf, wf, shortWf]);
  assert.deepEqual(
    sorted.map((item) => item.record.DESIGNNO),
    ['DES_URGENT', 'DEPL000-11498', 'DES_LONG'],
  );
});

test('mapDatabaseError returns clear non-sensitive errors for SQL mismatches and conflicts', () => {
  const missingTable = mapDatabaseError({
    number: 208,
    message: "Invalid object name 'dbo.cloth_wf'.",
  });
  assert.equal(missingTable.statusCode, 422);
  assert.match(missingTable.message, /\[dbo\]\.\[cloth_wf\]/);
  assert.match(missingTable.message, /dbo\.cloth_wf/);

  const missingCol = mapDatabaseError({
    number: 207,
    message: "Invalid column name 'GREYYARN'.",
  });
  assert.equal(missingCol.statusCode, 422);
  assert.match(missingCol.message, /GREYYARN/);

  const duplicate = mapDatabaseError({ number: 2627 });
  assert.equal(duplicate.statusCode, 409);

  const denied = mapDatabaseError({ number: 229 });
  assert.equal(denied.statusCode, 403);
});

async function startTestServer(app: ReturnType<typeof createApp>) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to obtain test server port');
  }
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('HTTP API serves GET /api/ibpo-designs, GET /api/cloth-wf, safe /api/health, and validated POST /api/cloth-wf', async () => {
  const stored: Array<typeof VALID_SAMPLE> = [VALID_SAMPLE];

  const app = createApp({
    serveStatic: false,
    getMetadata: () => ({
      database: 'Dinesh_Weaving_Master',
      erpDatabase: 'Dinesh_Weaving_ERP',
      schema: 'dbo',
      table: 'cloth_wf',
      mode: 'SELECT_AND_INSERT',
      configured: true,
    }),
    searchIbpo: async (q) => [
      {
        designNo: 'DEPL000-11498',
        ibpoNo: '11498',
        orderDate: '2026-09-28',
        targetDate: '2026-11-15',
        targetTotalDays: 48,
      },
    ].filter((item) => !q || item.designNo.includes(q) || (item.ibpoNo ?? '').includes(q)),
    listRecords: async () => stored,
    getDesignErpDetails: async (designNo) => ({
      ibpoNo: designNo === 'DEPL000-12566' ? '12566' : null,
      orderDate: '2026-12-09',
      targetDate: '2026-12-12',
      targetTotalDays: 3,
      stageActuals: {
        WEAVING: {
          actualDate: '2026-12-09',
          qty: 120,
          lastRef: 'DC-101',
          sourceTable: 'dbo.Vendor_Cloth_Inw',
        },
        GINSPECTION: {
          actualDate: '2026-12-09',
          qty: 118,
          lastRef: 'CHK-55',
          sourceTable: 'dbo.Production_Cloth_Chk',
        },
      },
    }),
    insertRecord: async (record) => {
      stored.push(record);
      return { rowsAffected: 1 };
    },
  });

  const srv = await startTestServer(app);
  try {
    const healthRes = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthText = await healthRes.text();
    if (process.env.DB_PASSWORD) {
      assert.ok(!healthText.includes(process.env.DB_PASSWORD));
    }
    if (process.env.DB_SERVER) {
      assert.ok(!healthText.includes(process.env.DB_SERVER));
    }
    const healthJson = JSON.parse(healthText) as {
      ok: boolean;
      target: { table: string; mode: string; erpDatabase: string };
    };
    assert.ok(!('password' in healthJson.target));
    assert.ok(!('user' in healthJson.target));
    assert.ok(!('server' in healthJson.target));
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.target.table, 'cloth_wf');
    assert.equal(healthJson.target.erpDatabase, 'Dinesh_Weaving_ERP');
    assert.equal(healthJson.target.mode, 'SELECT_AND_INSERT');

    const ibpoRes = await fetch(`${srv.baseUrl}/api/ibpo-designs?q=11498`);
    assert.equal(ibpoRes.status, 200);
    const ibpoJson = (await ibpoRes.json()) as {
      ok: boolean;
      count: number;
      designs: Array<{ designNo: string; ibpoNo: string }>;
    };
    assert.equal(ibpoJson.ok, true);
    assert.equal(ibpoJson.count, 1);
    assert.equal(ibpoJson.designs[0]?.designNo, 'DEPL000-11498');

    const listRes = await fetch(`${srv.baseUrl}/api/cloth-wf`);
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as {
      ok: boolean;
      count: number;
      records: Array<typeof VALID_SAMPLE>;
      items: Array<{ record: typeof VALID_SAMPLE }>;
    };
    assert.equal(listJson.ok, true);
    assert.equal(listJson.count, 1);
    assert.equal(listJson.records[0]?.DESIGNNO, 'DES001');
    assert.equal(listJson.items[0]?.record.DESIGNNO, 'DES001');

    const badRes = await fetch(`${srv.baseUrl}/api/cloth-wf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...VALID_SAMPLE, WEAVING: 'abc', UNKNOWN: 1 }),
    });
    assert.equal(badRes.status, 400);
    const badJson = (await badRes.json()) as { ok: boolean; error: string };
    assert.equal(badJson.ok, false);
    assert.equal(stored.length, 1);

    const newRecord = { ...VALID_SAMPLE, DESIGNNO: 'DES002' };
    const goodRes = await fetch(`${srv.baseUrl}/api/cloth-wf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newRecord),
    });
    assert.equal(goodRes.status, 201);
    const goodJson = (await goodRes.json()) as { ok: boolean; rowsAffected: number };
    assert.equal(goodJson.ok, true);
    assert.equal(goodJson.rowsAffected, 1);
    assert.equal(stored.length, 2);

    const missingDesignRes = await fetch(`${srv.baseUrl}/api/erp-design-actuals`);
    assert.equal(missingDesignRes.status, 400);
    const missingDesignJson = (await missingDesignRes.json()) as { ok: boolean; error: string };
    assert.equal(missingDesignJson.ok, false);

    const erpActualsRes = await fetch(
      `${srv.baseUrl}/api/erp-design-actuals?designNo=DEPL000-12566`,
    );
    assert.equal(erpActualsRes.status, 200);
    const erpActualsJson = (await erpActualsRes.json()) as {
      ok: boolean;
      designNo: string;
      ibpoNo: string | null;
      orderDate: string | null;
      targetDate: string | null;
      targetTotalDays: number | null;
      stageActuals: Record<string, { actualDate: string | null; sourceTable?: string }>;
    };
    assert.equal(erpActualsJson.ok, true);
    assert.equal(erpActualsJson.designNo, 'DEPL000-12566');
    assert.equal(erpActualsJson.ibpoNo, '12566');
    assert.equal(erpActualsJson.orderDate, '2026-12-09');
    assert.equal(erpActualsJson.targetTotalDays, 3);
    assert.equal(erpActualsJson.stageActuals.WEAVING?.actualDate, '2026-12-09');
    assert.equal(erpActualsJson.stageActuals.GINSPECTION?.actualDate, '2026-12-09');
  } finally {
    await srv.close();
  }
});

test('CSV export builders escape formulas and include all 9 production stages', () => {
  assert.equal(escapeCsvCell('=1+1'), "'=1+1");
  assert.equal(escapeCsvCell(-5), '-5');
  assert.equal(escapeCsvCell('A, "B"'), '"A, ""B"""');

  const wf = computeDesignWorkflow(
    {
      record: { ...VALID_SAMPLE, DESIGNNO: 'DEPL000-12566' },
      ibpoNo: '12566',
      orderDate: '2026-12-09',
      targetDate: null,
      targetTotalDays: null,
      stageActuals: {
        WEAVING: {
          actualDate: '2026-12-09',
          qty: 29.4,
          lastRef: 'DC # 98',
          sourceTable: 'dbo.Vendor_Cloth_Inw',
        },
      },
    },
    undefined,
    '2026-12-11',
  );

  const summaryCsv = buildDesignsSummaryCsv([wf]);
  assert.match(summaryCsv, /Grey Yarn \/ Grey Fabric \(Days\)/);
  assert.match(summaryCsv, /Greigh Inspection \(Days\)/);
  assert.match(summaryCsv, /DEPL000-12566,#12566/);

  const timelineCsv = buildSingleTimelineCsv(wf);
  const timelineLines = timelineCsv.split('\r\n');
  assert.equal(timelineLines.length, 10); // 1 header + 9 stages
  assert.match(timelineCsv, /dbo\.Vendor_Cloth_Inw/);
  assert.match(timelineCsv, /DC # 98/);
});

test('ERP queries use SARGable design filter and parallel 11-table queries with single-pass Production_Cloth_Chk CTE', async () => {
  const executedSql: string[] = [];

  const fakeSqlTypes = {
    NVarChar: () => 'NVarChar',
  };

  const fakePool = {
    request() {
      const req = {
        input() {
          return req;
        },
        async query(command: string) {
          executedSql.push(command);
          if (command.includes('[BuyOrd_Posting]') && command.includes('WHERE Designno IS NOT NULL')) {
            return {
              recordset: [{ IbpoNo: '12566', DesignNo: 'DEPL000-12566', OrderDate: '2026-12-09', TargetDate: '2026-12-12' }],
            };
          }
          if (command.includes('[BuyOrd_Posting]')) {
            return {
              recordset: [{ DesignNo: 'DEPL000-12566', IbpoNo: '12566', OrderDate: '2026-12-09', TargetDate: '2026-12-12' }],
            };
          }
          if (command.includes('[Yarn_Delivery]')) {
            return {
              recordset: [{ DesignNo: 'DEPL000-12566', ActualDt: '2026-12-09', Qty: 100 }],
            };
          }
          if (command.includes('[Vendor_Cloth_Inw]')) {
            return {
              recordset: [{ DesignNo: 'DEPL000-12566', ActualDt: '2026-12-10', Qty: 200, LastDc: '88' }],
            };
          }
          if (command.includes('[Production_Cloth_Chk]')) {
            return {
              recordset: [{ DesignNo: 'DEPL000-12566', ActualDt: '2026-12-11', Qty: 195, LastRefNo: '178848', LastPiece: 'V1/1' }],
            };
          }
          return { recordset: [] };
        },
      };
      return req;
    },
  };

  const ibpoResults = await searchIbpoDesignsFromErp(
    fakeSqlTypes as never,
    fakePool as never,
    'Dinesh_Weaving_ERP',
    '12566',
  );
  assert.equal(ibpoResults.length, 1);
  assert.ok(!executedSql[0]?.includes('NULLIF(LTRIM(RTRIM(Designno))'));
  assert.match(executedSql[0] ?? '', /Designno IS NOT NULL AND Designno <> ''/);

  const erpMap = await fetchEnrichedErpDataForDesigns(
    fakeSqlTypes as never,
    fakePool as never,
    'Dinesh_Weaving_ERP',
    ['DEPL000-12566'],
  );
  assert.equal(executedSql.length, 12); // 1 for searchIbpo + 11 parallel ERP queries
  const prodChkSql = executedSql.find((s) => s.includes('[Production_Cloth_Chk]')) ?? '';
  assert.match(prodChkSql, /WITH Ranked AS/);
  assert.ok(!prodChkSql.includes('Agg AS'));

  const details = erpMap.get('DEPL000-12566');
  assert.equal(details?.ibpoNo, '12566');
  assert.equal(details?.stageActuals.GREYYARN?.actualDate, '2026-12-09');
  assert.equal(details?.stageActuals.WEAVING?.lastRef, 'DC # 88');
  assert.equal(details?.stageActuals.GINSPECTION?.lastRef, 'Ref #178848 • V1/1');
});

test('GET /api/cloth-wf supports progressive ?include=base mode, ?refresh=1 forwarding, and Server-Timing header', async () => {
  const seenBaseOpts: DbQueryOptions[] = [];
  const seenFullOpts: DbQueryOptions[] = [];

  const app = createApp({
    serveStatic: false,
    listRecords: async (opts) => {
      seenBaseOpts.push(opts ?? {});
      return [VALID_SAMPLE];
    },
    listEnrichedRecords: async (opts) => {
      seenFullOpts.push(opts ?? {});
      return [
        {
          record: VALID_SAMPLE,
          ibpoNo: '12566',
          orderDate: '2026-12-09',
          targetDate: '2026-12-12',
          targetTotalDays: 3,
          stageActuals: {},
        },
      ];
    },
  });

  const srv = await startTestServer(app);
  try {
    const baseRes = await fetch(`${srv.baseUrl}/api/cloth-wf?include=base`);
    assert.equal(baseRes.status, 200);
    assert.match(baseRes.headers.get('server-timing') ?? '', /^app;dur=/);
    const baseJson = (await baseRes.json()) as {
      ok: boolean;
      mode: string;
      count: number;
      items: Array<{ ibpoNo: string | null }>;
    };
    assert.equal(baseJson.mode, 'base');
    assert.equal(baseJson.count, 1);
    assert.equal(baseJson.items[0]?.ibpoNo, null);
    assert.equal(seenBaseOpts[0]?.forceRefresh, false);
    assert.equal(seenFullOpts.length, 0);

    const refreshRes = await fetch(`${srv.baseUrl}/api/cloth-wf?refresh=1`);
    assert.equal(refreshRes.status, 200);
    const refreshJson = (await refreshRes.json()) as {
      ok: boolean;
      mode: string;
      items: Array<{ ibpoNo: string | null }>;
    };
    assert.equal(refreshJson.mode, 'full');
    assert.equal(refreshJson.items[0]?.ibpoNo, '12566');
    assert.equal(seenFullOpts[0]?.forceRefresh, true);
  } finally {
    await srv.close();
  }
});
