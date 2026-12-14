import type sqlTypes from 'mssql';
import type { CltWfStageColumnName } from '../shared/cltWfSchema.js';
import {
  diffDaysDateStr,
  toDateOnlyFromDbValue,
  type ErpDesignInfo,
  type StageActualData,
} from '../shared/workflowLogic.js';

export interface DesignErpEnrichment {
  ibpoNo: string | null;
  orderDate: string | null;
  targetDate: string | null;
  targetTotalDays: number | null;
  stageActuals: Partial<Record<CltWfStageColumnName, StageActualData>>;
}

function normalizeDesignKey(designNo: string): string {
  return designNo.trim().toUpperCase();
}

function toSafeNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.round(value * 100) / 100;
  }
  return null;
}

function pickLaterDate(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return a >= b ? a : b;
}

export async function searchIbpoDesignsFromErp(
  sql: typeof sqlTypes,
  pool: sqlTypes.ConnectionPool,
  erpDb: string,
  searchQuery: string,
): Promise<ErpDesignInfo[]> {
  const trimmed = searchQuery.trim().slice(0, 50);
  const req = pool.request();

  let whereClause = "WHERE Designno IS NOT NULL AND Designno <> ''";
  if (trimmed) {
    req.input('q', sql.NVarChar(60), `%${trimmed}%`);
    whereClause +=
      ' AND (Designno LIKE @q OR CAST(refno AS NVARCHAR(30)) LIKE @q OR pono LIKE @q OR Po_Refno LIKE @q)';
  }

  const query = `
    SELECT TOP 50
      CAST(refno AS NVARCHAR(30)) AS IbpoNo,
      LTRIM(RTRIM(Designno)) AS DesignNo,
      refdt AS OrderDate,
      Prty_comp_dt AS TargetDate
    FROM [${erpDb}].[dbo].[BuyOrd_Posting]
    ${whereClause}
    ORDER BY refdt DESC, refno DESC;
  `;

  const result = await req.query(query);
  const seen = new Set<string>();
  const items: ErpDesignInfo[] = [];

  for (const row of result.recordset ?? []) {
    const designNo = typeof row.DesignNo === 'string' ? row.DesignNo.trim() : '';
    if (!designNo) continue;

    const key = normalizeDesignKey(designNo);
    if (seen.has(key)) continue;
    seen.add(key);

    const orderDate = toDateOnlyFromDbValue(row.OrderDate);
    const targetDate = toDateOnlyFromDbValue(row.TargetDate);
    const diff =
      orderDate && targetDate ? diffDaysDateStr(targetDate, orderDate) : null;

    items.push({
      designNo,
      ibpoNo: row.IbpoNo ? String(row.IbpoNo).trim() : null,
      orderDate,
      targetDate,
      targetTotalDays: diff !== null && diff > 0 ? diff : null,
    });
  }

  return items;
}

function buildDesignInClause(
  sql: typeof sqlTypes,
  req: sqlTypes.Request,
  designs: string[],
): string {
  return designs
    .map((design, idx) => {
      const paramName = `dn${idx}`;
      req.input(paramName, sql.NVarChar(50), design);
      return `@${paramName}`;
    })
    .join(', ');
}

