import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, ShieldCheck } from './components/Icons';
import {
  EntryFormView,
  type DraftDesignInput,
  type EntrySaveSuccessPayload,
} from './components/EntryFormView';
import { HomeView } from './components/HomeView';
import { NotificationBanner } from './components/NotificationBanner';
import { WorkflowTimeline } from './components/WorkflowTimeline';
import {
  ApiClientError,
  fetchClothWfBase,
  fetchClothWfRecords,
  fetchErpDesignActuals,
  fetchHealthStatus,
} from './api/cltWfApi';
import {
  computeDesignWorkflow,
  getTodayLocalDateStr,
  sortWorkflowsByUrgency,
  type EnrichedClothWfRecord,
} from '../shared/workflowLogic';
import {
  getDesignPlanOverride,
  loadPlanOverrideMap,
  upsertDesignPlanOverride,
  type PlanOverrideMap,
} from './utils/workflowStorage';
import type {
  ErpDesignActualsResponse,
  NotificationItem,
  TargetMetadata,
} from './types';

const SECTION_LINKS = [
  { href: '#overview', label: 'Overview' },
  { href: '#entry', label: 'Days Entry' },
  { href: '#table', label: 'Workflow Table' },
  { href: '#timeline', label: '9-Stage Timeline' },
] as const;

