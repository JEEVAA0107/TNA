import { CLT_WF_STAGE_COLUMNS } from '../../shared/cltWfSchema';
import {
  findCurrentStageColumn,
  formatDisplayDate,
  type ComputedDesignWorkflow,
  type StageColor,
} from '../../shared/workflowLogic';
import { Calendar, Database, Download, Printer } from './Icons';
import { exportSingleTimelineCsv, printDashboardSection } from '../utils/exportWorkflow';

interface WorkflowTimelineProps {
  workflows: ComputedDesignWorkflow[];
  draftWorkflow?: ComputedDesignWorkflow | null;
  selectedWorkflow: ComputedDesignWorkflow | null;
  isDraftPreview?: boolean;
  isLoadingPreviewActuals?: boolean;
  onSelectDesign: (designNo: string) => void;
  onUpdatePlan: (designNo: string, planStartDate: string, targetTotalDays: number | null) => void;
}

const COLOR_STYLES: Record<
  StageColor,
  { badge: string; bar: string; cardBorder: string; dot: string }
> = {
  green: {
    badge: 'bg-emerald-100 text-emerald-800 ring-1 ring-emerald-300',
    bar: 'bg-emerald-500',
    cardBorder: 'border-emerald-200 bg-emerald-50/30',
    dot: 'bg-emerald-500 text-white',
  },
  red: {
    badge: 'bg-rose-100 text-rose-800 ring-1 ring-rose-300',
    bar: 'bg-rose-500',
    cardBorder: 'border-rose-200 bg-rose-50/30',
    dot: 'bg-rose-500 text-white',
  },
  orange: {
    badge: 'bg-amber-100 text-amber-800 ring-1 ring-amber-300',
    bar: 'bg-amber-500',
    cardBorder: 'border-amber-200 bg-amber-50/40',
    dot: 'bg-amber-500 text-white',
  },
  grey: {
    badge: 'bg-slate-100 text-slate-700 ring-1 ring-slate-300',
    bar: 'bg-slate-300',
    cardBorder: 'border-slate-200 bg-white',
    dot: 'bg-slate-300 text-slate-800',
  },
};

