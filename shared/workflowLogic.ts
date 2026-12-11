import {
  CLT_WF_STAGE_COLUMNS,
  type CltWfInput,
  type CltWfStageColumnName,
} from './cltWfSchema.js';

export type StageStatus = 'Early' | 'On Time' | 'Delayed' | 'In Progress' | 'Pending';
export type StageColor = 'green' | 'red' | 'orange' | 'grey';
export type OverallDesignStatus = 'Completed' | 'In Progress' | 'Pending';
export type SchedulePerformance = 'Delayed' | 'Early' | 'On Time' | 'Pending';

export interface StageActualData {
  actualDate: string | null;
  qty: number | null;
  lastRef?: string | null;
  sourceTable?: string;
}

export interface ErpDesignInfo {
  designNo: string;
  ibpoNo: string | null;
  orderDate: string | null;
  targetDate: string | null;
  targetTotalDays: number | null;
}

export interface EnrichedClothWfRecord {
  record: CltWfInput;
  ibpoNo: string | null;
  orderDate: string | null;
  targetDate: string | null;
  targetTotalDays: number | null;
  stageActuals: Partial<Record<CltWfStageColumnName, StageActualData>>;
}

export interface LocalPlanOverride {
  planStartDate?: string;
  targetTotalDays?: number | null;
}

export interface ComputedStage {
  stageNumber: number;
  column: CltWfStageColumnName;
  label: string;
  allocatedDays: number;
  planStartDate: string;
  planEndDate: string;
  actualDate: string | null;
  actualQty: number | null;
  lastRef: string | null;
  sourceTable: string | null;
  inProgress: boolean;
  delayDays: number | null;
  status: StageStatus;
  statusDetail: string;
  color: StageColor;
}

export interface AllocationSummary {
  totalAllocatedDays: number;
  targetTotalDays: number | null;
  bufferRemainingDays: number | null;
  state: 'no_target' | 'buffer_available' | 'exact_match' | 'over_target';
}

export interface ComputedDesignWorkflow {
  record: CltWfInput;
  ibpoNo: string | null;
  orderDate: string | null;
  targetDate: string | null;
  planStartDate: string;
  expectedFinishDate: string;
  targetFinishDate: string | null;
  allocation: AllocationSummary;
  stages: ComputedStage[];
  completedStages: number;
  inProgressStages: number;
  delayedStages: number;
  earlyStages: number;
  onTimeStages: number;
  maxDelayDays: number;
  progressPercent: number;
  overallStatus: OverallDesignStatus;
  schedulePerformance: SchedulePerformance;
  isUpcomingFinish: boolean;
}

