import {
  getTodayLocalDateStr,
  isValidDateStr,
  type LocalPlanOverride,
} from '../../shared/workflowLogic';

const STORAGE_KEY = 'tna_cloth_wf_plan_overrides_v2';

export type PlanOverrideMap = Record<string, LocalPlanOverride>;

function normalizeDesignKey(designNo: string): string {
  return designNo.trim().toUpperCase();
}

export function loadPlanOverrideMap(): PlanOverrideMap {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return parsed as PlanOverrideMap;
  } catch {
    return {};
  }
}

export function savePlanOverrideMap(map: PlanOverrideMap): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota or private-browsing errors cleanly
  }
}

export function getDesignPlanOverride(
  map: PlanOverrideMap,
  designNo: string,
): LocalPlanOverride | undefined {
  return map[normalizeDesignKey(designNo)];
}

export function upsertDesignPlanOverride(
  map: PlanOverrideMap,
  designNo: string,
  planStartDate: string | undefined,
  targetTotalDays: number | null,
): PlanOverrideMap {
  const key = normalizeDesignKey(designNo);
  const existing = map[key];
  const safeStartDate =
    planStartDate && isValidDateStr(planStartDate)
      ? planStartDate
      : existing?.planStartDate && isValidDateStr(existing.planStartDate)
        ? existing.planStartDate
        : getTodayLocalDateStr();

  const next: PlanOverrideMap = {
    ...map,
    [key]: {
      planStartDate: safeStartDate,
      targetTotalDays,
    },
  };
  savePlanOverrideMap(next);
  return next;
}