export function WorkflowTimeline({
  workflows,
  draftWorkflow = null,
  selectedWorkflow,
  isDraftPreview = false,
  isLoadingPreviewActuals = false,
  onSelectDesign,
  onUpdatePlan,
}: WorkflowTimelineProps) {
  if (!selectedWorkflow) {
    return (
      <section
        id="timeline"
        className="scroll-mt-4 rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-xs"
      >
        <h2 className="text-lg font-bold text-slate-900">
          {CLT_WF_STAGE_COLUMNS.length}-Stage Visual Timeline & ERP Actual Dates
        </h2>
        <p className="mt-1 text-sm text-slate-500">
          Select or save a design record above to view sequential Plan Dates and live SQL Server
          Actual Completion Dates.
        </p>
      </section>
    );
  }

  const designNo = selectedWorkflow.record.DESIGNNO;
  const hasErpOrderDate = Boolean(selectedWorkflow.orderDate);
  const currentStageColumn = findCurrentStageColumn(selectedWorkflow);

  return (
    <section
      id="timeline"
      className="scroll-mt-4 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs sm:p-4"
    >
      {/* Header & Design Switcher */}
      <div className="flex flex-col gap-3 border-b border-slate-200 pb-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold tracking-tight text-slate-900 sm:text-xl">
              {CLT_WF_STAGE_COLUMNS.length}-Stage Timeline:{' '}
              <span className="font-mono text-[#1E3A5F]">{designNo}</span>
            </h2>
            {selectedWorkflow.ibpoNo && (
              <span className="rounded-full bg-[#1E3A5F] px-2.5 py-0.5 font-mono text-xs font-semibold text-white">
                IBPO #{selectedWorkflow.ibpoNo}
              </span>
            )}
            {isDraftPreview && (
              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-300">
                Draft Preview — Not saved to cloth_wf yet
              </span>
            )}
            {isLoadingPreviewActuals && (
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                Fetching ERP actuals...
              </span>
            )}
            <span className="rounded-full bg-[#EBF2F8] px-3 py-0.5 text-xs font-semibold text-[#1E3A5F]">
              {selectedWorkflow.completedStages}/{CLT_WF_STAGE_COLUMNS.length} Completed (
              {selectedWorkflow.progressPercent}%)
            </span>
          </div>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
            <Database className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            <span>
              Actual Completion Dates, quantities, and last DC refs are retrieved live from{' '}
              <code className="font-mono text-slate-700">Dinesh_Weaving_ERP</code> tables.
            </span>
          </p>
        </div>

        <div className="no-print flex flex-wrap items-center gap-2">
          <label htmlFor="timeline-select-design" className="sr-only">
            Select Design
          </label>
          <select
            id="timeline-select-design"
            value={designNo}
            onChange={(e) => onSelectDesign(e.target.value)}
            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs font-semibold text-slate-900 focus:border-[#1E3A5F] focus:outline-none sm:w-auto"
          >
            {draftWorkflow &&
              !workflows.some(
                (wf) =>
                  wf.record.DESIGNNO.toUpperCase() === draftWorkflow.record.DESIGNNO.toUpperCase(),
              ) && (
                <option value={draftWorkflow.record.DESIGNNO}>
                  [Draft Preview] {draftWorkflow.ibpoNo ? `IBPO #${draftWorkflow.ibpoNo} — ` : ''}
                  {draftWorkflow.record.DESIGNNO} ({draftWorkflow.completedStages}/
                  {CLT_WF_STAGE_COLUMNS.length})
                </option>
              )}
            {workflows.map((wf) => (
              <option key={wf.record.DESIGNNO} value={wf.record.DESIGNNO}>
                {wf.ibpoNo ? `IBPO #${wf.ibpoNo} — ` : ''}
                {wf.record.DESIGNNO} ({wf.completedStages}/{CLT_WF_STAGE_COLUMNS.length})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => exportSingleTimelineCsv(selectedWorkflow)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-[#1E3A5F] shadow-2xs transition hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={() => printDashboardSection('timeline')}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E3A5F] px-3 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#2A4F7C]"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Print Timeline</span>
          </button>
        </div>
      </div>

      {/* Order / Plan Start Date & Summary Controls */}
      <div className="mt-3 grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-[#F4F7FB] p-2.5 sm:grid-cols-3 sm:p-3">
        <div>
          <label
            htmlFor="timeline-plan-start"
            className="block text-[11px] font-semibold text-slate-600"
          >
            {hasErpOrderDate ? 'Order Date (BuyOrd_Posting)' : 'Plan Start Date (Local)'}
          </label>
          <input
            id="timeline-plan-start"
            type="date"
            value={selectedWorkflow.planStartDate}
            disabled={hasErpOrderDate}
            onChange={(e) =>
              onUpdatePlan(
                designNo,
                e.target.value,
                null,
              )
            }
            className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-[#1E3A5F] focus:outline-none disabled:bg-slate-100 disabled:text-slate-700"
          />
        </div>

        <div className="flex flex-col justify-center">
          <p className="text-[11px] font-semibold text-slate-500">Total Planned Days</p>
          <p className="mt-1 font-mono text-sm font-bold text-[#1E3A5F]">
            {selectedWorkflow.allocation.totalAllocatedDays} days
          </p>
        </div>

        <div className="flex flex-col justify-center">
          <p className="text-[11px] font-semibold text-slate-500">Expected Finish</p>
          <p className="mt-1 flex items-center gap-1.5 text-sm font-bold text-[#1E3A5F]">
            <Calendar className="h-4 w-4 text-[#1E3A5F]" />
            <span>{formatDisplayDate(selectedWorkflow.expectedFinishDate)}</span>
          </p>
        </div>
      </div>

      {/* Color Legend & Visual 9-Stage Step Strip */}
      <div className="mt-3 space-y-2.5">
        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#1E3A5F]">
            <span className="h-2.5 w-2.5 rounded-full bg-[#1E3A5F] ring-2 ring-[#1E3A5F]/20" />
            Current Stage
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
            Early / On Time
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-500" />
            Delayed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
            In Progress
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
            Pending
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-9">
          {selectedWorkflow.stages.map((stage) => {
            const st = COLOR_STYLES[stage.color];
            const isCurrent = stage.column === currentStageColumn;
            return (
              <div
                key={stage.column}
                aria-current={isCurrent ? 'step' : undefined}
                className={`flex flex-col justify-between rounded-xl p-2 text-center transition ${
                  isCurrent
                    ? 'border-2 border-[#1E3A5F] bg-[#EEF4FA] shadow-md ring-2 ring-[#1E3A5F]/20'
                    : `border ${st.cardBorder}`
                }`}
              >
                {isCurrent && (
                  <div className="mb-1 flex justify-center">
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#1E3A5F] px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-white uppercase">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
                      Current
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-center gap-1.5">
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                      isCurrent ? 'bg-[#1E3A5F] text-white' : st.dot
                    }`}
                  >
                    {stage.stageNumber}
                  </span>
                  <span
                    title={stage.label}
                    className={`line-clamp-2 text-[11px] font-semibold leading-tight ${
                      isCurrent ? 'text-[#1E3A5F]' : 'text-slate-800'
                    }`}
                  >
                    {stage.label}
                  </span>
                </div>
                <div
                  className={`mt-2 h-1.5 w-full rounded-full ${
                    isCurrent ? 'bg-[#1E3A5F]' : st.bar
                  }`}
                />
                <p
                  className={`mt-1.5 truncate text-[10px] font-medium ${
                    isCurrent ? 'font-semibold text-[#1E3A5F]' : 'text-slate-600'
                  }`}
                >
                  {stage.allocatedDays}d • {stage.statusDetail}
                </p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Desktop Detailed Stage Table */}
      <div className="print-table-show mt-3.5 hidden overflow-x-auto rounded-xl border border-slate-200 lg:block">
        <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
          <thead className="bg-[#EEF3F8] text-[#1E3A5F]">
            <tr>
              <th className="px-3 py-2 font-semibold">#</th>
              <th className="px-3 py-2 font-semibold">Stage Name</th>
              <th className="px-3 py-2 font-semibold">Days</th>
              <th className="px-3 py-2 font-semibold">Plan Start</th>
              <th className="px-3 py-2 font-semibold">Plan End</th>
              <th className="px-3 py-2 font-semibold">Actual Date (ERP)</th>
              <th className="px-3 py-2 font-semibold">Qty / Last DC Ref</th>
              <th className="px-3 py-2 font-semibold">Status & Variance</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {selectedWorkflow.stages.map((stage) => {
              const st = COLOR_STYLES[stage.color];
              const isCurrent = stage.column === currentStageColumn;
              return (
                <tr
                  key={stage.column}
                  className={isCurrent ? 'bg-[#EBF2F8]' : 'hover:bg-slate-50/70'}
                >
                  <td className="px-3 py-2">
                    <span
                      className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${
                        isCurrent ? 'bg-[#1E3A5F] text-white' : st.dot
                      }`}
                    >
                      {stage.stageNumber}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="font-semibold text-slate-900">{stage.label}</p>
                      {isCurrent && (
                        <span className="rounded-full bg-[#1E3A5F] px-1.5 py-0.5 text-[9px] font-bold tracking-wide text-white uppercase">
                          Current
                        </span>
                      )}
                    </div>
                    <p className="font-mono text-[10px] text-slate-500">
                      {stage.sourceTable ?? `[${stage.column}]`}
                    </p>
                  </td>
                  <td className="px-3 py-2 font-mono font-semibold text-slate-800">
                    {stage.allocatedDays}d
                  </td>
                  <td className="px-3 py-2 text-slate-700">
                    {formatDisplayDate(stage.planStartDate)}
                  </td>
                  <td className="px-3 py-2 font-medium text-slate-900">
                    {formatDisplayDate(stage.planEndDate)}
                  </td>
                  <td className="px-3 py-2 font-mono font-semibold text-slate-900">
                    {formatDisplayDate(stage.actualDate)}
                  </td>
                  <td className="px-3 py-2 text-slate-600">
                    {stage.actualQty !== null ? (
                      <span className="font-mono font-medium text-slate-800">
                        {stage.actualQty.toLocaleString()}
                      </span>
                    ) : (
                      '—'
                    )}
                    {stage.lastRef && (
                      <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                        {stage.lastRef}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${st.badge}`}
                    >
                      {stage.statusDetail}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile & Tablet Full-Fit Stage Cards */}
      <div className="print-cards-hide mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:hidden">
        {selectedWorkflow.stages.map((stage) => {
          const st = COLOR_STYLES[stage.color];
          const isCurrent = stage.column === currentStageColumn;
          return (
            <div
              key={stage.column}
              className={`rounded-xl p-3 ${
                isCurrent
                  ? 'border-2 border-[#1E3A5F] bg-[#EEF4FA] ring-1 ring-[#1E3A5F]/20'
                  : `border ${st.cardBorder}`
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                      isCurrent ? 'bg-[#1E3A5F] text-white' : st.dot
                    }`}
                  >
                    {stage.stageNumber}
                  </span>
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="text-sm font-semibold text-slate-900">{stage.label}</p>
                      {isCurrent && (
                        <span className="rounded-full bg-[#1E3A5F] px-1.5 py-0.5 text-[9px] font-bold text-white uppercase">
                          Current
                        </span>
                      )}
                    </div>
                    <p className="font-mono text-[10px] text-slate-500">
                      {stage.sourceTable ?? stage.column} • {stage.allocatedDays}d
                    </p>
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${st.badge}`}
                >
                  {stage.statusDetail}
                </span>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-200/70 pt-3 text-xs">
                <div>
                  <p className="text-[10px] text-slate-500 uppercase">Plan Window</p>
                  <p className="font-medium text-slate-800">
                    {formatDisplayDate(stage.planStartDate)} → {formatDisplayDate(stage.planEndDate)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-slate-500 uppercase">Actual Date (ERP)</p>
                  <p className="font-mono font-semibold text-slate-900">
                    {formatDisplayDate(stage.actualDate)}
                  </p>
                </div>
                {(stage.actualQty !== null || stage.lastRef) && (
                  <div className="col-span-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                    {stage.actualQty !== null && (
                      <span className="font-mono">Qty: {stage.actualQty.toLocaleString()}</span>
                    )}
                    {stage.lastRef && (
                      <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] ring-1 ring-slate-200">
                        {stage.lastRef}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
