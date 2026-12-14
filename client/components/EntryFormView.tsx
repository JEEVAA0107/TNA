import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  Loader2,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  X,
} from './Icons';
import {
  CLT_WF_COLUMNS,
  CLT_WF_STAGE_COLUMNS,
  DESIGNNO_MAX_LENGTH,
  cltWfPayloadSchema,
  type CltWfColumnName,
  type CltWfInput,
  type CltWfStageColumnName,
} from '../../shared/cltWfSchema';
import {
  addDaysToDateStr,
  formatDisplayDate,
  getTodayLocalDateStr,
  isValidDateStr,
  type ErpDesignInfo,
} from '../../shared/workflowLogic';
import { ApiClientError, fetchIbpoDesigns, submitCltWfRecord } from '../api/cltWfApi';

type FormValues = Record<CltWfColumnName, string>;
type FieldErrors = Partial<Record<CltWfColumnName, string>>;

const INITIAL_VALUES: FormValues = {
  DESIGNNO: '',
  GREYYARN: '',
  DYEDYARN: '',
  WARPINGANDSIZING: '',
  WEAVING: '',
  GINSPECTION: '',
  PROCESSING: '',
  FINISHING: '',
  INSPECTION: '',
  DISPATCH: '',
};

export interface EntrySaveSuccessPayload {
  record: CltWfInput;
  planStartDate: string;
  targetTotalDays: number | null;
  message: string;
}

export interface DraftDesignInput {
  designNo: string;
  ibpoNo: string | null;
  orderDate: string | null;
  targetDate: string | null;
  targetTotalDays: number | null;
  planStartDate: string;
  stageDays: Record<CltWfStageColumnName, number>;
}

interface EntryFormViewProps {
  existingDesignNos?: readonly string[];
  onViewExistingDesign?: (designNo: string) => void;
  onSuccess: (payload: EntrySaveSuccessPayload) => void;
  onError: (title: string, message: string) => void;
  onDraftChange?: (draft: DraftDesignInput | null) => void;
  onIbpoPicked?: (designNo: string) => void;
}

