import { CLT_WF_STAGE_COLUMNS } from '../../shared/cltWfSchema';
import {
  formatDisplayDate,
  getTodayLocalDateStr,
  type ComputedDesignWorkflow,
} from '../../shared/workflowLogic';

const FORMULA_TRIGGER_PREFIX = /^[=+\-@\t\r]/;
const PLAIN_NUMBER_PATTERN = /^-?\d+(?:\.\d+)?$/;

/**
 * Escapes a single CSV cell per RFC-4180 while neutralizing spreadsheet formula injection.
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) {
    return '';
  }

  let str = String(value);
  if (FORMULA_TRIGGER_PREFIX.test(str) && !PLAIN_NUMBER_PATTERN.test(str)) {
    str = `'${str}`;
  }

  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsvRow(cells: Array<string | number | null | undefined>): string {
  return cells.map((cell) => escapeCsvCell(cell)).join(',');
}

/**
 * Builds Excel-compatible CSV content for the summary workflow table.
 */
export function buildDesignsSummaryCsv(workflows: readonly ComputedDesignWorkflow[]): string {
  const stageHeaders = CLT_WF_STAGE_COLUMNS.map((stage) => `${stage.label} (Days)`);
  const headers = [
    'Design No',
    'IBPO No',
    'Order / Plan Start',
    'Expected Finish',
    'Total Days',
    'Completed Stages',
    'Workflow Status',
    'Schedule Performance',
    'Progress %',
    ...stageHeaders,
  ];

  const rows = workflows.map((wf) => [
    wf.record.DESIGNNO,
    wf.ibpoNo ? `#${wf.ibpoNo}` : '',
    formatDisplayDate(wf.planStartDate),
    formatDisplayDate(wf.expectedFinishDate),
    wf.allocation.totalAllocatedDays,
    `${wf.completedStages}/${CLT_WF_STAGE_COLUMNS.length}`,
    wf.overallStatus,
    wf.schedulePerformance,
    `${wf.progressPercent}%`,
    ...CLT_WF_STAGE_COLUMNS.map((stage) => wf.record[stage.column]),
  ]);

  return [toCsvRow(headers), ...rows.map(toCsvRow)].join('\r\n');
}

/**
 * Builds Excel-compatible CSV content for a single design's 9-stage timeline.
 */
export function buildSingleTimelineCsv(workflow: ComputedDesignWorkflow): string {
  const headers = [
    'Design No',
    'IBPO No',
    'Order / Plan Start',
    'Total Planned Days',
    'Expected Finish',
    'Stage #',
    'Stage Name',
    'ERP Source / Column',
    'Planned Days',
    'Plan Start',
    'Plan End',
    'Actual Date (ERP)',
    'Actual Qty',
    'Last DC Ref',
    'Status & Variance',
  ];

  const rows = workflow.stages.map((stage) => [
    workflow.record.DESIGNNO,
    workflow.ibpoNo ? `#${workflow.ibpoNo}` : '',
    formatDisplayDate(workflow.planStartDate),
    workflow.allocation.totalAllocatedDays,
    formatDisplayDate(workflow.expectedFinishDate),
    stage.stageNumber,
    stage.label,
    stage.sourceTable ?? stage.column,
    stage.allocatedDays,
    formatDisplayDate(stage.planStartDate),
    formatDisplayDate(stage.planEndDate),
    stage.actualDate ? formatDisplayDate(stage.actualDate) : 'Pending',
    stage.actualQty ?? '',
    stage.lastRef ?? '',
    stage.statusDetail,
  ]);

  return [toCsvRow(headers), ...rows.map(toCsvRow)].join('\r\n');
}

function downloadCsvFile(filename: string, csvBody: string): void {
  const blob = new Blob([`\uFEFF${csvBody}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportDesignsSummaryCsv(workflows: readonly ComputedDesignWorkflow[]): void {
  const today = getTodayLocalDateStr();
  downloadCsvFile(`TNA-Workflow-Summary-${today}.csv`, buildDesignsSummaryCsv(workflows));
}

export function exportSingleTimelineCsv(workflow: ComputedDesignWorkflow): void {
  const today = getTodayLocalDateStr();
  const safeDesign = workflow.record.DESIGNNO.trim().replace(/[^A-Za-z0-9_-]+/g, '_') || 'Design';
  downloadCsvFile(`TNA-Timeline-${safeDesign}-${today}.csv`, buildSingleTimelineCsv(workflow));
}

export function printDashboardSection(target: 'table' | 'timeline'): void {
  const body = document.body;
  body.dataset.printTarget = target;

  const cleanup = () => {
    delete body.dataset.printTarget;
    window.removeEventListener('afterprint', cleanup);
  };

  window.addEventListener('afterprint', cleanup);
  window.print();
  setTimeout(cleanup, 1500);
}
