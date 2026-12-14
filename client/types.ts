import type { CltWfInput, CltWfStageColumnName } from '../shared/cltWfSchema';
import type {
  EnrichedClothWfRecord,
  ErpDesignInfo,
  StageActualData,
} from '../shared/workflowLogic';

export interface TargetMetadata {
  database: string;
  erpDatabase: string;
  schema: string;
  table: string;
  mode: 'SELECT_AND_INSERT' | 'INSERT_ONLY';
  configured: boolean;
}

export interface HealthApiResponse {
  ok: boolean;
  service: string;
  target: TargetMetadata;
}

export interface ListRecordsResponse {
  ok: true;
  mode?: 'base' | 'full';
  count: number;
  records: CltWfInput[];
  items?: EnrichedClothWfRecord[];
}

export interface IbpoListResponse {
  ok: true;
  count: number;
  designs: ErpDesignInfo[];
}

export interface ErpDesignActualsResponse {
  ok: true;
  designNo: string;
  ibpoNo: string | null;
  orderDate: string | null;
  targetDate: string | null;
  targetTotalDays: number | null;
  stageActuals: Partial<Record<CltWfStageColumnName, StageActualData>>;
}

export interface InsertSuccessResponse {
  ok: true;
  message: string;
  rowsAffected: number;
  insertedAt: string;
  record: CltWfInput;
}

export interface ApiErrorResponse {
  ok: false;
  error: string;
  fieldErrors?: Record<string, string>;
}

export interface NotificationItem {
  id: string;
  variant: 'success' | 'error';
  title: string;
  message: string;
}
