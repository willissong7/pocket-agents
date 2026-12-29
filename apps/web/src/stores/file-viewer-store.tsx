import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import type {
  FileProbeAck,
  FileProbeCandidate,
  FileProbeResultItem,
  FileProbeSource,
  FileReadAck,
  FileReadPayload,
  FileReadRequest,
  FileSessionContext,
} from '@pocket-agent/shared';

export interface FileViewerHistoryEntry {
  id: string;
  sessionContext: FileSessionContext;
  rawRef: string;
  source: FileProbeSource;
  baseFilePath?: string;
  loading: boolean;
  loadingMore?: boolean;
  file?: FileReadPayload;
  error?: {
    status: FileReadAck['status'];
    reason: string;
    suggestedAllowDir?: string;
    resolvedPath?: string;
  };
}

export interface OpenFileParams {
  sessionContext: FileSessionContext;
  rawRef: string;
  source: FileProbeSource;
  baseFilePath?: string;
  cachedProbe?: FileProbeResultItem;
}

export interface FileViewerContextValue {
  probeVersion: number;
  history: FileViewerHistoryEntry[];
  activeEntry: FileViewerHistoryEntry | null;
  getCachedProbe: (
    ctx: FileSessionContext,
    rawRef: string,
    baseFilePath?: string,
  ) => FileProbeResultItem | undefined;
  probeBatch: (
    ctx: FileSessionContext,
    candidates: FileProbeCandidate[],
  ) => Promise<void>;
  openFile: (params: OpenFileParams) => void;
  closeViewer: () => void;
  popHistory: () => void;
  recheckCurrent: () => Promise<void>;
  loadNextChunk: () => Promise<void>;
  readFile: (payload: FileReadRequest) => Promise<FileReadAck>;
}

const MAX_PROBE_CACHE = 400;

export function formatSessionContextKey(ctx: FileSessionContext): string {
  return ctx.kind === 'agent'
    ? `agent:${ctx.agentId}`
    : `ext:${ctx.provider}:${ctx.sessionId}`;
}

export function buildProbeCacheKey(
  ctx: FileSessionContext,
  rawRef: string,
  baseFilePath?: string,
): string {
  return `${formatSessionContextKey(ctx)}::${baseFilePath ?? ''}::${rawRef}`;
}

const FileViewerContext = createContext<FileViewerContextValue | null>(null);