export async function fetchEnrichedErpDataForDesigns(
  sql: typeof sqlTypes,
  pool: sqlTypes.ConnectionPool,
  erpDb: string,
  designNos: string[],
): Promise<Map<string, DesignErpEnrichment>> {
  const resultMap = new Map<string, DesignErpEnrichment>();
  const uniqueDesigns = Array.from(
    new Set(designNos.map((d) => d.trim()).filter(Boolean)),
  );

  for (const d of uniqueDesigns) {
    resultMap.set(normalizeDesignKey(d), {
      ibpoNo: null,
      orderDate: null,
      targetDate: null,
      targetTotalDays: null,
      stageActuals: {},
    });
  }

  if (uniqueDesigns.length === 0) {
    return resultMap;
  }

  // Process in safe parameter batches of up to 200 designs, executing all 11 independent
  // read-only ERP queries in parallel across our pooled connections.
  for (let offset = 0; offset < uniqueDesigns.length; offset += 200) {
    const batch = uniqueDesigns.slice(offset, offset + 200);

    const runQuery = async (buildSql: (inList: string) => string) => {
      const req = pool.request();
      const inList = buildDesignInClause(sql, req, batch);
      return req.query(buildSql(inList));
    };

    const [
      bpRes,
      yarnDlyRes,
      yarnRcvRes,
      sizingRes,
      warpRes,
      weavingRes,
      greighChkRes,
      procDlyRes,
      finInwRes,
      finChkRes,
      graRes,
    ] = await Promise.all([
      runQuery(
        (inList) => `
        SELECT LTRIM(RTRIM(Designno)) AS DesignNo,
               MAX(CAST(refno AS NVARCHAR(30))) AS IbpoNo,
               MAX(refdt) AS OrderDate,
               MAX(Prty_comp_dt) AS TargetDate
        FROM [${erpDb}].[dbo].[BuyOrd_Posting]
        WHERE Designno IN (${inList})
        GROUP BY LTRIM(RTRIM(Designno));`,
      ),
      runQuery(
        (inList) => `
        SELECT LTRIM(RTRIM(DesignNo)) AS DesignNo,
               MAX(Dcdt) AS ActualDt,
               SUM(ISNULL(qty, 0)) AS Qty
        FROM [${erpDb}].[dbo].[Yarn_Delivery]
        WHERE Delivery_Type = 'Dyeing' AND DesignNo IN (${inList})
        GROUP BY LTRIM(RTRIM(DesignNo));`,
      ),
      runQuery(
        (inList) => `
        SELECT LTRIM(RTRIM(DesignNo)) AS DesignNo,
               MAX(Dcdt) AS ActualDt,
               SUM(ISNULL(qty, 0)) AS Qty
        FROM [${erpDb}].[dbo].[Yarn_Received]
        WHERE DesignNo IN (${inList})
        GROUP BY LTRIM(RTRIM(DesignNo));`,
      ),
      runQuery(
        (inList) => `
        SELECT LTRIM(RTRIM(SPNo)) AS DesignNo,
               MAX(SetDt) AS ActualDt,
               SUM(ISNULL(TotSizMtr, 0)) AS Qty
        FROM [${erpDb}].[dbo].[Sizing_SetRepHead]
        WHERE SPNo IN (${inList})
        GROUP BY LTRIM(RTRIM(SPNo));`,
      ),
      runQuery(
        (inList) => `
        SELECT LTRIM(RTRIM(DesignNo)) AS DesignNo,
               MAX(Refdt) AS ActualDt,
               SUM(ISNULL(Mtrs, 0)) AS Qty
        FROM [${erpDb}].[dbo].[Warp_Received]
        WHERE DesignNo IN (${inList})
        GROUP BY LTRIM(RTRIM(DesignNo));`,
      ),
      runQuery(
        (inList) => `
        SELECT LTRIM(RTRIM(DesignNo)) AS DesignNo,
               MAX(Inwdt) AS ActualDt,
               SUM(ISNULL(Mtr, 0)) AS Qty,
               MAX(DCNo) AS LastDc
        FROM [${erpDb}].[dbo].[Vendor_Cloth_Inw]
        WHERE DesignNo IN (${inList})
        GROUP BY LTRIM(RTRIM(DesignNo));`,
      ),
      runQuery(
        (inList) => `
        WITH Ranked AS (
          SELECT LTRIM(RTRIM(DesignNo)) AS DesignNo,
                 refno,
                 APcno,
                 MAX(chkdt) OVER (PARTITION BY LTRIM(RTRIM(DesignNo))) AS ActualDt,
                 SUM(ISNULL(Chk_Mtr, 0)) OVER (PARTITION BY LTRIM(RTRIM(DesignNo))) AS Qty,
                 ROW_NUMBER() OVER (
                   PARTITION BY LTRIM(RTRIM(DesignNo))
                   ORDER BY chkdt DESC, refno DESC
                 ) AS rn
          FROM [${erpDb}].[dbo].[Production_Cloth_Chk]
          WHERE DesignNo IN (${inList})
        )
        SELECT DesignNo, ActualDt, Qty, refno AS LastRefNo, APcno AS LastPiece
        FROM Ranked
        WHERE rn = 1;`,
      ),
      runQuery(
        (inList) => `
        SELECT LTRIM(RTRIM(DesignNo)) AS DesignNo,
               MAX(Dcdt) AS ActualDt,
               SUM(ISNULL(Mtr, 0)) AS Qty,
               MAX(Dcno) AS LastDc
        FROM [${erpDb}].[dbo].[Cloth_Delivery]
        WHERE DesignNo IN (${inList})
        GROUP BY LTRIM(RTRIM(DesignNo));`,
      ),
      runQuery(
        (inList) => `
        SELECT LTRIM(RTRIM(DesignNo)) AS DesignNo,
               MAX(Dcdt) AS ActualDt,
               SUM(ISNULL(TMtr, 0)) AS Qty
        FROM [${erpDb}].[dbo].[Cloth_Pur_Inw]
        WHERE DesignNo IN (${inList})
        GROUP BY LTRIM(RTRIM(DesignNo));`,
      ),
      runQuery(
        (inList) => `
        SELECT LTRIM(RTRIM(DesignNo)) AS DesignNo,
               MAX(chkdt) AS ActualDt,
               SUM(ISNULL(okmtr, 0)) AS Qty
        FROM [${erpDb}].[dbo].[Cloth_Inw_Chk]
        WHERE DesignNo IN (${inList})
        GROUP BY LTRIM(RTRIM(DesignNo));`,
      ),
      runQuery(
        (inList) => `
        SELECT LTRIM(RTRIM(Designno)) AS DesignNo,
               MAX(GRADt) AS ActualDt,
               SUM(ISNULL(Mtr, 0)) AS Qty
        FROM [${erpDb}].[dbo].[Cloth_GRA]
        WHERE Designno IN (${inList})
        GROUP BY LTRIM(RTRIM(Designno));`,
      ),
    ]);

    const bpRows = bpRes.recordset ?? [];
    const yarnDlyRows = yarnDlyRes.recordset ?? [];
    const yarnRcvRows = yarnRcvRes.recordset ?? [];
    const sizingRows = sizingRes.recordset ?? [];
    const warpRows = warpRes.recordset ?? [];
    const weavingRows = weavingRes.recordset ?? [];
    const greighChkRows = greighChkRes.recordset ?? [];
    const procDlyRows = procDlyRes.recordset ?? [];
    const finInwRows = finInwRes.recordset ?? [];
    const finChkRows = finChkRes.recordset ?? [];
    const graRows = graRes.recordset ?? [];

    for (const row of bpRows) {
      const target = resultMap.get(normalizeDesignKey(String(row.DesignNo ?? '')));
      if (!target) continue;
      const orderDate = toDateOnlyFromDbValue(row.OrderDate);
      const targetDate = toDateOnlyFromDbValue(row.TargetDate);
      const diff =
        orderDate && targetDate ? diffDaysDateStr(targetDate, orderDate) : null;
      target.ibpoNo = row.IbpoNo ? String(row.IbpoNo).trim() : null;
      target.orderDate = orderDate;
      target.targetDate = targetDate;
      target.targetTotalDays = diff !== null && diff > 0 ? diff : null;
    }

    const assignSimpleStage = (
      rows: Array<Record<string, unknown>>,
      stageCol: CltWfStageColumnName,
      sourceTable: string,
      refPrefix?: string,
    ) => {
      for (const row of rows) {
        const target = resultMap.get(normalizeDesignKey(String(row.DesignNo ?? '')));
        if (!target) continue;
        const actualDate = toDateOnlyFromDbValue(row.ActualDt);
        if (!actualDate) continue;
        const lastDcVal = row.LastDc ? String(row.LastDc).trim() : null;
        target.stageActuals[stageCol] = {
          actualDate,
          qty: toSafeNumber(row.Qty),
          lastRef: lastDcVal && refPrefix ? `${refPrefix} ${lastDcVal}` : null,
          sourceTable,
        };
      }
    };

    assignSimpleStage(yarnDlyRows, 'GREYYARN', 'dbo.Yarn_Delivery');
    assignSimpleStage(yarnRcvRows, 'DYEDYARN', 'dbo.Yarn_Received');
    assignSimpleStage(weavingRows, 'WEAVING', 'dbo.Vendor_Cloth_Inw', 'DC #');
    assignSimpleStage(procDlyRows, 'PROCESSING', 'dbo.Cloth_Delivery', 'DC #');
    assignSimpleStage(finInwRows, 'FINISHING', 'dbo.Cloth_Pur_Inw');
    assignSimpleStage(finChkRows, 'INSPECTION', 'dbo.Cloth_Inw_Chk');
    assignSimpleStage(graRows, 'DISPATCH', 'dbo.Cloth_GRA');

    // Stage 3: Warping & Sizing (combine Sizing_SetRepHead and Warp_Received, taking latest date)
    const sizingMap = new Map<string, { dt: string | null; qty: number | null }>();
    for (const row of sizingRows) {
      const key = normalizeDesignKey(String(row.DesignNo ?? ''));
      sizingMap.set(key, {
        dt: toDateOnlyFromDbValue(row.ActualDt),
        qty: toSafeNumber(row.Qty),
      });
    }
    const warpMap = new Map<string, { dt: string | null; qty: number | null }>();
    for (const row of warpRows) {
      const key = normalizeDesignKey(String(row.DesignNo ?? ''));
      warpMap.set(key, {
        dt: toDateOnlyFromDbValue(row.ActualDt),
        qty: toSafeNumber(row.Qty),
      });
    }
    for (const d of batch) {
      const key = normalizeDesignKey(d);
      const target = resultMap.get(key);
      if (!target) continue;
      const s = sizingMap.get(key);
      const w = warpMap.get(key);
      const chosenDt = pickLaterDate(s?.dt ?? null, w?.dt ?? null);
      if (chosenDt) {
        const fromSizing = Boolean(s?.dt && s.dt === chosenDt);
        target.stageActuals.WARPINGANDSIZING = {
          actualDate: chosenDt,
          qty: fromSizing ? (s?.qty ?? w?.qty ?? null) : (w?.qty ?? s?.qty ?? null),
          sourceTable: fromSizing ? 'dbo.Sizing_SetRepHead' : 'dbo.Warp_Received',
        };
      }
    }

    // Stage 5: Greigh Inspection (dbo.Production_Cloth_Chk — latest check / last DC ref)
    for (const row of greighChkRows) {
      const target = resultMap.get(normalizeDesignKey(String(row.DesignNo ?? '')));
      if (!target) continue;
      const actualDate = toDateOnlyFromDbValue(row.ActualDt);
      if (!actualDate) continue;
      const refNo = row.LastRefNo ? `Ref #${String(row.LastRefNo).trim()}` : null;
      const piece = row.LastPiece ? String(row.LastPiece).trim() : null;
      const lastRef = [refNo, piece].filter(Boolean).join(' • ') || null;
      target.stageActuals.GINSPECTION = {
        actualDate,
        qty: toSafeNumber(row.Qty),
        lastRef,
        sourceTable: 'dbo.Production_Cloth_Chk',
      };
    }
  }

  return resultMap;
}
