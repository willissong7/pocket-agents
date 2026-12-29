import { z } from 'zod';
import { EXTERNAL_PROVIDERS } from './agent.js';

export const fileSessionContextSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('agent'),
    agentId: z.string().min(1).max(128),
  }),
  z.object({
    kind: z.literal('external'),
    provider: z.enum(EXTERNAL_PROVIDERS),
    sessionId: z.string().min(1).max(256),
  }),
]);

export type FileSessionContext = z.infer<typeof fileSessionContextSchema>;

export const FILE_PROBE_STATUSES = [
  'ok',
  'not_found',
  'not_a_file',
  'outside_whitelist',
  'sensitive_blocked',
  'too_large',
  'invalid_path',
] as const;

export type FileProbeStatus = (typeof FILE_PROBE_STATUSES)[number];

export const FILE_VIEWER_KINDS = [
  'markdown',
  'html',
  'code',
  'text',
  'image',
  'svg',
  'pdf',
  'binary',
] as const;

export type FileViewerKind = (typeof FILE_VIEWER_KINDS)[number];

export const FILE_PROBE_SOURCES = ['explicit_uri', 'markdown_link', 'inline_code'] as const;
export type FileProbeSource = (typeof FILE_PROBE_SOURCES)[number];

export const fileProbeCandidateSchema = z.object({
  rawRef: z.string().min(1).max(1024),
  source: z.enum(FILE_PROBE_SOURCES),
  baseFilePath: z.string().max(1024).optional(),
});

export type FileProbeCandidate = z.infer<typeof fileProbeCandidateSchema>;

export const fileProbeRequestSchema = z.object({
  sessionContext: fileSessionContextSchema,
  candidates: z.array(fileProbeCandidateSchema).max(40),
});

export type FileProbeRequest = z.infer<typeof fileProbeRequestSchema>;

export interface FileProbeResultItem {
  rawRef: string;
  status: FileProbeStatus;
  fileName?: string;
  resolvedPath?: string;
  viewerKind?: FileViewerKind;
  language?: string;
  sizeBytes?: number;
  lineStart?: number;
  lineEnd?: number;
  suggestedAllowDir?: string;
  reason?: string;
}

export interface FileProbeAck {
  ok: boolean;
  results: FileProbeResultItem[];
  error?: string;
}

export const fileReadRequestSchema = z.object({
  sessionContext: fileSessionContextSchema,
  rawRef: z.string().min(1).max(1024),
  baseFilePath: z.string().max(1024).optional(),
  mode: z.enum(['auto', 'window', 'chunk']).default('auto'),
  targetLine: z.number().int().min(1).optional(),
  byteOffset: z.number().int().min(0).default(0),
  maxBytes: z.number().int().min(1024).max(524_288).default(262_144),
});

export type FileReadRequest = z.infer<typeof fileReadRequestSchema>;

export interface FileReadPayload {
  resolvedPath: string;
  fileName: string;
  extension: string;
  viewerKind: FileViewerKind;
  language?: string;
  mimeType: string;
  sizeBytes: number;
  mtimeMs: number;
  lineStart?: number;
  lineEnd?: number;
  textContent?: string;
  startLineNumber?: number;
  totalLinesEstimate?: number;
  base64Content?: string;
  byteOffset: number;
  chunkBytes: number;
  hasMore: boolean;
  nextByteOffset?: number;
  truncated?: boolean;
}

export interface FileReadAck {
  ok: boolean;
  status: FileProbeStatus | 'read_error';
  reason?: string;
  suggestedAllowDir?: string;
  file?: FileReadPayload;
}