export function EntryFormView({
  existingDesignNos = [],
  onViewExistingDesign,
  onSuccess,
  onError,
  onDraftChange,
  onIbpoPicked,
}: EntryFormViewProps) {
  const [values, setValues] = useState<FormValues>(INITIAL_VALUES);
  const [planStartDate, setPlanStartDate] = useState<string>(() => getTodayLocalDateStr());
  const [selectedIbpo, setSelectedIbpo] = useState<ErpDesignInfo | null>(null);
  const [ibpoSearch, setIbpoSearch] = useState<string>('');
  const [ibpoOptions, setIbpoOptions] = useState<ErpDesignInfo[]>([]);
  const [isLoadingIbpo, setIsLoadingIbpo] = useState<boolean>(false);
  const [isDropdownOpen, setIsDropdownOpen] = useState<boolean>(false);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(0);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitLockRef = useRef(false);
  const comboboxRef = useRef<HTMLDivElement>(null);
  const designInputRef = useRef<HTMLInputElement>(null);

  const designMeta = CLT_WF_COLUMNS[0];

  const existingDesignMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of existingDesignNos) {
      const trimmed = d.trim();
      if (trimmed) {
        map.set(trimmed.toUpperCase(), trimmed);
      }
    }
    return map;
  }, [existingDesignNos]);

  const matchedExistingDesignNo = useMemo(() => {
    const trimmed = values.DESIGNNO.trim();
    if (!trimmed) {
      return null;
    }
    return existingDesignMap.get(trimmed.toUpperCase()) ?? null;
  }, [existingDesignMap, values.DESIGNNO]);

  useEffect(() => {
    const handleOutsideMouseDown = (event: MouseEvent) => {
      if (comboboxRef.current && !comboboxRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideMouseDown);
    return () => document.removeEventListener('mousedown', handleOutsideMouseDown);
  }, []);

  const initialIbpoLoadedRef = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    const trimmed = ibpoSearch.trim();
    const delayMs = !trimmed && !initialIbpoLoadedRef.current ? 0 : 150;

    const timer = setTimeout(() => {
      setIsLoadingIbpo(true);
      fetchIbpoDesigns(ibpoSearch, controller.signal)
        .then((res) => {
          if (!trimmed) {
            initialIbpoLoadedRef.current = true;
          }
          setIbpoOptions(res.designs);
          setHighlightedIndex(0);
        })
        .catch(() => {
          // Ignore abort or transient search errors cleanly
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setIsLoadingIbpo(false);
          }
        });
    }, delayMs);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [ibpoSearch]);

  const handleSelectOption = (opt: ErpDesignInfo) => {
    setSelectedIbpo(opt);
    setValues((prev) => ({ ...prev, DESIGNNO: opt.designNo }));
    setIbpoSearch('');
    setIsDropdownOpen(false);
    setHighlightedIndex(0);
    if (errors.DESIGNNO) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next.DESIGNNO;
        return next;
      });
    }
    if (opt.orderDate && isValidDateStr(opt.orderDate)) {
      setPlanStartDate(opt.orderDate);
    }
    onIbpoPicked?.(opt.designNo);
  };

  const handleDesignInputChange = (rawValue: string) => {
    handleFieldChange('DESIGNNO', rawValue);
    setIbpoSearch(rawValue.trim());
    setIsDropdownOpen(true);
    setHighlightedIndex(0);
  };

  const handleFieldChange = (column: CltWfColumnName, rawValue: string) => {
    setValues((prev) => ({ ...prev, [column]: rawValue }));
    if (column === 'DESIGNNO' && selectedIbpo && rawValue.trim() !== selectedIbpo.designNo) {
      setSelectedIbpo(null);
    }
    if (errors[column]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[column];
        return next;
      });
    }
  };

  const numericStageValues = useMemo(() => {
    const map = {} as Record<CltWfStageColumnName, number>;
    for (const stage of CLT_WF_STAGE_COLUMNS) {
      const col = stage.column as CltWfStageColumnName;
      const raw = values[col].trim();
      map[col] = /^\d+$/.test(raw) ? Number(raw) : 0;
    }
    return map;
  }, [values]);

  const totalAllocatedDays = useMemo(
    () => Object.values(numericStageValues).reduce((sum, days) => sum + days, 0),
    [numericStageValues],
  );

  const safeStartDate = isValidDateStr(planStartDate) ? planStartDate : getTodayLocalDateStr();

  const stagePreviews = useMemo(() => {
    let cursor = safeStartDate;
    const previews: Record<string, { start: string; end: string }> = {};
    for (const stage of CLT_WF_STAGE_COLUMNS) {
      const col = stage.column as CltWfStageColumnName;
      const days = numericStageValues[col];
      const end = addDaysToDateStr(cursor, days);
      previews[col] = { start: cursor, end };
      cursor = end;
    }
    return {
      byColumn: previews,
      expectedFinishDate: cursor,
    };
  }, [numericStageValues, safeStartDate]);

  const filledStageCount = useMemo(
    () => CLT_WF_STAGE_COLUMNS.filter((col) => /^\d+$/.test(values[col.column].trim())).length,
    [values],
  );

  useEffect(() => {
    if (!onDraftChange) {
      return;
    }
    const trimmedDesign = values.DESIGNNO.trim();
    if (!trimmedDesign) {
      onDraftChange(null);
      return;
    }

    onDraftChange({
      designNo: trimmedDesign,
      ibpoNo: selectedIbpo?.ibpoNo ?? null,
      orderDate: selectedIbpo?.orderDate ?? null,
      targetDate: selectedIbpo?.targetDate ?? null,
      targetTotalDays: null,
      planStartDate: safeStartDate,
      stageDays: numericStageValues,
    });
  }, [onDraftChange, values.DESIGNNO, selectedIbpo, safeStartDate, numericStageValues]);

  const validateClientForm = (): CltWfInput | null => {
    const parsed = cltWfPayloadSchema.safeParse(values);
    if (!parsed.success) {
      const nextErrors: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        if (issue.path.length > 0) {
          const key = issue.path[0] as CltWfColumnName;
          if (!nextErrors[key]) {
            nextErrors[key] = issue.message;
          }
        }
      }
      setErrors(nextErrors);
      const firstError =
        Object.values(nextErrors)[0] ?? 'Please check the highlighted form fields.';
      onError('Validation Failed', firstError);
      return null;
    }

    setErrors({});
    return parsed.data;
  };

  const handleReset = () => {
    if (isSubmitting) {
      return;
    }
    setValues(INITIAL_VALUES);
    setSelectedIbpo(null);
    setIbpoSearch('');
    setIsDropdownOpen(false);
    setPlanStartDate(getTodayLocalDateStr());
    setErrors({});
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitLockRef.current || isSubmitting) {
      return;
    }

    if (matchedExistingDesignNo) {
      onError(
        'Duplicate Design No',
        `Design No "${matchedExistingDesignNo}" is already saved in [dbo].[cloth_wf]. Select it in the timeline instead.`,
      );
      return;
    }

    const validatedPayload = validateClientForm();
    if (!validatedPayload) {
      return;
    }

    submitLockRef.current = true;
    setIsSubmitting(true);

    try {
      const response = await submitCltWfRecord(validatedPayload);
      onSuccess({
        record: response.record,
        planStartDate: safeStartDate,
        targetTotalDays: null,
        message: response.message,
      });
      setValues(INITIAL_VALUES);
      setSelectedIbpo(null);
      setIbpoSearch('');
      setIsDropdownOpen(false);
      setErrors({});
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.fieldErrors) {
          setErrors(err.fieldErrors as FieldErrors);
        }
        onError('Save Failed', err.message);
      } else {
        onError('Save Failed', 'An unexpected error occurred while saving your record.');
      }
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <section
      id="entry"
      className="no-print scroll-mt-4 rounded-2xl border border-slate-200 border-t-2 border-t-[#1E3A5F] bg-white p-3.5 shadow-xs sm:p-4"
    >
      <div className="flex flex-col gap-2 border-b border-slate-200 pb-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-base font-bold tracking-tight text-slate-900">
            9-Stage Days Entry & IBPO Planner
          </h2>
          <p className="text-xs text-slate-500">
            Search Order / IBPO or Design No from ERP, enter stage days, and save to{' '}
            <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[11px] text-slate-800">
              [dbo].[cloth_wf]
            </code>
            .
          </p>
        </div>

        <div className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-800">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
          <span>Parameterized INSERT Only</span>
        </div>
      </div>

      <form onSubmit={handleSubmit} autoComplete="off" noValidate className="mt-3 space-y-3">
        {/* Compact Row: Reduced Order/IBPO Box + Reduced Order Date Box + Inline Plan Summary */}
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
            <div ref={comboboxRef} className="relative w-full sm:w-72 md:w-80">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <label htmlFor={designMeta.column} className="block text-xs font-semibold text-slate-800">
                  Order / IBPO / {designMeta.label} <span className="text-rose-600">*</span>{' '}
                  <span className="ml-1 rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px] text-slate-500">
                    {designMeta.column}
                  </span>
                </label>
                {selectedIbpo?.ibpoNo && (
                  <span className="rounded-full bg-[#1E3A5F] px-2 py-0.5 font-mono text-[10px] font-semibold text-white">
                    IBPO #{selectedIbpo.ibpoNo}
                  </span>
                )}
              </div>

              <div
                className={`mt-1 flex w-full items-center gap-1.5 rounded-xl border px-2.5 py-1 shadow-2xs transition focus-within:ring-2 ${isSubmitting ? 'bg-slate-100' : 'bg-white'
                  } ${errors.DESIGNNO
                    ? 'border-rose-400 bg-rose-50/40 focus-within:border-rose-500 focus-within:ring-rose-200'
                    : 'border-slate-300 focus-within:border-[#1E3A5F] focus-within:ring-[#1E3A5F]/15'
                  }`}
              >
                <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                <input
                  ref={designInputRef}
                  id={designMeta.column}
                  name={designMeta.column}
                  type="text"
                  role="combobox"
                  aria-expanded={isDropdownOpen}
                  aria-controls="ibpo-design-listbox"
                  aria-autocomplete="list"
                  autoComplete="off"
                  value={values.DESIGNNO}
                  onFocus={() => {
                    if (selectedIbpo) {
                      setIbpoSearch('');
                    }
                    setIsDropdownOpen(true);
                  }}
                  onChange={(e) => handleDesignInputChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setIsDropdownOpen(true);
                      setHighlightedIndex((idx) =>
                        ibpoOptions.length > 0 ? (idx + 1) % ibpoOptions.length : 0,
                      );
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setIsDropdownOpen(true);
                      setHighlightedIndex((idx) =>
                        ibpoOptions.length > 0
                          ? (idx - 1 + ibpoOptions.length) % ibpoOptions.length
                          : 0,
                      );
                    } else if (e.key === 'Enter' && isDropdownOpen && ibpoOptions.length > 0) {
                      const targetOpt = ibpoOptions[highlightedIndex];
                      if (targetOpt) {
                        e.preventDefault();
                        handleSelectOption(targetOpt);
                      }
                    } else if (e.key === 'Escape' && isDropdownOpen) {
                      e.preventDefault();
                      setIsDropdownOpen(false);
                    }
                  }}
                  placeholder="Order / IBPO or Design..."
                  maxLength={DESIGNNO_MAX_LENGTH}
                  disabled={isSubmitting}
                  aria-invalid={Boolean(errors.DESIGNNO)}
                  aria-describedby={errors.DESIGNNO ? 'DESIGNNO-error' : undefined}
                  className="min-w-0 flex-1 border-0 bg-transparent py-0.5 font-mono text-xs font-semibold text-slate-900 placeholder:font-sans placeholder:font-normal placeholder:text-slate-400 focus:outline-none disabled:cursor-not-allowed sm:text-sm"
                />

                <div className="flex shrink-0 items-center gap-0.5">
                  {isLoadingIbpo && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1E3A5F]" />
                  )}
                  {values.DESIGNNO && !isSubmitting && (
                    <button
                      type="button"
                      onClick={() => {
                        handleDesignInputChange('');
                        setSelectedIbpo(null);
                        designInputRef.current?.focus();
                      }}
                      aria-label="Clear design input"
                      className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (isDropdownOpen) {
                        setIsDropdownOpen(false);
                      } else {
                        if (selectedIbpo) {
                          setIbpoSearch('');
                        }
                        setIsDropdownOpen(true);
                        setHighlightedIndex(0);
                        designInputRef.current?.focus();
                      }
                    }}
                    disabled={isSubmitting}
                    aria-label="Toggle IBPO dropdown"
                    className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50"
                  >
                    <ChevronDown
                      className={`h-4 w-4 transition-transform ${isDropdownOpen ? 'rotate-180' : ''}`}
                    />
                  </button>
                </div>
              </div>

              {isDropdownOpen && (
                <div
                  id="ibpo-design-listbox"
                  role="listbox"
                  className="absolute left-0 z-30 mt-1.5 max-h-60 w-full min-w-[290px] overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xl ring-1 ring-slate-900/5 sm:min-w-[350px]"
                >
                  <div className="flex items-center justify-between border-b border-slate-100 px-3 py-1.5 text-[11px] font-semibold text-slate-500">
                    <span>
                      {isLoadingIbpo
                        ? 'Searching ERP IBPO numbers...'
                        : `${ibpoOptions.length} matching IBPO / Design record(s)`}
                    </span>
                    <span className="hidden text-[10px] font-normal text-slate-400 sm:inline">
                      ↑↓ navigate • Enter select
                    </span>
                  </div>

                  {ibpoOptions.length === 0 ? (
                    <div className="px-3 py-3 text-xs text-slate-500">
                      {isLoadingIbpo
                        ? 'Loading from BuyOrd_Posting...'
                        : `No ERP IBPO match found. You can still save "${values.DESIGNNO.trim() || 'your Design No'}" directly.`}
                    </div>
                  ) : (
                    ibpoOptions.map((opt, idx) => {
                      const isActive = idx === highlightedIndex;
                      const isPicked = selectedIbpo?.designNo === opt.designNo;
                      const alreadySaved = existingDesignMap.has(opt.designNo.trim().toUpperCase());
                      return (
                        <button
                          key={opt.designNo}
                          type="button"
                          role="option"
                          aria-selected={isPicked}
                          onMouseEnter={() => setHighlightedIndex(idx)}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            handleSelectOption(opt);
                          }}
                          className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${isActive
                            ? 'bg-[#EEF4FA] text-[#1E3A5F]'
                            : isPicked
                              ? 'bg-slate-50 text-slate-900'
                              : 'text-slate-800 hover:bg-slate-50'
                            }`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            {opt.ibpoNo ? (
                              <span className="shrink-0 rounded-md bg-[#EBF2F8] px-1.5 py-0.5 font-mono text-[11px] font-bold text-[#1E3A5F]">
                                IBPO #{opt.ibpoNo}
                              </span>
                            ) : (
                              <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600">
                                No IBPO
                              </span>
                            )}
                            <span className="truncate font-mono font-semibold text-slate-900">
                              {opt.designNo}
                            </span>
                            {alreadySaved && (
                              <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                Saved
                              </span>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] text-slate-500">
                            {opt.orderDate && <span>{formatDisplayDate(opt.orderDate)}</span>}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              )}

              {matchedExistingDesignNo && (
                <div
                  role="status"
                  className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900"
                >
                  <span className="flex items-center gap-1.5 font-medium">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                    <span>
                      Already saved in <code className="font-mono">cloth_wf</code> (
                      <strong className="font-mono">{matchedExistingDesignNo}</strong>)
                    </span>
                  </span>
                  {onViewExistingDesign && (
                    <button
                      type="button"
                      onClick={() => onViewExistingDesign(matchedExistingDesignNo)}
                      className="font-semibold text-[#1E3A5F] underline underline-offset-2 hover:text-[#2A4F7C]"
                    >
                      View in Timeline →
                    </button>
                  )}
                </div>
              )}

              {errors.DESIGNNO && (
                <p id="DESIGNNO-error" className="mt-1 text-xs font-medium text-rose-600">
                  {errors.DESIGNNO}
                </p>
              )}
            </div>

            <div className="w-full sm:w-44">
              <label htmlFor="entry-plan-start" className="block text-xs font-semibold text-slate-800">
                Order Start Date{' '}
                <span className="ml-1 rounded bg-[#EBF2F8] px-1 py-0.5 text-[10px] font-medium text-[#1E3A5F]">
                  {selectedIbpo?.orderDate ? 'ERP' : 'Default'}
                </span>
              </label>
              <input
                id="entry-plan-start"
                type="date"
                autoComplete="off"
                value={safeStartDate}
                onChange={(e) => setPlanStartDate(e.target.value)}
                disabled={isSubmitting}
                className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900 shadow-2xs transition focus:border-[#1E3A5F] focus:ring-2 focus:ring-[#1E3A5F]/15 focus:outline-none disabled:bg-slate-100 sm:text-sm"
              />
            </div>
          </div>

          {/* Inline Plan Summary Strip */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-[#D7E2EE] bg-[#F4F7FB] px-3 py-2 text-xs lg:mt-5 lg:shrink-0">
            <span className="text-slate-600">
              Total:{' '}
              <strong className="font-mono text-sm text-[#1E3A5F]">{totalAllocatedDays}d</strong>
            </span>
            <span className="text-slate-500">
              Filled:{' '}
              <strong className="font-mono text-slate-800">
                {filledStageCount}/{CLT_WF_STAGE_COLUMNS.length}
              </strong>
            </span>
            <span className="flex items-center gap-1 font-medium text-slate-800">
              <Calendar className="h-3.5 w-3.5 text-[#1E3A5F]" />
              <span>{formatDisplayDate(stagePreviews.expectedFinishDate)}</span>
            </span>
          </div>
        </div>

        {/* 9 Stage Days Inputs (Compact numeric fields) */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {CLT_WF_STAGE_COLUMNS.map((stage, index) => {
            const errorMessage = errors[stage.column];
            const preview = stagePreviews.byColumn[stage.column];
            return (
              <div
                key={stage.column}
                className={`flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2 transition ${errorMessage
                  ? 'border-rose-300 bg-rose-50/40'
                  : 'border-slate-200 bg-[#F8FAFC] focus-within:border-[#1E3A5F] focus-within:bg-white'
                  }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-start gap-1.5">
                    <span className="mt-0.5 shrink-0 text-[11px] font-bold text-[#1E3A5F]">
                      0{index + 1}
                    </span>
                    <label
                      htmlFor={stage.column}
                      className="text-xs font-semibold leading-tight text-slate-800 sm:text-[13px]"
                      title={`${stage.label} (${stage.column})`}
                    >
                      {stage.label} <span className="text-rose-600">*</span>
                    </label>
                  </div>

                  {errorMessage ? (
                    <p
                      id={`${stage.column}-error`}
                      className="mt-0.5 text-[11px] font-medium text-rose-600"
                    >
                      {errorMessage}
                    </p>
                  ) : (
                    <p className="mt-0.5 truncate text-[11px] text-slate-500">
                      {formatDisplayDate(preview.start)} → {formatDisplayDate(preview.end)}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <input
                    id={stage.column}
                    name={stage.column}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={1}
                    autoComplete="off"
                    value={values[stage.column]}
                    onChange={(e) => handleFieldChange(stage.column, e.target.value)}
                    disabled={isSubmitting}
                    aria-invalid={Boolean(errorMessage)}
                    aria-describedby={errorMessage ? `${stage.column}-error` : undefined}
                    className={`w-16 rounded-lg border px-2 py-1 text-center font-mono text-sm font-semibold shadow-2xs transition focus:ring-2 focus:outline-none disabled:bg-slate-100 sm:w-20 ${errorMessage
                      ? 'border-rose-400 bg-white text-rose-900 focus:border-rose-500 focus:ring-rose-200'
                      : 'border-slate-300 bg-white text-slate-900 focus:border-[#1E3A5F] focus:ring-[#1E3A5F]/15'
                      }`}
                  />
                  <span className="text-[11px] font-medium text-slate-500">d</span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Action Bar */}
        <div className="flex flex-col gap-2.5 border-t border-slate-200 pt-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>
              Only DESIGNNO and the {CLT_WF_STAGE_COLUMNS.length} stage day integers are saved to
              [dbo].[cloth_wf].
            </span>
          </div>

          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <button
              type="button"
              onClick={handleReset}
              disabled={isSubmitting}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Reset Form</span>
            </button>

            <button
              type="submit"
              disabled={isSubmitting || Boolean(matchedExistingDesignNo)}
              title={
                matchedExistingDesignNo
                  ? `Already saved in cloth_wf as ${matchedExistingDesignNo}`
                  : undefined
              }
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#1E3A5F] px-5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#2A4F7C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A5F] disabled:cursor-not-allowed disabled:opacity-60 sm:text-sm"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Saving to cloth_wf...</span>
                </>
              ) : (
                <>
                  <Save className="h-4 w-4" />
                  <span>Save Record</span>
                </>
              )}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