const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;
const MONTH_LABELS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function parseDateParts(dateStr: string): { year: number; month: number; day: number } | null {
  const match = DATE_ONLY_REGEX.exec(dateStr.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function isValidDateStr(value: string): boolean {
  return parseDateParts(value) !== null;
}

function toUtcMs(dateStr: string): number {
  const parts = parseDateParts(dateStr);
  if (!parts) {
    throw new Error(`Invalid YYYY-MM-DD date string: "${dateStr}"`);
  }
  return Date.UTC(parts.year, parts.month - 1, parts.day);
}

function fromUtcMs(utcMs: number): string {
  const d = new Date(utcMs);
  const year = String(d.getUTCFullYear()).padStart(4, '0');
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function toDateOnlyFromDbValue(value: unknown): string | null {
  if (!value) {
    return null;
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      return null;
    }
    return fromUtcMs(
      Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()),
    );
  }
  if (typeof value === 'string') {
    const prefix = value.trim().slice(0, 10);
    return isValidDateStr(prefix) ? prefix : null;
  }
  return null;
}

export function getTodayLocalDateStr(): string {
  const now = new Date();
  const year = String(now.getFullYear()).padStart(4, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function addDaysToDateStr(dateStr: string, days: number): string {
  const baseMs = toUtcMs(dateStr);
  return fromUtcMs(baseMs + Math.trunc(days) * MS_PER_DAY);
}

export function diffDaysDateStr(laterDateStr: string, earlierDateStr: string): number {
  return Math.round((toUtcMs(laterDateStr) - toUtcMs(earlierDateStr)) / MS_PER_DAY);
}

export function formatDisplayDate(dateStr: string | null | undefined): string {
  if (!dateStr) {
    return '—';
  }
  const parts = parseDateParts(dateStr);
  if (!parts) {
    return '—';
  }
  const day = String(parts.day).padStart(2, '0');
  const month = MONTH_LABELS[parts.month - 1];
  return `${day} ${month} ${parts.year}`;
}

export function calculateAllocationSummary(
  stageDays: Record<CltWfStageColumnName, number>,
  targetTotalDays?: number | null,
): AllocationSummary {
  let totalAllocatedDays = 0;
  for (const stage of CLT_WF_STAGE_COLUMNS) {
    const val = stageDays[stage.column as CltWfStageColumnName];
    totalAllocatedDays += Number.isFinite(val) && val >= 0 ? Math.trunc(val) : 0;
  }

  const hasValidTarget =
    typeof targetTotalDays === 'number' &&
    Number.isFinite(targetTotalDays) &&
    Math.trunc(targetTotalDays) > 0;

  if (!hasValidTarget) {
    return {
      totalAllocatedDays,
      targetTotalDays: null,
      bufferRemainingDays: null,
      state: 'no_target',
    };
  }

  const normalizedTarget = Math.trunc(targetTotalDays);
  const bufferRemainingDays = normalizedTarget - totalAllocatedDays;

  let state: AllocationSummary['state'] = 'buffer_available';
  if (bufferRemainingDays === 0) {
    state = 'exact_match';
  } else if (bufferRemainingDays < 0) {
    state = 'over_target';
  }

  return {
    totalAllocatedDays,
    targetTotalDays: normalizedTarget,
    bufferRemainingDays,
    state,
  };
}

function formatDayPlural(days: number): string {
  return days === 1 ? '1 Day' : `${days} Days`;
}

export function computeDesignWorkflow(
  enriched: EnrichedClothWfRecord,
  localOverride?: LocalPlanOverride,
  referenceTodayStr: string = getTodayLocalDateStr(),
): ComputedDesignWorkflow {
  const { record } = enriched;
  const planStartDate =
    enriched.orderDate && isValidDateStr(enriched.orderDate)
      ? enriched.orderDate
      : localOverride?.planStartDate && isValidDateStr(localOverride.planStartDate)
        ? localOverride.planStartDate
        : referenceTodayStr;

  const effectiveTargetDays =
    localOverride?.targetTotalDays !== undefined
      ? localOverride.targetTotalDays
      : enriched.targetTotalDays;

  const allocation = calculateAllocationSummary(record, effectiveTargetDays);

  let cursorDate = planStartDate;
  const plannedDates = CLT_WF_STAGE_COLUMNS.map((meta) => {
    const col = meta.column as CltWfStageColumnName;
    const allocatedDays = record[col];
    const stagePlanStart = cursorDate;
    const stagePlanEnd = addDaysToDateStr(stagePlanStart, allocatedDays);
    cursorDate = stagePlanEnd;
    return { meta, col, allocatedDays, stagePlanStart, stagePlanEnd };
  });

  const hasAnyActual = CLT_WF_STAGE_COLUMNS.some((meta) => {
    const raw = enriched.stageActuals?.[meta.column as CltWfStageColumnName]?.actualDate;
    return Boolean(raw && isValidDateStr(raw));
  });

  let completedStages = 0;
  let inProgressStages = 0;
  let delayedStages = 0;
  let earlyStages = 0;
  let onTimeStages = 0;
  let maxDelayDays = 0;
  let markedFirstInProgress = false;

  const stages: ComputedStage[] = plannedDates.map(
    ({ meta, col, allocatedDays, stagePlanStart, stagePlanEnd }, index) => {
      const actualInfo = enriched.stageActuals?.[col];
      const rawActual = actualInfo?.actualDate ?? null;
      const actualDate = rawActual && isValidDateStr(rawActual) ? rawActual : null;
      const actualQty =
        typeof actualInfo?.qty === 'number' && Number.isFinite(actualInfo.qty)
          ? actualInfo.qty
          : null;

      let delayDays: number | null = null;
      let status: StageStatus = 'Pending';
      let statusDetail = 'Pending';
      let color: StageColor = 'grey';
      let inProgress = false;

      if (actualDate) {
        completedStages += 1;
        delayDays = diffDaysDateStr(actualDate, stagePlanEnd);
        if (delayDays < 0) {
          earlyStages += 1;
          status = 'Early';
          statusDetail = `${formatDayPlural(Math.abs(delayDays))} Early`;
          color = 'green';
        } else if (delayDays === 0) {
          onTimeStages += 1;
          status = 'On Time';
          statusDetail = 'On Time';
          color = 'green';
        } else {
          delayedStages += 1;
          if (delayDays > maxDelayDays) {
            maxDelayDays = delayDays;
          }
          status = 'Delayed';
          statusDetail = `${formatDayPlural(delayDays)} Delayed`;
          color = 'red';
        }
      } else {
        const stageStartedByCalendar =
          enriched.orderDate !== null && diffDaysDateStr(referenceTodayStr, stagePlanStart) >= 0;
        if (!markedFirstInProgress && (hasAnyActual || stageStartedByCalendar)) {
          markedFirstInProgress = true;
          inProgress = true;
          inProgressStages += 1;
          status = 'In Progress';
          statusDetail = 'In Progress';
          color = 'orange';
        }
      }

      return {
        stageNumber: index + 1,
        column: col,
        label: meta.label,
        allocatedDays,
        planStartDate: stagePlanStart,
        planEndDate: stagePlanEnd,
        actualDate,
        actualQty,
        lastRef: actualInfo?.lastRef ?? null,
        sourceTable: actualInfo?.sourceTable ?? null,
        inProgress,
        delayDays,
        status,
        statusDetail,
        color,
      };
    },
  );

  const expectedFinishDate = cursorDate;
  const targetFinishDate =
    allocation.targetTotalDays !== null
      ? addDaysToDateStr(planStartDate, allocation.targetTotalDays)
      : enriched.targetDate;

  const progressPercent = Math.round((completedStages / CLT_WF_STAGE_COLUMNS.length) * 100);

  let overallStatus: OverallDesignStatus = 'Pending';
  if (completedStages === CLT_WF_STAGE_COLUMNS.length) {
    overallStatus = 'Completed';
  } else if (completedStages > 0 || inProgressStages > 0) {
    overallStatus = 'In Progress';
  }

  let schedulePerformance: SchedulePerformance = 'Pending';
  if (delayedStages > 0) {
    schedulePerformance = 'Delayed';
  } else if (earlyStages > 0) {
    schedulePerformance = 'Early';
  } else if (onTimeStages > 0) {
    schedulePerformance = 'On Time';
  }

  const daysUntilFinish = diffDaysDateStr(expectedFinishDate, referenceTodayStr);
  const isUpcomingFinish =
    overallStatus !== 'Completed' && daysUntilFinish >= 0 && daysUntilFinish <= 7;

  return {
    record,
    ibpoNo: enriched.ibpoNo,
    orderDate: enriched.orderDate,
    targetDate: enriched.targetDate,
    planStartDate,
    expectedFinishDate,
    targetFinishDate,
    allocation,
    stages,
    completedStages,
    inProgressStages,
    delayedStages,
    earlyStages,
    onTimeStages,
    maxDelayDays,
    progressPercent,
    overallStatus,
    schedulePerformance,
    isUpcomingFinish,
  };
}

/**
 * Sorts workflows so active (incomplete) orders with the fewest total days
 * appear first at the front of lists/tables.
 */
export function sortWorkflowsByUrgency(
  workflows: readonly ComputedDesignWorkflow[],
): ComputedDesignWorkflow[] {
  return [...workflows].sort((a, b) => {
    const aCompleted = a.overallStatus === 'Completed' ? 1 : 0;
    const bCompleted = b.overallStatus === 'Completed' ? 1 : 0;
    if (aCompleted !== bCompleted) {
      return aCompleted - bCompleted;
    }

    const dayDiff = a.allocation.totalAllocatedDays - b.allocation.totalAllocatedDays;
    if (dayDiff !== 0) {
      return dayDiff;
    }

    const dateDiff = a.expectedFinishDate.localeCompare(b.expectedFinishDate);
    if (dateDiff !== 0) {
      return dateDiff;
    }

    return a.record.DESIGNNO.localeCompare(b.record.DESIGNNO);
  });
}

/**
 * Identifies the current active stage column to highlight in the 9-stage box strip:
 * first incomplete stage after the latest completed ERP stage, or first In-Progress / pending stage.
 */
export function findCurrentStageColumn(
  workflow: ComputedDesignWorkflow,
): CltWfStageColumnName | null {
  if (workflow.overallStatus === 'Completed') {
    return null;
  }

  let lastCompletedIndex = -1;
  workflow.stages.forEach((stage, idx) => {
    if (stage.actualDate !== null) {
      lastCompletedIndex = idx;
    }
  });

  if (lastCompletedIndex >= 0) {
    for (let i = lastCompletedIndex + 1; i < workflow.stages.length; i += 1) {
      if (workflow.stages[i].actualDate === null) {
        return workflow.stages[i].column;
      }
    }
  }

  const firstInProgress = workflow.stages.find((stage) => stage.inProgress);
  if (firstInProgress) {
    return firstInProgress.column;
  }

  const firstPending = workflow.stages.find((stage) => stage.actualDate === null);
  return firstPending?.column ?? null;
}