export function App() {
  const [target, setTarget] = useState<TargetMetadata | null>(null);
  const [items, setItems] = useState<EnrichedClothWfRecord[]>([]);
  const [isLoadingRecords, setIsLoadingRecords] = useState<boolean>(true);
  const [isSyncingErp, setIsSyncingErp] = useState<boolean>(false);
  const [planOverrideMap, setPlanOverrideMap] = useState<PlanOverrideMap>(() =>
    loadPlanOverrideMap(),
  );
  const [selectedDesignNo, setSelectedDesignNo] = useState<string | null>(null);
  const [draftInput, setDraftInput] = useState<DraftDesignInput | null>(null);
  const [erpDetailsCache, setErpDetailsCache] = useState<Record<string, ErpDesignActualsResponse>>(
    {},
  );
  const [loadingErpDesignNo, setLoadingErpDesignNo] = useState<string | null>(null);
  const prevDraftDesignRef = useRef<string | null>(null);
  const itemsRef = useRef<EnrichedClothWfRecord[]>([]);
  itemsRef.current = items;
  const erpDetailsCacheRef = useRef<Record<string, ErpDesignActualsResponse>>(erpDetailsCache);
  erpDetailsCacheRef.current = erpDetailsCache;
  const loadSequenceRef = useRef<number>(0);
  const [notification, setNotification] = useState<NotificationItem | null>(null);

  const showNotification = useCallback(
    (variant: 'success' | 'error', title: string, message: string) => {
      setNotification({
        id: `${Date.now()}-${Math.random()}`,
        variant,
        title,
        message,
      });
    },
    [],
  );

  const loadRecords = useCallback(
    async (options: { forceRefresh?: boolean; signal?: AbortSignal } = {}) => {
      const { forceRefresh = false, signal } = options;
      const seq = ++loadSequenceRef.current;
      const isInitialEmpty = itemsRef.current.length === 0;

      if (isInitialEmpty) {
        setIsLoadingRecords(true);
      }
      setIsSyncingErp(true);

      let fullResolved = false;

      // Progressive loading: fetch fast [dbo].[cloth_wf] rows in parallel with full ERP enrichment
      const basePromise = fetchClothWfBase({ refresh: forceRefresh, signal })
        .then((baseRes) => {
          if (signal?.aborted || seq !== loadSequenceRef.current || fullResolved) {
            return;
          }
          const prevByDesign = new Map(
            itemsRef.current.map((item) => [item.record.DESIGNNO.toUpperCase(), item]),
          );
          const mergedBase: EnrichedClothWfRecord[] = baseRes.records.map((record) => {
            const key = record.DESIGNNO.toUpperCase();
            const existing = prevByDesign.get(key);
            const cachedErp = erpDetailsCacheRef.current[record.DESIGNNO] ?? erpDetailsCacheRef.current[key];
            return {
              record,
              ibpoNo: existing?.ibpoNo ?? cachedErp?.ibpoNo ?? null,
              orderDate: existing?.orderDate ?? cachedErp?.orderDate ?? null,
              targetDate: existing?.targetDate ?? cachedErp?.targetDate ?? null,
              targetTotalDays: existing?.targetTotalDays ?? cachedErp?.targetTotalDays ?? null,
              stageActuals: existing?.stageActuals ?? cachedErp?.stageActuals ?? {},
            };
          });
          setItems(mergedBase);
          setIsLoadingRecords(false);
        })
        .catch(() => {
          // Wait for fullPromise error reporting rather than duplicating alerts on transient base errors
        });

      try {
        const res = await fetchClothWfRecords({ refresh: forceRefresh, signal });
        fullResolved = true;
        if (signal?.aborted || seq !== loadSequenceRef.current) {
          return;
        }

        const enrichedList: EnrichedClothWfRecord[] =
          res.items ??
          res.records.map((record) => ({
            record,
            ibpoNo: null,
            orderDate: null,
            targetDate: null,
            targetTotalDays: null,
            stageActuals: {},
          }));

        setItems(enrichedList);
        setErpDetailsCache((prev) => {
          const next = { ...prev };
          for (const entry of enrichedList) {
            next[entry.record.DESIGNNO] = {
              ok: true,
              designNo: entry.record.DESIGNNO,
              ibpoNo: entry.ibpoNo,
              orderDate: entry.orderDate,
              targetDate: entry.targetDate,
              targetTotalDays: entry.targetTotalDays,
              stageActuals: entry.stageActuals,
            };
          }
          return next;
        });
        setSelectedDesignNo((prev) => {
          if (
            prev &&
            enrichedList.some(
              (item) => item.record.DESIGNNO.toUpperCase() === prev.toUpperCase(),
            )
          ) {
            return prev;
          }
          return null;
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        const msg =
          err instanceof ApiClientError
            ? err.message
            : 'Unable to load records from [dbo].[cloth_wf].';
        showNotification('error', 'Database Load Error', msg);
      } finally {
        void basePromise;
        if (seq === loadSequenceRef.current && !signal?.aborted) {
          setIsLoadingRecords(false);
          setIsSyncingErp(false);
        }
      }
    },
    [showNotification],
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchHealthStatus(controller.signal)
      .then((res) => setTarget(res.target))
      .catch(() => {
        // Fallback metadata displayed until server responds
      });

    void loadRecords({ signal: controller.signal });
    return () => controller.abort();
  }, [loadRecords]);

  const workflows = useMemo(() => {
    const todayStr = getTodayLocalDateStr();
    const computed = items.map((item) =>
      computeDesignWorkflow(
        item,
        getDesignPlanOverride(planOverrideMap, item.record.DESIGNNO),
        todayStr,
      ),
    );
    return sortWorkflowsByUrgency(computed);
  }, [items, planOverrideMap]);

  const existingDesignNos = useMemo(
    () => workflows.map((wf) => wf.record.DESIGNNO),
    [workflows],
  );

  const activeDraftDesignNo = draftInput?.designNo.trim() ?? '';
  const isDraftSaved = useMemo(
    () =>
      Boolean(
        activeDraftDesignNo &&
        workflows.some(
          (wf) => wf.record.DESIGNNO.toUpperCase() === activeDraftDesignNo.toUpperCase(),
        ),
      ),
    [activeDraftDesignNo, workflows],
  );

  useEffect(() => {
    if (!activeDraftDesignNo) {
      prevDraftDesignRef.current = null;
      return;
    }
    if (prevDraftDesignRef.current !== activeDraftDesignNo) {
      prevDraftDesignRef.current = activeDraftDesignNo;
      if (draftInput?.ibpoNo || activeDraftDesignNo.length >= 2) {
        setSelectedDesignNo(activeDraftDesignNo);
      }
    }
  }, [activeDraftDesignNo, draftInput?.ibpoNo]);

  useEffect(() => {
    if (!activeDraftDesignNo || isDraftSaved || erpDetailsCacheRef.current[activeDraftDesignNo]) {
      setLoadingErpDesignNo(null);
      return;
    }

    const controller = new AbortController();
    const delayMs = draftInput?.ibpoNo ? 0 : 250;
    const timer = setTimeout(() => {
      setLoadingErpDesignNo(activeDraftDesignNo);
      fetchErpDesignActuals(activeDraftDesignNo, controller.signal)
        .then((res) => {
          setErpDetailsCache((prev) => ({
            ...prev,
            [activeDraftDesignNo]: res,
          }));
        })
        .catch(() => {
          // Keep draft timeline functional even if transient ERP lookup fails or aborts
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setLoadingErpDesignNo((curr) => (curr === activeDraftDesignNo ? null : curr));
          }
        });
    }, delayMs);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [activeDraftDesignNo, draftInput?.ibpoNo, isDraftSaved]);

  const draftWorkflow = useMemo(() => {
    if (!draftInput || !activeDraftDesignNo || isDraftSaved) {
      return null;
    }
    const erpDetails = erpDetailsCache[activeDraftDesignNo];
    const draftEnriched: EnrichedClothWfRecord = {
      record: {
        DESIGNNO: activeDraftDesignNo,
        ...draftInput.stageDays,
      },
      ibpoNo: erpDetails?.ibpoNo ?? draftInput.ibpoNo,
      orderDate: erpDetails?.orderDate ?? draftInput.orderDate,
      targetDate: erpDetails?.targetDate ?? draftInput.targetDate,
      targetTotalDays: draftInput.targetTotalDays ?? erpDetails?.targetTotalDays ?? null,
      stageActuals: erpDetails?.stageActuals ?? {},
    };
    const storedOverride = getDesignPlanOverride(planOverrideMap, activeDraftDesignNo);
    const effectiveOverride = storedOverride ?? {
      planStartDate: draftInput.planStartDate,
      targetTotalDays: draftInput.targetTotalDays ?? erpDetails?.targetTotalDays ?? null,
    };
    return computeDesignWorkflow(draftEnriched, effectiveOverride, getTodayLocalDateStr());
  }, [draftInput, activeDraftDesignNo, isDraftSaved, erpDetailsCache, planOverrideMap]);

  const selectedWorkflow = useMemo(() => {
    if (selectedDesignNo) {
      const targetUpper = selectedDesignNo.toUpperCase();
      const savedMatch = workflows.find((wf) => wf.record.DESIGNNO.toUpperCase() === targetUpper);
      if (savedMatch) {
        return savedMatch;
      }
      if (draftWorkflow && draftWorkflow.record.DESIGNNO.toUpperCase() === targetUpper) {
        return draftWorkflow;
      }
    }
    return workflows[0] ?? draftWorkflow ?? null;
  }, [workflows, draftWorkflow, selectedDesignNo]);

  const isSelectedDraft = Boolean(
    draftWorkflow &&
    selectedWorkflow &&
    selectedWorkflow.record.DESIGNNO.toUpperCase() === draftWorkflow.record.DESIGNNO.toUpperCase() &&
    !workflows.some(
      (wf) => wf.record.DESIGNNO.toUpperCase() === selectedWorkflow.record.DESIGNNO.toUpperCase(),
    ),
  );

  const handleIbpoPicked = useCallback((designNo: string) => {
    const trimmed = designNo.trim();
    if (!trimmed) {
      return;
    }
    prevDraftDesignRef.current = trimmed;
    setSelectedDesignNo(trimmed);
  }, []);

  const handleEntrySuccess = useCallback(
    (payload: EntrySaveSuccessPayload) => {
      setPlanOverrideMap((prev) =>
        upsertDesignPlanOverride(
          prev,
          payload.record.DESIGNNO,
          payload.planStartDate,
          payload.targetTotalDays,
        ),
      );
      const cachedErp = erpDetailsCache[payload.record.DESIGNNO];
      setItems((prev) => {
        const filtered = prev.filter((item) => item.record.DESIGNNO !== payload.record.DESIGNNO);
        return [
          {
            record: payload.record,
            ibpoNo: cachedErp?.ibpoNo ?? null,
            orderDate: cachedErp?.orderDate ?? payload.planStartDate,
            targetDate: cachedErp?.targetDate ?? null,
            targetTotalDays: cachedErp?.targetTotalDays ?? payload.targetTotalDays,
            stageActuals: cachedErp?.stageActuals ?? {},
          },
          ...filtered,
        ];
      });
      setSelectedDesignNo(payload.record.DESIGNNO);
      showNotification('success', 'Record Inserted Successfully', payload.message);
      void loadRecords({ forceRefresh: true });
    },
    [erpDetailsCache, loadRecords, showNotification],
  );

  const handleEntryError = useCallback(
    (title: string, message: string) => {
      showNotification('error', title, message);
    },
    [showNotification],
  );

  const handleSelectDesignFromTable = useCallback((designNo: string) => {
    setSelectedDesignNo(designNo);
    const el = document.getElementById('timeline');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const handleUpdatePlan = useCallback(
    (designNo: string, planStartDate: string, targetTotalDays: number | null) => {
      setPlanOverrideMap((prev) =>
        upsertDesignPlanOverride(prev, designNo, planStartDate, targetTotalDays),
      );
    },
    [],
  );

  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-[#F4F7FB] text-slate-900">
      <NotificationBanner
        notification={notification}
        onDismiss={() => setNotification(null)}
      />

      {/* Full-Width Static Brand Header */}
      <header className="w-full border-b border-slate-200/90 bg-white shadow-xs">
        <div className="flex w-full flex-wrap items-center justify-between gap-3 px-3 py-2.5 sm:px-5 lg:px-6">
          <a
            href="#overview"
            className="group flex min-w-0 shrink-0 items-center gap-3 focus:outline-none"
          >
            <div className="brand-logo-box shadow-xs ring-1 ring-slate-900/5 transition group-hover:shadow-sm">
              <img
                src="/dinesh-exports-logo.png"
                alt="Dinesh Exports Pvt Ltd logo"
                width={38}
                height={38}
                style={{ width: '38px', height: '38px', objectFit: 'contain' }}
                className="brand-logo-img"
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <p className="brand-title-lg">
                  Dinesh Exports Pvt Ltd
                </p>
                <span className="hidden shrink-0 rounded-md bg-[#1E3A5F] px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-white sm:inline-flex">
                  TNA ERP
                </span>
              </div>
              <p className="brand-subtitle-lg">
                (The House Of Textiles)
                <span className="hidden font-normal text-slate-400 xl:inline">
                  {' '}
                  • 9-Stage Production Workflow
                </span>
              </p>
            </div>
          </a>

          <nav
            aria-label="Page sections"
            className="no-print hidden items-center gap-1 rounded-xl border border-slate-200/80 bg-[#F4F7FB] p-1 lg:flex"
          >
            {SECTION_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="header-nav-link rounded-lg px-3 py-1.5 text-slate-700 transition hover:bg-white hover:text-[#1E3A5F] hover:shadow-xs"
              >
                {link.label}
              </a>
            ))}
          </nav>

          <div className="no-print flex shrink-0 items-center gap-2">
            <span
              title={
                target
                  ? `${target.database}.[${target.table}] + ${target.erpDatabase}`
                  : 'Dinesh_Weaving_Master + Dinesh_Weaving_ERP'
              }
              className="hidden items-center gap-1.5 whitespace-nowrap rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 ring-1 ring-emerald-200/90 sm:inline-flex sm:text-sm"
            >
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              <span>
                {isSyncingErp
                  ? 'Syncing ERP actuals...'
                  : target?.configured
                    ? 'Live ERP Synced'
                    : 'ERP Actuals + Safe INSERT'}
              </span>
            </span>

            <button
              type="button"
              onClick={() => void loadRecords({ forceRefresh: true })}
              disabled={isLoadingRecords || isSyncingErp}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#1E3A5F] px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-[#2A4F7C] disabled:opacity-50 sm:text-sm"
            >
              <RefreshCw className={`h-4 w-4 ${isLoadingRecords || isSyncingErp ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Mobile/Tablet Horizontal Jump Links */}
        <div className="no-print flex gap-1.5 overflow-x-auto border-t border-slate-100 bg-[#F4F7FB]/80 px-3 py-2 lg:hidden">
          {SECTION_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="shrink-0 whitespace-nowrap rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700 shadow-xs transition hover:border-[#1E3A5F]/40 hover:text-[#1E3A5F] sm:text-sm"
            >
              {link.label}
            </a>
          ))}
        </div>
      </header>

      {/* Full-Fit Responsive Content */}
      <main className="w-full space-y-3.5 px-3 py-3 sm:px-5 sm:py-4 lg:px-6">

        <HomeView
          workflows={workflows}
          isLoading={isLoadingRecords}
          selectedDesignNo={selectedWorkflow?.record.DESIGNNO ?? null}
          onSelectDesign={handleSelectDesignFromTable}
          afterOverviewSlot={
            <EntryFormView
              existingDesignNos={existingDesignNos}
              onViewExistingDesign={handleSelectDesignFromTable}
              onSuccess={handleEntrySuccess}
              onError={handleEntryError}
              onDraftChange={setDraftInput}
              onIbpoPicked={handleIbpoPicked}
            />
          }
        />

        <WorkflowTimeline
          workflows={workflows}
          draftWorkflow={draftWorkflow}
          selectedWorkflow={selectedWorkflow}
          isDraftPreview={isSelectedDraft}
          isLoadingPreviewActuals={
            Boolean(isSelectedDraft && loadingErpDesignNo === activeDraftDesignNo)
          }
          onSelectDesign={setSelectedDesignNo}
          onUpdatePlan={handleUpdatePlan}
        />
      </main>
    </div>
  );
}

export default App;
