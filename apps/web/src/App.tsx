import { useEffect, useRef, useState } from 'react';
import type { PairAccessMode } from '@pocket-agent/shared';
import { getCurrentBaseEndpoint } from './auth/auth-client.js';
import { parsePairHash } from './components/qr-parser.js';
import { FileViewerSheet } from './components/file-viewer/FileViewerSheet.js';
import { ConsolePage } from './pages/ConsolePage.js';
import { HostsPage } from './pages/HostsPage.js';
import { InboxPage } from './pages/InboxPage.js';
import { PairPage } from './pages/PairPage.js';
import { SettingsPage } from './pages/SettingsPage.js';
import { ConsoleProvider, useConsoleStore } from './stores/console-store.js';
import { FileViewerProvider } from './stores/file-viewer-store.js';

type AppPage = 'hosts' | 'inbox' | 'console' | 'settings';

function AppShell() {
  const {
    hosts,
    paired,
    pairDevice,
    selectHost,
    connectSocket,
    disconnectSocket,
    selectAgent,
    observeSession,
    resumeSession,
    clearObservedSession,
    openDraftSession,
    clearDraftSession,
    bootstrapDraftSession,
    setConsoleOpen,
    probeFiles,
    readFile,
  } = useConsoleStore();

  const [page, setPage] = useState<AppPage>('inbox');
  const [settingsReturnTo, setSettingsReturnTo] = useState<'hosts' | 'inbox' | 'console'>('inbox');
  const [showPairDone, setShowPairDone] = useState(false);
  const [forcePair, setForcePair] = useState(
    () => typeof window !== 'undefined' && parsePairHash(window.location.hash) !== null,
  );
  const [pairDraft, setPairDraft] = useState<{
    endpoint: string;
    mode?: PairAccessMode;
    label?: string;
    canCancel: boolean;
  } | null>(null);
  const initialRouteResolvedRef = useRef(false);

  // On initial boot: multi-host (>=2 computers) opens HostsPage front screen; single-host stays directly in Inbox
  useEffect(() => {
    if (initialRouteResolvedRef.current || paired === null) return;
    initialRouteResolvedRef.current = true;
    if (hosts.length > 1 && !forcePair) {
      setPage('hosts');
    }
  }, [forcePair, hosts.length, paired]);

  useEffect(() => {
    const onHashChange = () => {
      const hashParsed = parsePairHash(window.location.hash);
      if (hashParsed) {
        disconnectSocket();
        setShowPairDone(false);
        setPairDraft({
          endpoint: getCurrentBaseEndpoint(),
          mode: hashParsed.mode,
          canCancel: hosts.some((h) => h.paired),
        });
        setForcePair(true);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [disconnectSocket, hosts]);

  useEffect(() => {
    setConsoleOpen(page === 'console');
  }, [page, setConsoleOpen]);

  const defaultEndpoint = getCurrentBaseEndpoint();
  const hasAnyPairedHost = hosts.some((h) => h.paired);

  const openAddHostPair = (opts?: { endpoint?: string; mode?: PairAccessMode; label?: string }) => {
    setShowPairDone(false);
    setPairDraft({
      endpoint: opts?.endpoint ?? defaultEndpoint,
      mode: opts?.mode,
      label: opts?.label,
      canCancel: hasAnyPairedHost || hosts.length > 1,
    });
    setForcePair(true);
  };

  const renderContent = () => {
    if (paired === null && hosts.every((h) => h.paired === null)) {
      return (
        <div className="flex-1 flex items-center justify-center text-sm text-[#94a3b8]">
          正在检查本地密钥...
        </div>
      );
    }

    const mustPairFirstHost = !forcePair && !showPairDone && !hasAnyPairedHost && hosts.length <= 1 && paired === false;
    if (mustPairFirstHost || showPairDone || forcePair) {
      return (
        <PairPage
          initialEndpoint={pairDraft?.endpoint ?? defaultEndpoint}
          initialMode={pairDraft?.mode}
          initialLabel={pairDraft?.label}
          canCancel={Boolean(pairDraft?.canCancel && !showPairDone)}
          onCancel={() => {
            setForcePair(false);
            setPairDraft(null);
            if (hosts.length > 1) setPage('hosts');
          }}
          onPair={async (params) => {
            const res = await pairDevice(params);
            setShowPairDone(true);
            return res;
          }}
          onEnterConsole={() => {
            setForcePair(false);
            setShowPairDone(false);
            setPairDraft(null);
            setPage('inbox');
            connectSocket();
          }}
        />
      );
    }

    if (page === 'hosts') {
      return (
        <HostsPage
          onOpenHost={(hostId) => {
            selectHost(hostId);
            clearObservedSession();
            setPage('inbox');
          }}
          onAddHost={() => openAddHostPair()}
          onPairHost={(hostId) => {
            const target = hosts.find((h) => h.host.hostId === hostId);
            selectHost(hostId);
            openAddHostPair(
              target
                ? {
                    endpoint: target.host.endpoint,
                    mode: target.host.mode,
                    label: target.host.label,
                  }
                : undefined,
            );
          }}
        />
      );
    }

    if (page === 'settings') {
      return (
        <SettingsPage
          onBack={() => setPage(settingsReturnTo)}
          onAddHost={() => openAddHostPair()}
          onOpenHosts={() => setPage('hosts')}
        />
      );
    }

    if (page === 'inbox') {
      return (
        <InboxPage
          onBackToHosts={() => setPage('hosts')}
          onOpenAgent={(agentId) => {
            clearObservedSession();
            clearDraftSession();
            selectAgent(agentId);
            setPage('console');
          }}
          onStartDraft={(toolId, cwd, initialPrompt) => {
            clearObservedSession();
            openDraftSession(toolId, cwd);
            setPage('console');
            if (initialPrompt?.trim()) {
              void bootstrapDraftSession(initialPrompt.trim());
            }
          }}
          onObserveSession={(provider, sessionId) => {
            clearDraftSession();
            observeSession(provider, sessionId);
            setPage('console');
          }}
          onResumeSession={(provider, sessionId) => {
            clearDraftSession();
            void resumeSession(provider, sessionId);
            setPage('console');
          }}
          onOpenSettings={() => {
            setSettingsReturnTo('inbox');
            setPage('settings');
          }}
        />
      );
    }

    return (
      <ConsolePage
        onBackToInbox={() => setPage('inbox')}
        onOpenSettings={() => {
          setSettingsReturnTo('console');
          setPage('settings');
        }}
      />
    );
  };

  return (
    <FileViewerProvider probeFiles={probeFiles} readFile={readFile}>
      <div className="min-h-dvh w-full bg-[radial-gradient(circle_at_20%_20%,#111827_0%,#06080d_70%)] flex items-center justify-center md:p-4">
        <main className="w-full h-dvh md:w-full md:max-w-[960px] lg:max-w-[1120px] md:h-[90dvh] md:max-h-[920px] bg-[#0b0e14] md:rounded-[24px] md:border md:border-[#1e2533] md:shadow-[0_32px_80px_rgba(0,0,0,0.72),0_0_0_1px_rgba(255,255,255,0.06)] overflow-hidden flex flex-col">
          {renderContent()}
        </main>
        <FileViewerSheet />
      </div>
    </FileViewerProvider>
  );
}

export function App() {
  return (
    <ConsoleProvider>
      <AppShell />
    </ConsoleProvider>
  );
}

export default App;
