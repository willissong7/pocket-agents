import { useEffect } from 'react';
import type { FileProbeResultItem, FileSessionContext } from '@pocket-agent/shared';
import { extractCandidateFileRefs } from '../lib/file-link-detector.js';
import { useOptionalFileViewer } from '../stores/file-viewer-store.js';

export function useFileProbe(
  content: string,
  fileContext: FileSessionContext | undefined,
  baseFilePath: string | undefined,
  isTyping: boolean,
): (rawRef: string) => FileProbeResultItem | undefined {
  const viewer = useOptionalFileViewer();

  useEffect(() => {
    if (!viewer || !fileContext || isTyping || !content) return;
    const candidates = extractCandidateFileRefs(content, baseFilePath);
    if (candidates.length === 0) return;

    const timer = window.setTimeout(() => {
      void viewer.probeBatch(fileContext, candidates);
    }, 220);

    return () => {
      window.clearTimeout(timer);
    };
  }, [viewer, fileContext, baseFilePath, isTyping, content]);

  return (rawRef: string) => {
    if (!viewer || !fileContext) return undefined;
    // Reference probeVersion so consumers re-read cached statuses once probeBatch completes
    void viewer.probeVersion;
    return viewer.getCachedProbe(fileContext, rawRef, baseFilePath);
  };
}
