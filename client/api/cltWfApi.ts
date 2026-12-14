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

export interface FetchQueryOptions {
  refresh?: boolean;
  signal?: AbortSignal;
}

export interface FetchClothWfOptions extends FetchQueryOptions {
  include?: 'base' | 'full';
}

const inFlightGetRequests = new Map<string, Promise<unknown>>();

function createAbortError(): DOMException {
  return new DOMException('The operation was aborted.', 'AbortError');
}

function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) {
    return promise;
  }
  if (signal.aborted) {
    return Promise.reject(createAbortError());
  }

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(createAbortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

function coalescedGetJson<T>(
  key: string,
  loader: () => Promise<T>,
  forceRefresh = false,
  signal?: AbortSignal,
): Promise<T> {
  if (!forceRefresh) {
    const existing = inFlightGetRequests.get(key) as Promise<T> | undefined;
    if (existing) {
      return raceWithAbort(existing, signal);
    }
  }

  const run = loader().finally(() => {
    if (inFlightGetRequests.get(key) === run) {
      inFlightGetRequests.delete(key);
    }
  });
  inFlightGetRequests.set(key, run);
  return raceWithAbort(run, signal);
}

export async function fetchHealthStatus(signal?: AbortSignal): Promise<HealthApiResponse> {
  return coalescedGetJson(
    'GET:/api/health',
    async () => {
      const response = await fetch('/api/health', {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });

      if (!response.ok) {
        throw new ApiClientError('Unable to reach dashboard API server.', response.status);
      }

      return parseJsonSafe<HealthApiResponse>(response);
    },
    false,
    signal,
  );
}

function resolveClothWfOptions(
  signalOrOptions?: AbortSignal | FetchClothWfOptions,
): FetchClothWfOptions {
  if (!signalOrOptions) {
    return {};
  }
  if (typeof AbortSignal !== 'undefined' && signalOrOptions instanceof AbortSignal) {
    return { signal: signalOrOptions };
  }
  return signalOrOptions as FetchClothWfOptions;
}

export async function fetchClothWfRecords(
  signalOrOptions?: AbortSignal | FetchClothWfOptions,
): Promise<ListRecordsResponse> {
  const { include = 'full', refresh = false, signal } = resolveClothWfOptions(signalOrOptions);
  const params = new URLSearchParams();
  if (include === 'base') {
    params.set('include', 'base');
  }
  if (refresh) {
    params.set('refresh', '1');
  }
  const qs = params.toString();
  const url = qs ? `/api/cloth-wf?${qs}` : '/api/cloth-wf';

  return coalescedGetJson(
    `GET:/api/cloth-wf:${include}`,
    async () => {
      let response: Response;
      try {
        response = await fetch(url, {
          method: 'GET',
          headers: { Accept: 'application/json' },
        });
      } catch {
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
    },
    refresh,
    signal,
  );
}

export function fetchClothWfBase(
  options: FetchQueryOptions = {},
): Promise<ListRecordsResponse> {
  return fetchClothWfRecords({
    include: 'base',
    refresh: options.refresh,
    signal: options.signal,
  });
}

export async function fetchIbpoDesigns(
  query = '',
  signalOrOptions?: AbortSignal | FetchQueryOptions,
): Promise<IbpoListResponse> {
  const opts: FetchQueryOptions =
    signalOrOptions && typeof AbortSignal !== 'undefined' && signalOrOptions instanceof AbortSignal
      ? { signal: signalOrOptions }
      : ((signalOrOptions as FetchQueryOptions | undefined) ?? {});

  const trimmed = query.trim();
  const params = new URLSearchParams();
  if (trimmed) {
    params.set('q', trimmed);
  }
  if (opts.refresh) {
    params.set('refresh', '1');
  }
  const qs = params.toString();
  const url = qs ? `/api/ibpo-designs?${qs}` : '/api/ibpo-designs';

  return coalescedGetJson(
    `GET:/api/ibpo-designs:${trimmed.toUpperCase()}`,
    async () => {
      let response: Response;
      try {
        response = await fetch(url, {
          method: 'GET',
          headers: { Accept: 'application/json' },
        });
      } catch {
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
    },
    Boolean(opts.refresh),
    opts.signal,
  );
}

export async function fetchErpDesignActuals(
  designNo: string,
  signalOrOptions?: AbortSignal | FetchQueryOptions,
): Promise<ErpDesignActualsResponse> {
  const opts: FetchQueryOptions =
    signalOrOptions && typeof AbortSignal !== 'undefined' && signalOrOptions instanceof AbortSignal
      ? { signal: signalOrOptions }
      : ((signalOrOptions as FetchQueryOptions | undefined) ?? {});

  const trimmed = designNo.trim();
  const params = new URLSearchParams({ designNo: trimmed });
  if (opts.refresh) {
    params.set('refresh', '1');
  }
  const url = `/api/erp-design-actuals?${params.toString()}`;

  return coalescedGetJson(
    `GET:/api/erp-design-actuals:${trimmed.toUpperCase()}`,
    async () => {
      let response: Response;
      try {
        response = await fetch(url, {
          method: 'GET',
          headers: { Accept: 'application/json' },
        });
      } catch {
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
    },
    Boolean(opts.refresh),
    opts.signal,
  );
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
