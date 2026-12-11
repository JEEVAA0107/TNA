import { z } from 'zod';

export const CLT_WF_ALLOWED_SCHEMA = 'dbo' as const;
export const CLT_WF_ALLOWED_TABLE = 'cloth_wf' as const;

export const CLT_WF_COLUMN_NAMES = [
  'DESIGNNO',
  'GREYYARN',
  'DYEDYARN',
  'WARPINGANDSIZING',
  'WEAVING',
  'GINSPECTION',
  'PROCESSING',
  'FINISHING',
  'INSPECTION',
  'DISPATCH',
] as const;

export type CltWfColumnName = (typeof CLT_WF_COLUMN_NAMES)[number];

export type CltWfStageColumnName = Exclude<CltWfColumnName, 'DESIGNNO'>;

export interface CltWfColumnMeta {
  readonly column: CltWfColumnName;
  readonly label: string;
  readonly kind: 'text' | 'integer';
  readonly sqlTypeLabel: string;
  readonly required: true;
  readonly placeholder: string;
  readonly description: string;
  readonly stepOrder: number;
}

export const CLT_WF_COLUMNS: readonly CltWfColumnMeta[] = [
  {
    column: 'DESIGNNO',
    label: 'Design No',
    kind: 'text',
    sqlTypeLabel: 'NVARCHAR(50)',
    required: true,
    placeholder: 'e.g. DES003',
    description: 'Unique design number identifier for this workflow entry.',
    stepOrder: 0,
  },
  {
    column: 'GREYYARN',
    label: 'Grey Yarn / Grey Fabric',
    kind: 'integer',
    sqlTypeLabel: 'INT',
    required: true,
    placeholder: 'e.g. 100',
    description: 'Grey yarn / grey fabric stage value / TNA days.',
    stepOrder: 1,
  },
  {
    column: 'DYEDYARN',
    label: 'Dyed Yarn',
    kind: 'integer',
    sqlTypeLabel: 'INT',
    required: true,
    placeholder: 'e.g. 80',
    description: 'Dyed yarn stage value / TNA days.',
    stepOrder: 2,
  },
  {
    column: 'WARPINGANDSIZING',
    label: 'Warping & Sizing',
    kind: 'integer',
    sqlTypeLabel: 'INT',
    required: true,
    placeholder: 'e.g. 75',
    description: 'Warping and sizing stage value / TNA days.',
    stepOrder: 3,
  },
  {
    column: 'WEAVING',
    label: 'Weaving',
    kind: 'integer',
    sqlTypeLabel: 'INT',
    required: true,
    placeholder: 'e.g. 70',
    description: 'Weaving stage value / TNA days.',
    stepOrder: 4,
  },
  {
    column: 'GINSPECTION',
    label: 'Greigh Inspection',
    kind: 'integer',
    sqlTypeLabel: 'INT',
    required: true,
    placeholder: 'e.g. 68',
    description: 'Greigh inspection stage value / TNA days.',
    stepOrder: 5,
  },
  {
    column: 'PROCESSING',
    label: 'Processing',
    kind: 'integer',
    sqlTypeLabel: 'INT',
    required: true,
    placeholder: 'e.g. 65',
    description: 'Fabric processing stage value / TNA days.',
    stepOrder: 6,
  },
  {
    column: 'FINISHING',
    label: 'Finishing',
    kind: 'integer',
    sqlTypeLabel: 'INT',
    required: true,
    placeholder: 'e.g. 60',
    description: 'Finishing stage value / TNA days.',
    stepOrder: 7,
  },
  {
    column: 'INSPECTION',
    label: 'Inspection',
    kind: 'integer',
    sqlTypeLabel: 'INT',
    required: true,
    placeholder: 'e.g. 55',
    description: 'Quality inspection stage value / TNA days.',
    stepOrder: 8,
  },
  {
    column: 'DISPATCH',
    label: 'Dispatch',
    kind: 'integer',
    sqlTypeLabel: 'INT',
    required: true,
    placeholder: 'e.g. 50',
    description: 'Dispatch stage value / TNA days.',
    stepOrder: 9,
  },
] as const;

export const CLT_WF_STAGE_COLUMNS: readonly CltWfColumnMeta[] = CLT_WF_COLUMNS.filter(
  (col) => col.column !== 'DESIGNNO',
);

export const DESIGNNO_MAX_LENGTH = 50;
const MAX_SQL_INT = 2_147_483_647;
const CONTROL_CHAR_REGEX = /[\x00-\x1F\x7F]/;

function nonNegativeIntField(label: string) {
  return z.preprocess(
    (raw) => {
      if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (trimmed === '') {
          return undefined;
        }
        if (!/^\d+$/.test(trimmed)) {
          return Number.NaN;
        }
        return Number(trimmed);
      }
      return raw;
    },
    z
      .number({
        required_error: `${label} is required`,
        invalid_type_error: `${label} must be a whole number`,
      })
      .int(`${label} must be a whole number`)
      .min(0, `${label} must be 0 or greater`)
      .max(MAX_SQL_INT, `${label} exceeds SQL INT range`),
  );
}

export const cltWfPayloadSchema = z
  .object({
    DESIGNNO: z
      .string({
        required_error: 'Design No is required',
        invalid_type_error: 'Design No must be text',
      })
      .transform((val) => val.trim())
      .refine((val) => val.length >= 1, 'Design No is required')
      .refine((val) => val.length <= DESIGNNO_MAX_LENGTH, `Design No must be ${DESIGNNO_MAX_LENGTH} characters or fewer`)
      .refine((val) => !CONTROL_CHAR_REGEX.test(val), 'Design No contains invalid control characters'),
    GREYYARN: nonNegativeIntField('Grey Yarn / Grey Fabric'),
    DYEDYARN: nonNegativeIntField('Dyed Yarn'),
    WARPINGANDSIZING: nonNegativeIntField('Warping & Sizing'),
    WEAVING: nonNegativeIntField('Weaving'),
    GINSPECTION: nonNegativeIntField('Greigh Inspection'),
    PROCESSING: nonNegativeIntField('Processing'),
    FINISHING: nonNegativeIntField('Finishing'),
    INSPECTION: nonNegativeIntField('Inspection'),
    DISPATCH: nonNegativeIntField('Dispatch'),
  })
  .strict();

export type CltWfInput = z.infer<typeof cltWfPayloadSchema>;
