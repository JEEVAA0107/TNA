import type { CltWfInput } from '../../shared/cltWfSchema';
import type {
  ApiErrorResponse,
  ErpDesignActualsResponse,
  HealthApiResponse,
  IbpoListResponse,
  InsertSuccessResponse,
  ListRecordsResponse,
} from '../types';

export class ApiClientError extends Error {
  readonly status: number;
  readonly fieldErrors?: Record<string, string>;

  constructor(message: string, status: number, fieldErrors?: Record<string, string>) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.fieldErrors = fieldErrors;
  }
}

async function parseJsonSafe<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiClientError(
      `Server returned an unexpected response (HTTP ${response.status}).`,
      response.status,
    );
  }
}

export async function fetchHealthStatus(signal?: AbortSignal): Promise<HealthApiResponse> {
  const response = await fetch('/api/health', {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });

  if (!response.ok) {
    throw new ApiClientError('Unable to reach dashboard API server.', response.status);
  }

  return parseJsonSafe<HealthApiResponse>(response);
}

export async function fetchClothWfRecords(signal?: AbortSignal): Promise<ListRecordsResponse> {
  let response: Response;
  try {
    response = await fetch('/api/cloth-wf', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiClientError(
      'Network error: unable to fetch records from the backend API server.',
      0,
    );
  }

  const data = await parseJsonSafe<ListRecordsResponse | ApiErrorResponse>(response);
  if (!response.ok || !data.ok) {
    const errPayload = data as ApiErrorResponse;
    throw new ApiClientError(
      errPayload.error || `Failed to load records (HTTP ${response.status}).`,
      response.status,
    );
  }

  return data;
}

export async function fetchIbpoDesigns(
  query = '',
  signal?: AbortSignal,
): Promise<IbpoListResponse> {
  const qs = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
  let response: Response;
  try {
    response = await fetch(`/api/ibpo-designs${qs}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiClientError('Network error: unable to fetch IBPO designs from ERP.', 0);
  }

  const data = await parseJsonSafe<IbpoListResponse | ApiErrorResponse>(response);
  if (!response.ok || !data.ok) {
    const errPayload = data as ApiErrorResponse;
    throw new ApiClientError(
      errPayload.error || `Failed to load IBPO designs (HTTP ${response.status}).`,
      response.status,
    );
  }

  return data;
}

export async function fetchErpDesignActuals(
  designNo: string,
  signal?: AbortSignal,
): Promise<ErpDesignActualsResponse> {
  const qs = `?designNo=${encodeURIComponent(designNo.trim())}`;
  let response: Response;
  try {
    response = await fetch(`/api/erp-design-actuals${qs}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiClientError('Network error: unable to fetch design actual dates from ERP.', 0);
  }

  const data = await parseJsonSafe<ErpDesignActualsResponse | ApiErrorResponse>(response);
  if (!response.ok || !data.ok) {
    const errPayload = data as ApiErrorResponse;
    throw new ApiClientError(
      errPayload.error || `Failed to load design actuals (HTTP ${response.status}).`,
      response.status,
    );
  }

  return data;
}

export async function submitCltWfRecord(payload: CltWfInput): Promise<InsertSuccessResponse> {
  let response: Response;

  try {
    response = await fetch('/api/cloth-wf', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new ApiClientError(
      'Network error: unable to contact the backend API server. Verify the server is running.',
      0,
    );
  }

  const data = await parseJsonSafe<InsertSuccessResponse | ApiErrorResponse>(response);

  if (!response.ok || !data.ok) {
    const errPayload = data as ApiErrorResponse;
    throw new ApiClientError(
      errPayload.error || `Submission failed (HTTP ${response.status}).`,
      response.status,
      errPayload.fieldErrors,
    );
  }

  return data;
}
