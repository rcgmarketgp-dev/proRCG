import type { ColumnDef, Language } from '../types';
import type { InlineImagePayload } from '../utils/imageTools';

export interface CaptionSource {
  title: string;
  url: string;
}

export interface GenerateMachineCaptionRequest {
  lang: Language;
  machineTitle: string;
  machineId: string;
  statusLabel: string;
  hidePrice: boolean;
  template?: string;
  values: Record<string, string | number | boolean>;
  selectedSpecs: Array<{ label: string; value: string }>;
  notes: string[];
  images?: InlineImagePayload[];
  company: {
    name?: string;
    phone?: string;
    address?: string;
    website?: string;
  };
}

export interface GenerateMachineCaptionResponse {
  caption: string;
  emailSubject: string;
  sources: CaptionSource[];
}

export interface AnalyzeMachineSpecsRequest {
  lang: Language;
  currentValues: Record<string, string | number | boolean>;
  columns: ColumnDef[];
  images?: InlineImagePayload[];
}

export interface AnalyzeMachineSpecsResponse {
  suggestedValues: Record<string, string | number | boolean>;
  fieldReasons: Record<string, string>;
  summary: string;
  sources: CaptionSource[];
}

export interface GenerateInspectionNoteResponse {
  note: string;
  sources: CaptionSource[];
}

export async function generateMachineCaption(
  payload: GenerateMachineCaptionRequest
): Promise<GenerateMachineCaptionResponse> {
  const res = await fetch('/api/machine-caption', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const data = (await res.json().catch(() => ({}))) as {
    caption?: string;
    emailSubject?: string;
    sources?: CaptionSource[];
    error?: string;
  };

  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }

  return {
    caption: data.caption || '',
    emailSubject: data.emailSubject || payload.machineTitle,
    sources: Array.isArray(data.sources) ? data.sources : [],
  };
}

export async function analyzeMachineSpecs(
  payload: AnalyzeMachineSpecsRequest
): Promise<AnalyzeMachineSpecsResponse> {
  const res = await fetch('/api/machine-analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      lang: payload.lang,
      mode: 'fill_specs',
      currentValues: payload.currentValues,
      columns: payload.columns.map((c) => ({
        key: c.key,
        labelFa: c.labelFa,
        labelEn: c.labelEn,
        type: c.type,
        options: c.options,
      })),
      images: payload.images || [],
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    suggestedValues?: Record<string, string | number | boolean>;
    fieldReasons?: Record<string, string>;
    summary?: string;
    sources?: CaptionSource[];
    error?: string;
  };

  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }

  return {
    suggestedValues: data.suggestedValues || {},
    fieldReasons: data.fieldReasons || {},
    summary: data.summary || '',
    sources: Array.isArray(data.sources) ? data.sources : [],
  };
}

export async function generateInspectionNote(payload: {
  lang: Language;
  currentValues: Record<string, string | number | boolean>;
  notes: string[];
  images?: InlineImagePayload[];
}): Promise<GenerateInspectionNoteResponse> {
  const res = await fetch('/api/machine-analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      lang: payload.lang,
      mode: 'inspection_note',
      currentValues: payload.currentValues,
      notes: payload.notes,
      images: payload.images || [],
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    note?: string;
    sources?: CaptionSource[];
    error?: string;
  };

  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }

  return {
    note: data.note || '',
    sources: Array.isArray(data.sources) ? data.sources : [],
  };
}
