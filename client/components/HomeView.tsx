import { useMemo, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  Filter,
  Layers,
  Loader2,
  Printer,
  Search,
  TrendingUp,
} from './Icons';
import { exportDesignsSummaryCsv, printDashboardSection } from '../utils/exportWorkflow';
import { CLT_WF_STAGE_COLUMNS } from '../../shared/cltWfSchema';
import {
  formatDisplayDate,
  type ComputedDesignWorkflow,
  type OverallDesignStatus,
  type SchedulePerformance,
} from '../../shared/workflowLogic';

interface HomeViewProps {
  workflows: ComputedDesignWorkflow[];
  isLoading: boolean;
  selectedDesignNo: string | null;
  onSelectDesign: (designNo: string) => void;
  afterOverviewSlot?: ReactNode;
}

const OVERALL_BADGE: Record<OverallDesignStatus, string> = {
  Completed: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
  'In Progress': 'bg-amber-50 text-amber-800 ring-1 ring-amber-200',
  Pending: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200',
};

const PERF_BADGE: Record<SchedulePerformance, string> = {
  Early: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
  'On Time': 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
  Delayed: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200',
  Pending: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200',
};

export function HomeView({
  workflows,
  isLoading,
  selectedDesignNo,
  onSelectDesign,
  afterOverviewSlot,
}: HomeViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | OverallDesignStatus>('ALL');
  const [perfFilter, setPerfFilter] = useState<'ALL' | SchedulePerformance>('ALL');
  const [startFrom, setStartFrom] = useState('');
  const [finishTo, setFinishTo] = useState('');

  const summary = useMemo(() => {
    let inProgress = 0;
    let completed = 0;
    let delayed = 0;
    let onTimeOrEarly = 0;
    let upcoming = 0;

    for (const wf of workflows) {
      if (wf.overallStatus === 'Completed') {
        completed += 1;
      } else if (wf.overallStatus === 'In Progress') {
        inProgress += 1;
      }

      if (wf.delayedStages > 0) {
        delayed += 1;
      } else if (wf.earlyStages > 0 || wf.onTimeStages > 0) {
        onTimeOrEarly += 1;
      }

      if (wf.isUpcomingFinish) {
        upcoming += 1;
      }
    }

    return {
      totalDesigns: workflows.length,
      inProgress,
      completed,
      delayed,
      onTimeOrEarly,
      upcoming,
    };
  }, [workflows]);

  const filteredWorkflows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return workflows.filter((wf) => {
      if (q) {
        const matchDesign = wf.record.DESIGNNO.toLowerCase().includes(q);
        const matchIbpo = (wf.ibpoNo ?? '').toLowerCase().includes(q);
        if (!matchDesign && !matchIbpo) {
          return false;
        }
      }
      if (statusFilter !== 'ALL' && wf.overallStatus !== statusFilter) {
        return false;
      }
      if (perfFilter !== 'ALL' && wf.schedulePerformance !== perfFilter) {
        return false;
      }
      if (startFrom && wf.planStartDate < startFrom) {
        return false;
      }
      if (finishTo && wf.expectedFinishDate > finishTo) {
        return false;
      }
      return true;
    });
  }, [workflows, searchQuery, statusFilter, perfFilter, startFrom, finishTo]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    statusFilter !== 'ALL' ||
    perfFilter !== 'ALL' ||
    startFrom !== '' ||
    finishTo !== '';

  const clearFilters = () => {
    setSearchQuery('');
    setStatusFilter('ALL');
    setPerfFilter('ALL');
    setStartFrom('');
    setFinishTo('');
  };

  return (
    <div className="space-y-3.5">
      {/* Section 1: Summary KPI Cards */}
      <section id="overview" className="scroll-mt-4">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-xl border border-slate-200 border-t-2 border-t-[#1E3A5F] bg-white p-3 shadow-xs">
            <div className="flex items-center justify-between text-slate-600">
              <span className="text-[10px] font-semibold tracking-wide uppercase">
                Total Designs
              </span>
              <span className="rounded-lg bg-[#1E3A5F]/10 p-1 text-[#1E3A5F]">
                <Layers className="h-3.5 w-3.5" />
              </span>
            </div>
            <p className="mt-1 text-xl font-bold text-[#1E3A5F]">{summary.totalDesigns}</p>
            <p className="text-[10px] text-slate-500">Saved in cloth_wf</p>
          </div>

          <div className="rounded-xl border border-slate-200 border-t-2 border-t-amber-500 bg-white p-3 shadow-xs">
            <div className="flex items-center justify-between text-slate-600">
              <span className="text-[10px] font-semibold tracking-wide uppercase">
                In Progress
              </span>
              <span className="rounded-lg bg-amber-100 p-1 text-amber-700">
                <Clock className="h-3.5 w-3.5" />
              </span>
            </div>
            <p className="mt-1 text-xl font-bold text-amber-700">{summary.inProgress}</p>
            <p className="text-[10px] text-slate-500">Active execution</p>
          </div>

          <div className="rounded-xl border border-slate-200 border-t-2 border-t-emerald-500 bg-white p-3 shadow-xs">
            <div className="flex items-center justify-between text-slate-600">
              <span className="text-[10px] font-semibold tracking-wide uppercase">
                Completed
              </span>
              <span className="rounded-lg bg-emerald-100 p-1 text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5" />
              </span>
            </div>
            <p className="mt-1 text-xl font-bold text-emerald-700">{summary.completed}</p>
            <p className="text-[10px] text-slate-500">
              All {CLT_WF_STAGE_COLUMNS.length} stages done
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 border-t-2 border-t-rose-500 bg-white p-3 shadow-xs">
            <div className="flex items-center justify-between text-slate-600">
              <span className="text-[10px] font-semibold tracking-wide uppercase">
                Delayed
              </span>
              <span className="rounded-lg bg-rose-100 p-1 text-rose-700">
                <AlertTriangle className="h-3.5 w-3.5" />
              </span>
            </div>
            <p className="mt-1 text-xl font-bold text-rose-700">{summary.delayed}</p>
            <p className="text-[10px] text-slate-500">1+ delayed stages</p>
          </div>

          <div className="rounded-xl border border-slate-200 border-t-2 border-t-teal-500 bg-white p-3 shadow-xs">
            <div className="flex items-center justify-between text-slate-600">
              <span className="text-[10px] font-semibold tracking-wide uppercase">
                On-Time / Early
              </span>
              <span className="rounded-lg bg-teal-100 p-1 text-teal-700">
                <TrendingUp className="h-3.5 w-3.5" />
              </span>
            </div>
            <p className="mt-1 text-xl font-bold text-teal-800">{summary.onTimeOrEarly}</p>
            <p className="text-[10px] text-slate-500">Zero stage delays</p>
          </div>

          <div className="rounded-xl border border-slate-200 border-t-2 border-t-sky-500 bg-white p-3 shadow-xs">
            <div className="flex items-center justify-between text-slate-600">
              <span className="text-[10px] font-semibold tracking-wide uppercase">
                Upcoming (≤7d)
              </span>
              <span className="rounded-lg bg-sky-100 p-1 text-sky-700">
                <Calendar className="h-3.5 w-3.5" />
              </span>
            </div>
            <p className="mt-1 text-xl font-bold text-sky-700">{summary.upcoming}</p>
            <p className="text-[10px] text-slate-500">Expected finish soon</p>
          </div>
        </div>
      </section>

      {/* Section 2: Days Entry & Planner Slot */}
      {afterOverviewSlot}

      {/* Section 3: Filters, Search & Designs Table */}
      <section
        id="table"
        className="scroll-mt-4 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs sm:p-4"
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Design & IBPO Workflow Records ([dbo].[cloth_wf])
            </h2>
            <p className="text-xs text-slate-500">
              Click any row to inspect its {CLT_WF_STAGE_COLUMNS.length}-stage timeline with live
              SQL Server actual dates below.
            </p>
          </div>
          <div className="no-print flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">
              Showing {filteredWorkflows.length} of {workflows.length} designs
            </span>
            <button
              type="button"
              onClick={() => exportDesignsSummaryCsv(filteredWorkflows)}
              disabled={filteredWorkflows.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#1E3A5F] shadow-2xs transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={() => printDashboardSection('table')}
              disabled={filteredWorkflows.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E3A5F] px-3 py-1.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#2A4F7C] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Print Summary</span>
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="no-print mt-3 grid grid-cols-1 gap-2.5 rounded-xl border border-slate-200 bg-[#F4F7FB] p-2.5 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
          <div className="xl:col-span-2">
            <label htmlFor="filter-design" className="block text-[11px] font-semibold text-slate-500">
              Search Design No or IBPO
            </label>
            <div className="relative mt-1">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
              <input
                id="filter-design"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search Design No or IBPO..."
                className="block w-full rounded-lg border border-slate-300 bg-white py-2 pr-3 pl-9 text-xs font-medium text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="filter-status" className="block text-[11px] font-semibold text-slate-500">
              Workflow Status
            </label>
            <select
              id="filter-status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | OverallDesignStatus)}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
            >
              <option value="ALL">All Statuses</option>
              <option value="Pending">Pending</option>
              <option value="In Progress">In Progress</option>
              <option value="Completed">Completed</option>
            </select>
          </div>

          <div>
            <label htmlFor="filter-perf" className="block text-[11px] font-semibold text-slate-500">
              Schedule Performance
            </label>
            <select
              id="filter-perf"
              value={perfFilter}
              onChange={(e) => setPerfFilter(e.target.value as 'ALL' | SchedulePerformance)}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
            >
              <option value="ALL">All Schedules</option>
              <option value="Early">Early</option>
              <option value="On Time">On Time</option>
              <option value="Delayed">Delayed</option>
              <option value="Pending">Pending</option>
            </select>
          </div>

          <div>
            <label htmlFor="filter-start" className="block text-[11px] font-semibold text-slate-500">
              Plan Start From
            </label>
            <input
              id="filter-start"
              type="date"
              value={startFrom}
              onChange={(e) => setStartFrom(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="filter-finish"
              className="block text-[11px] font-semibold text-slate-500"
            >
              Expected Finish To
            </label>
            <input
              id="filter-finish"
              type="date"
              value={finishTo}
              onChange={(e) => setFinishTo(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          {hasActiveFilters && (
            <div className="sm:col-span-2 md:col-span-3 xl:col-span-6">
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <Filter className="h-3.5 w-3.5" />
                <span>Clear Filters</span>
              </button>
            </div>
          )}
        </div>

        {isLoading && workflows.length === 0 ? (
          <div className="mt-6 flex items-center justify-center gap-2.5 rounded-xl border border-dashed border-slate-300 py-12 text-sm text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin text-indigo-600" />
            <span>Loading designs & ERP actual dates...</span>
          </div>
        ) : filteredWorkflows.length === 0 ? (
          <div className="mt-6 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-4 py-10 text-center text-sm text-slate-500">
            {workflows.length === 0
              ? 'No designs found in [dbo].[cloth_wf] yet. Add your first design above.'
              : 'No designs match your current search or filter criteria.'}
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="print-table-show mt-3 hidden overflow-x-auto rounded-xl border border-slate-200 md:block">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                <thead className="bg-[#EEF3F8] text-[#1E3A5F]">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Design No</th>
                    <th className="px-3 py-2 font-semibold">IBPO No</th>
                    <th className="px-3 py-2 font-semibold">Order / Plan Start</th>
                    <th className="px-3 py-2 font-semibold">Expected Finish</th>
                    <th className="px-3 py-2 font-semibold">Total Days</th>
                    <th className="px-3 py-2 font-semibold">Completed</th>
                    <th className="px-3 py-2 font-semibold">Workflow Status</th>
                    <th className="px-3 py-2 font-semibold">Schedule</th>
                    <th className="px-3 py-2 font-semibold">Progress</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {filteredWorkflows.map((wf) => {
                    const isSelected = wf.record.DESIGNNO === selectedDesignNo;
                    return (
                      <tr
                        key={wf.record.DESIGNNO}
                        onClick={() => onSelectDesign(wf.record.DESIGNNO)}
                        className={`cursor-pointer transition ${isSelected ? 'bg-[#EBF2F8]' : 'hover:bg-slate-50'
                          }`}
                      >
                        <td className="px-3 py-2 font-mono font-bold text-[#1E3A5F]">
                          {wf.record.DESIGNNO}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-700">
                          {wf.ibpoNo ? `#${wf.ibpoNo}` : '—'}
                        </td>
                        <td className="px-3 py-2 text-slate-700">
                          {formatDisplayDate(wf.planStartDate)}
                        </td>
                        <td className="px-3 py-2 text-slate-700">
                          {formatDisplayDate(wf.expectedFinishDate)}
                        </td>
                        <td className="px-3 py-2 font-mono font-semibold text-slate-800">
                          {wf.allocation.totalAllocatedDays}d
                        </td>
                        <td className="px-3 py-2 font-mono font-semibold text-slate-700">
                          {wf.completedStages}/{CLT_WF_STAGE_COLUMNS.length}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${OVERALL_BADGE[wf.overallStatus]
                              }`}
                          >
                            {wf.overallStatus}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${PERF_BADGE[wf.schedulePerformance]
                              }`}
                          >
                            {wf.schedulePerformance}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-2">
                            <div className="h-2 w-20 overflow-hidden rounded-full bg-slate-200">
                              <div
                                style={{ width: `${wf.progressPercent}%` }}
                                className={`h-full ${wf.delayedStages > 0 ? 'bg-rose-500' : 'bg-emerald-500'
                                  }`}
                              />
                            </div>
                            <span className="font-mono text-[11px] text-slate-600">
                              {wf.progressPercent}%
                            </span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="print-cards-hide mt-3 space-y-2 md:hidden">
              {filteredWorkflows.map((wf) => {
                const isSelected = wf.record.DESIGNNO === selectedDesignNo;
                return (
                  <button
                    key={wf.record.DESIGNNO}
                    type="button"
                    onClick={() => onSelectDesign(wf.record.DESIGNNO)}
                    className={`w-full rounded-xl border p-3 text-left transition ${isSelected
                      ? 'border-[#1E3A5F] bg-[#EBF2F8]'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="font-mono text-sm font-bold text-[#1E3A5F]">
                          {wf.record.DESIGNNO}
                        </span>
                        {wf.ibpoNo && (
                          <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
                            IBPO #{wf.ibpoNo}
                          </span>
                        )}
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${OVERALL_BADGE[wf.overallStatus]
                          }`}
                      >
                        {wf.overallStatus} ({wf.progressPercent}%)
                      </span>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-slate-600">
                      <div>Start: {formatDisplayDate(wf.planStartDate)}</div>
                      <div>Finish: {formatDisplayDate(wf.expectedFinishDate)}</div>
                      <div>Total: {wf.allocation.totalAllocatedDays}d</div>
                      <div>
                        Stages: {wf.completedStages}/{CLT_WF_STAGE_COLUMNS.length} done
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