export function FileViewerProvider({
  children,
  probeFiles,
  readFile,
}: {
  children: React.ReactNode;
  probeFiles: (payload: {
    sessionContext: FileSessionContext;
    candidates: FileProbeCandidate[];
  }) => Promise<FileProbeAck>;
  readFile: (payload: FileReadRequest) => Promise<FileReadAck>;
}) {
  const probeCacheRef = useRef<Map<string, FileProbeResultItem>>(new Map());
  const inFlightKeysRef = useRef<Set<string>>(new Set());
  const [probeVersion, setProbeVersion] = useState(0);
  const [history, setHistory] = useState<FileViewerHistoryEntry[]>([]);
  const entryCounterRef = useRef(0);

  const setCachedProbe = useCallback((key: string, item: FileProbeResultItem) => {
    const cache = probeCacheRef.current;
    if (cache.has(key)) {
      cache.delete(key);
    } else if (cache.size >= MAX_PROBE_CACHE) {
      const oldest = cache.keys().next().value;
      if (oldest) cache.delete(oldest);
    }
    cache.set(key, item);
  }, []);

  const getCachedProbe = useCallback(
    (ctx: FileSessionContext, rawRef: string, baseFilePath?: string) => {
      return probeCacheRef.current.get(buildProbeCacheKey(ctx, rawRef, baseFilePath));
    },
    [],
  );

  const probeBatch = useCallback(
    async (ctx: FileSessionContext, candidates: FileProbeCandidate[]) => {
      const missing: FileProbeCandidate[] = [];
      for (const c of candidates) {
        const key = buildProbeCacheKey(ctx, c.rawRef, c.baseFilePath);
        if (!probeCacheRef.current.has(key) && !inFlightKeysRef.current.has(key)) {
          missing.push(c);
          inFlightKeysRef.current.add(key);
        }
      }
      if (missing.length === 0) return;

      try {
        const ack = await probeFiles({
          sessionContext: ctx,
          candidates: missing.slice(0, 40),
        });
        if (ack.ok && ack.results.length > 0) {
          for (const res of ack.results) {
            const match = missing.find((m) => m.rawRef === res.rawRef);
            const key = buildProbeCacheKey(ctx, res.rawRef, match?.baseFilePath);
            setCachedProbe(key, res);
          }
          setProbeVersion((v) => v + 1);
        }
      } finally {
        for (const c of missing) {
          inFlightKeysRef.current.delete(buildProbeCacheKey(ctx, c.rawRef, c.baseFilePath));
        }
      }
    },
    [probeFiles, setCachedProbe],
  );

  const fetchIntoEntry = useCallback(
    async (entryId: string, params: OpenFileParams) => {
      const res = await readFile({
        sessionContext: params.sessionContext,
        rawRef: params.rawRef,
        baseFilePath: params.baseFilePath,
        mode: 'auto',
        byteOffset: 0,
        maxBytes: 262_144,
      });

      const cacheKey = buildProbeCacheKey(
        params.sessionContext,
        params.rawRef,
        params.baseFilePath,
      );

      if (res.ok && res.file) {
        setCachedProbe(cacheKey, {
          rawRef: params.rawRef,
          status: 'ok',
          fileName: res.file.fileName,
          resolvedPath: res.file.resolvedPath,
          viewerKind: res.file.viewerKind,
          language: res.file.language,
          sizeBytes: res.file.sizeBytes,
          lineStart: res.file.lineStart,
          lineEnd: res.file.lineEnd,
        });
        setProbeVersion((v) => v + 1);

        setHistory((prev) =>
          prev.map((item) =>
            item.id === entryId
              ? { ...item, loading: false, file: res.file, error: undefined }
              : item,
          ),
        );
        return;
      }

      if (res.status !== 'read_error') {
        setCachedProbe(cacheKey, {
          rawRef: params.rawRef,
          status: res.status,
          suggestedAllowDir: res.suggestedAllowDir,
          reason: res.reason,
        });
        setProbeVersion((v) => v + 1);
      }

      setHistory((prev) =>
        prev.map((item) =>
          item.id === entryId
            ? {
                ...item,
                loading: false,
                error: {
                  status: res.status,
                  reason: res.reason ?? '无法读取目标文件',
                  suggestedAllowDir: res.suggestedAllowDir,
                },
              }
            : item,
        ),
      );
    },
    [readFile, setCachedProbe],
  );

  const openFile = useCallback(
    (params: OpenFileParams) => {
      entryCounterRef.current += 1;
      const entryId = `fv_${entryCounterRef.current}`;
      const cached =
        params.cachedProbe ??
        getCachedProbe(params.sessionContext, params.rawRef, params.baseFilePath);

      if (
        cached &&
        cached.status !== 'ok' &&
        params.source !== 'inline_code'
      ) {
        const errorEntry: FileViewerHistoryEntry = {
          id: entryId,
          sessionContext: params.sessionContext,
          rawRef: params.rawRef,
          source: params.source,
          baseFilePath: params.baseFilePath,
          loading: false,
          error: {
            status: cached.status,
            reason: cached.reason ?? '目标文件当前不可读取',
            suggestedAllowDir: cached.suggestedAllowDir,
            resolvedPath: cached.resolvedPath,
          },
        };
        setHistory((prev) => [...prev, errorEntry]);
        return;
      }

      const loadingEntry: FileViewerHistoryEntry = {
        id: entryId,
        sessionContext: params.sessionContext,
        rawRef: params.rawRef,
        source: params.source,
        baseFilePath: params.baseFilePath,
        loading: true,
      };
      setHistory((prev) => [...prev, loadingEntry]);
      void fetchIntoEntry(entryId, params);
    },
    [fetchIntoEntry, getCachedProbe],
  );

  const closeViewer = useCallback(() => {
    setHistory([]);
  }, []);

  const popHistory = useCallback(() => {
    setHistory((prev) => (prev.length > 1 ? prev.slice(0, -1) : []));
  }, []);

  const recheckCurrent = useCallback(async () => {
    const current = history[history.length - 1];
    if (!current) return;
    const key = buildProbeCacheKey(
      current.sessionContext,
      current.rawRef,
      current.baseFilePath,
    );
    probeCacheRef.current.delete(key);
    setProbeVersion((v) => v + 1);
    setHistory((prev) =>
      prev.map((item) =>
        item.id === current.id ? { ...item, loading: true, error: undefined } : item,
      ),
    );
    await fetchIntoEntry(current.id, {
      sessionContext: current.sessionContext,
      rawRef: current.rawRef,
      source: current.source,
      baseFilePath: current.baseFilePath,
    });
  }, [fetchIntoEntry, history]);

  const loadNextChunk = useCallback(async () => {
    const current = history[history.length - 1];
    if (!current?.file?.hasMore || current.file.nextByteOffset === undefined) return;
    const nextOffset = current.file.nextByteOffset;

    setHistory((prev) =>
      prev.map((item) => (item.id === current.id ? { ...item, loadingMore: true } : item)),
    );

    const res = await readFile({
      sessionContext: current.sessionContext,
      rawRef: current.rawRef,
      baseFilePath: current.baseFilePath,
      mode: 'chunk',
      byteOffset: nextOffset,
      maxBytes: 262_144,
    });

    setHistory((prev) =>
      prev.map((item) => {
        if (item.id !== current.id) return item;
        if (!res.ok || !res.file || !item.file) {
          return { ...item, loadingMore: false };
        }
        return {
          ...item,
          loadingMore: false,
          file: {
            ...res.file,
            startLineNumber: item.file.startLineNumber,
            textContent:
              item.file.textContent !== undefined && res.file.textContent !== undefined
                ? `${item.file.textContent}${res.file.textContent}`
                : item.file.textContent,
          },
        };
      }),
    );
  }, [history, readFile]);

  const activeEntry = history[history.length - 1] ?? null;

  return (
    <FileViewerContext.Provider
      value={{
        probeVersion,
        history,
        activeEntry,
        getCachedProbe,
        probeBatch,
        openFile,
        closeViewer,
        popHistory,
        recheckCurrent,
        loadNextChunk,
        readFile,
      }}
    >
      {children}
    </FileViewerContext.Provider>
  );
}

export function useOptionalFileViewer(): FileViewerContextValue | null {
  return useContext(FileViewerContext);
}
