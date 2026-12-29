import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AgentControlPayload,
  ExternalSessionProvider,
  FileProbeRequest,
  FileReadRequest,
} from '@pocket-agent/shared';
import { getCurrentBaseEndpoint, type DeviceBinding } from '../auth/auth-client.js';
import {
  getActiveHostId,
  loadHostRegistry,
  removeHostEntry,
  renameHostEntry,
  setActiveHostId,
  upsertHostEntry,
  type HostEntry,
} from '../auth/host-registry.js';
import { parsePairHash } from '../components/qr-parser.js';
import { buildHostSummary, HostRuntimeController } from './host-runtime.js';
import type {
  CollapsedGroupsMap,
  ConsoleContextValue,
  GrainPourEvent,
  GrainPourListener,
  InboxViewMode,
  PairDeviceParams,
  TerminalListener,
} from './console-types.js';

export type {
  CardEntry,
  DraftSessionState,
  GrainPourEvent,
  GrainPourListener,
  HostSummary,
  PairDeviceParams,
  SyncNotice,
  TerminalListener,
  UnreadLevel,
} from './console-types.js';

const GRAIN_EFFECT_STORAGE_KEY = 'pocket-agent:grain-effect';

function loadInitialGrainEffect(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return true;
    const saved = window.localStorage.getItem(GRAIN_EFFECT_STORAGE_KEY);
    return saved === null ? true : saved !== '0';
  } catch {
    return true;
  }
}

const ConsoleContext = createContext<ConsoleContextValue | null>(null);

export function ConsoleProvider({ children }: { children: React.ReactNode }) {
  const [, setVersion] = useState(0);
  const bumpVersion = useCallback(() => setVersion((v) => v + 1), []);

  const [inboxViewMode, setInboxViewMode] = useState<InboxViewMode>('status');
  const [collapsedGroupsByMode, setCollapsedGroupsByMode] = useState<CollapsedGroupsMap>({
    status: { history: true },
    project: {},
    client: {},
  });
  const [inboxShowSubagents, setInboxShowSubagents] = useState(false);
  const [inboxQuery, setInboxQuery] = useState('');
  const [grainEffectEnabled, setGrainEffectEnabledState] = useState<boolean>(loadInitialGrainEffect);

  const setGrainEffectEnabled = useCallback((enabled: boolean) => {
    setGrainEffectEnabledState(enabled);
    try {
      window.localStorage?.setItem(GRAIN_EFFECT_STORAGE_KEY, enabled ? '1' : '0');
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const controllersRef = useRef<Map<string, HostRuntimeController>>(new Map());
  const hostOrderRef = useRef<string[]>([]);
  const activeHostIdRef = useRef<string>('');
  const consoleOpenRef = useRef(false);
  const termListenersRef = useRef<Set<TerminalListener>>(new Set());
  const grainListenersRef = useRef<Set<GrainPourListener>>(new Set());
  const grainThrottleRef = useRef<Record<string, number>>({});
  const grainSeqRef = useRef(0);
  const grainEnabledRef = useRef(grainEffectEnabled);
  grainEnabledRef.current = grainEffectEnabled;

  const getViewingKeyForHost = useCallback((hostId: string): string | null => {
    if (!consoleOpenRef.current || activeHostIdRef.current !== hostId) return null;
    const ctrl = controllersRef.current.get(hostId);
    if (!ctrl) return null;
    if (ctrl.observedTarget) {
      return `ext:${ctrl.observedTarget.provider}:${ctrl.observedTarget.sessionId}`;
    }
    if (ctrl.state.selectedAgentId) {
      return `managed:${ctrl.state.selectedAgentId}`;
    }
    return null;
  }, []);

  const emitGrainPour = useCallback(
    (
      hostId: string,
      agentId: string,
      text: string | undefined,
      tone: GrainPourEvent['tone'],
      sessionKey?: string,
    ) => {
      if (hostId !== activeHostIdRef.current) return;
      if (!grainEnabledRef.current || !text?.trim()) return;
      const now = Date.now();
      const throttleKey = `${hostId}:${sessionKey ?? `${agentId}:${tone}`}`;
      if (now - (grainThrottleRef.current[throttleKey] ?? 0) < 120) return;
      grainThrottleRef.current[throttleKey] = now;
      grainSeqRef.current += 1;
      const ev: GrainPourEvent = {
        id: grainSeqRef.current,
        agentId,
        text: text.replace(/\s+/g, ' ').trim().slice(0, 240),
        tone,
      };
      for (const listener of grainListenersRef.current) {
        listener(ev);
      }
    },
    [],
  );

  const notifyTerminal = useCallback(
    (hostId: string, agentId: string, mode: 'reset' | 'append', data: string) => {
      if (hostId !== activeHostIdRef.current) return;
      for (const listener of termListenersRef.current) {
        listener(agentId, mode, data);
      }
    },
    [],
  );

  const createController = useCallback(
    (host: HostEntry): HostRuntimeController =>
      new HostRuntimeController(host, {
        onStateChange: bumpVersion,
        getViewingKeyForHost,
        onTerminal: notifyTerminal,
        onGrainPour: emitGrainPour,
      }),
    [bumpVersion, emitGrainPour, getViewingKeyForHost, notifyTerminal],
  );

  // Initialize MultiHostPool on mount
  useEffect(() => {
    const controllers = controllersRef.current;
    const { hosts, migratedHostId } = loadHostRegistry(getCurrentBaseEndpoint());
    const savedActive = getActiveHostId();
    const initialActive =
      (savedActive && hosts.some((h) => h.hostId === savedActive) ? savedActive : hosts[0]?.hostId) ??
      '';
    activeHostIdRef.current = initialActive;
    hostOrderRef.current = hosts.map((h) => h.hostId);

    const hasPendingPairHash =
      typeof window !== 'undefined' && parsePairHash(window.location.hash) !== null;

    for (const host of hosts) {
      const ctrl = createController(host);
      controllers.set(host.hostId, ctrl);
      const isInitialActive = host.hostId === initialActive;
      void ctrl.bootstrap({
        migrateLegacy: Boolean(migratedHostId && host.hostId === migratedHostId),
        skipAutoConnect: isInitialActive && hasPendingPairHash,
      });
    }
    bumpVersion();

    return () => {
      for (const ctrl of controllers.values()) {
        ctrl.dispose();
      }
      controllers.clear();
      hostOrderRef.current = [];
    };
  }, [bumpVersion, createController]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const active = controllersRef.current.get(activeHostIdRef.current);
      if (active?.observedTarget) {
        active.socketClient.observeSession(active.observedTarget);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  const getActiveController = useCallback((): HostRuntimeController | null => {
    return controllersRef.current.get(activeHostIdRef.current) ?? null;
  }, []);

  const selectHost = useCallback(
    (hostId: string) => {
      if (!controllersRef.current.has(hostId)) return;
      activeHostIdRef.current = hostId;
      setActiveHostId(hostId);
      bumpVersion();
    },
    [bumpVersion],
  );

  const renameHost = useCallback(
    (hostId: string, label: string) => {
      const updatedList = renameHostEntry(hostId, label);
      const next = updatedList.find((h) => h.hostId === hostId);
      if (next) {
        controllersRef.current.get(hostId)?.updateHostMeta(next);
      }
    },
    [],
  );

  const removeHost = useCallback(
    async (hostId: string) => {
      const ctrl = controllersRef.current.get(hostId);
      if (ctrl) {
        await ctrl.unbind();
        ctrl.dispose();
        controllersRef.current.delete(hostId);
      }
      const remaining = removeHostEntry(hostId);
      if (remaining.length === 0) {
        const fallback = loadHostRegistry(getCurrentBaseEndpoint()).hosts;
        hostOrderRef.current = fallback.map((h) => h.hostId);
        for (const h of fallback) {
          const nextCtrl = createController(h);
          controllersRef.current.set(h.hostId, nextCtrl);
          void nextCtrl.bootstrap();
        }
        activeHostIdRef.current = fallback[0]?.hostId ?? '';
      } else {
        hostOrderRef.current = remaining.map((h) => h.hostId);
        if (activeHostIdRef.current === hostId) {
          activeHostIdRef.current = remaining[0]?.hostId ?? '';
          setActiveHostId(activeHostIdRef.current || null);
        }
      }
      bumpVersion();
    },
    [bumpVersion, createController],
  );

  const reconnectHost = useCallback((hostId: string) => {
    controllersRef.current.get(hostId)?.socketClient.connect();
  }, []);

  const pairDevice = useCallback(
    async (params: PairDeviceParams): Promise<DeviceBinding> => {
      const { host, hosts } = upsertHostEntry({
        endpoint: params.endpoint,
        mode: params.mode,
        label: params.label,
      });

      let ctrl = controllersRef.current.get(host.hostId);
      if (!ctrl) {
        ctrl = createController(host);
        controllersRef.current.set(host.hostId, ctrl);
      } else {
        ctrl.updateHostMeta(host);
      }

      // Drop unpersisted placeholder host if user paired a different endpoint as their first host
      const persistedIds = new Set(hosts.map((h) => h.hostId));
      for (const [id, existing] of controllersRef.current.entries()) {
        if (!persistedIds.has(id) && !existing.state.paired) {
          existing.dispose();
          controllersRef.current.delete(id);
        }
      }

      hostOrderRef.current = hosts.map((h) => h.hostId);
      activeHostIdRef.current = host.hostId;
      setActiveHostId(host.hostId);
      bumpVersion();

      const nextBinding = await ctrl.authClient.pair({
        endpoint: params.endpoint,
        pairingCode: params.pairingCode,
        deviceName: params.deviceName,
        mode: host.mode,
        onPendingApproval: params.onPendingApproval,
        signal: params.signal,
      });

      ctrl.applyPairedBinding(nextBinding);
      return nextBinding;
    },
    [bumpVersion, createController],
  );

  const toggleInboxGroup = useCallback((mode: InboxViewMode, groupKey: string) => {
    setCollapsedGroupsByMode((prev) => ({
      ...prev,
      [mode]: {
        ...prev[mode],
        [groupKey]: !prev[mode]?.[groupKey],
      },
    }));
  }, []);

  const setAllInboxGroupsCollapsed = useCallback(
    (mode: InboxViewMode, groupKeys: string[], collapsed: boolean) => {
      setCollapsedGroupsByMode((prev) => {
        const nextMode: Record<string, boolean> = { ...prev[mode] };
        for (const key of groupKeys) {
          nextMode[key] = collapsed;
        }
        return { ...prev, [mode]: nextMode };
      });
    },
    [],
  );

  const markSessionRead = useCallback(
    (sessionKey: string) => {
      getActiveController()?.markSessionRead(sessionKey);
    },
    [getActiveController],
  );

  const setConsoleOpen = useCallback(
    (open: boolean) => {
      const hostId = activeHostIdRef.current;
      if (!open && consoleOpenRef.current) {
        const prevKey = getViewingKeyForHost(hostId);
        if (prevKey) getActiveController()?.markSessionRead(prevKey);
      }
      consoleOpenRef.current = open;
      if (open) {
        const curKey = getViewingKeyForHost(hostId);
        if (curKey) getActiveController()?.markSessionRead(curKey);
      }
    },
    [getActiveController, getViewingKeyForHost],
  );

  const subscribeGrainPour = useCallback((listener: GrainPourListener) => {
    grainListenersRef.current.add(listener);
    return () => {
      grainListenersRef.current.delete(listener);
    };
  }, []);

  const subscribeTerminal = useCallback((listener: TerminalListener) => {
    termListenersRef.current.add(listener);
    return () => {
      termListenersRef.current.delete(listener);
    };
  }, []);

  const connectSocket = useCallback(
    () => getActiveController()?.socketClient.connect(),
    [getActiveController],
  );
  const disconnectSocket = useCallback(
    () => getActiveController()?.socketClient.disconnect(),
    [getActiveController],
  );
  const reconnectWithEndpoint = useCallback(
    (endpoint: string) => getActiveController()?.reconnectWithEndpoint(endpoint),
    [getActiveController],
  );
  const unbindDevice = useCallback(async () => {
    const active = getActiveController();
    if (active) await active.unbind();
  }, [getActiveController]);

  const selectAgent = useCallback(
    (agentId: string) => getActiveController()?.selectAgent(agentId),
    [getActiveController],
  );
  const controlAgent = useCallback(
    (
      agentId: string,
      action: AgentControlPayload['action'],
      options?: { cwd?: string; initialPrompt?: string },
    ) =>
      getActiveController()?.socketClient.controlAgent({
        agentId,
        action,
        cwd: options?.cwd,
        initialPrompt: options?.initialPrompt,
      }),
    [getActiveController],
  );
  const sendInput = useCallback(
    (agentId: string, text: string) => getActiveController()?.sendInput(agentId, text),
    [getActiveController],
  );
  const sendRaw = useCallback(
    (agentId: string, data: string) => getActiveController()?.socketClient.sendRaw({ agentId, data }),
    [getActiveController],
  );
  const sendSignal = useCallback(
    (agentId: string, signal: 'SIGINT' | 'SIGTERM') =>
      getActiveController()?.socketClient.sendSignal({ agentId, signal }),
    [getActiveController],
  );
  const resizeTerminal = useCallback(
    (agentId: string, cols: number, rows: number) =>
      getActiveController()?.socketClient.resize({ agentId, cols, rows }),
    [getActiveController],
  );
  const dismissSyncNotice = useCallback(
    (agentId: string) => getActiveController()?.dismissSyncNotice(agentId),
    [getActiveController],
  );
  const observeSession = useCallback(
    (provider: ExternalSessionProvider, sessionId: string) =>
      getActiveController()?.observeSession(provider, sessionId),
    [getActiveController],
  );
  const clearObservedSession = useCallback(
    () => getActiveController()?.clearObservedSession(),
    [getActiveController],
  );
  const resumeSession = useCallback(
    async (provider: ExternalSessionProvider, sessionId: string) =>
      (await getActiveController()?.resumeSession(provider, sessionId)) ?? {
        ok: false,
        error: '未连接到主机',
      },
    [getActiveController],
  );
  const openDraftSession = useCallback(
    (toolId: string, cwd: string) => getActiveController()?.openDraftSession(toolId, cwd),
    [getActiveController],
  );
  const clearDraftSession = useCallback(
    () => getActiveController()?.clearDraftSession(),
    [getActiveController],
  );
  const bootstrapDraftSession = useCallback(
    async (initialPrompt: string) =>
      (await getActiveController()?.bootstrapDraftSession(initialPrompt)) ?? {
        ok: false,
        error: '未连接到主机',
      },
    [getActiveController],
  );
  const spawnBlankPendingTerminal = useCallback(
    async () =>
      (await getActiveController()?.spawnBlankPendingTerminal()) ?? {
        ok: false,
        error: '未连接到主机',
      },
    [getActiveController],
  );
  const cancelPendingDraft = useCallback(
    () => getActiveController()?.cancelPendingDraft(),
    [getActiveController],
  );
  const recheckInstalledAgents = useCallback(
    async () => (await getActiveController()?.recheckInstalledAgents()) ?? [],
    [getActiveController],
  );
  const probeFiles = useCallback(
    async (payload: FileProbeRequest) =>
      (await getActiveController()?.probeFiles(payload)) ?? {
        ok: false,
        results: [],
        error: '未连接到主机',
      },
    [getActiveController],
  );
  const readFile = useCallback(
    async (payload: FileReadRequest) =>
      (await getActiveController()?.readFile(payload)) ?? {
        ok: false,
        status: 'read_error' as const,
        reason: '未连接到主机',
      },
    [getActiveController],
  );

  const hosts = hostOrderRef.current
    .map((id) => controllersRef.current.get(id))
    .filter((c): c is HostRuntimeController => Boolean(c))
    .map((c) => buildHostSummary(c.state));

  const activeHostId = activeHostIdRef.current;
  const activeCtrl = controllersRef.current.get(activeHostId) ?? null;
  const activeState = activeCtrl?.state ?? null;
  const activeHost = useMemo(
    () => hosts.find((h) => h.host.hostId === activeHostId) ?? hosts[0] ?? null,
    [hosts, activeHostId],
  );
  const otherHostsPendingApprovalCount = hosts.reduce(
    (sum, item) => (item.host.hostId === activeHostId ? sum : sum + item.pendingApprovalCount),
    0,
  );

  return (
    <ConsoleContext.Provider
      value={{
        hosts,
        activeHostId,
        activeHost,
        otherHostsPendingApprovalCount,
        selectHost,
        renameHost,
        removeHost,
        reconnectHost,
        paired: activeState?.paired ?? null,
        binding: activeState?.binding ?? null,
        connectionStatus: activeState?.connectionStatus ?? 'disconnected',
        connectionError: activeState?.connectionError ?? null,
        agents: activeState?.agents ?? [],
        tools: activeState?.tools ?? [],
        selectedAgentId: activeState?.selectedAgentId ?? '',
        draftSession: activeState?.draftSession ?? null,
        inboxViewMode,
        collapsedGroupsByMode,
        inboxShowSubagents,
        inboxQuery,
        setInboxViewMode,
        toggleInboxGroup,
        setAllInboxGroupsCollapsed,
        setInboxShowSubagents,
        setInboxQuery,
        unreadSessions: activeState?.unreadSessions ?? {},
        markSessionRead,
        setConsoleOpen,
        grainEffectEnabled,
        setGrainEffectEnabled,
        subscribeGrainPour,
        cardsByAgent: activeState?.cardsByAgent ?? {},
        rawOutputByAgent: activeState?.rawOutputByAgent ?? {},
        syncNoticeByAgent: activeState?.syncNoticeByAgent ?? {},
        lastSeqByAgent: activeState?.lastSeqByAgent ?? {},
        externalSessions: activeState?.externalSessions ?? [],
        observedSession: activeState?.observedSession ?? null,
        pairDevice,
        connectSocket,
        disconnectSocket,
        reconnectWithEndpoint,
        unbindDevice,
        selectAgent,
        controlAgent,
        sendInput,
        sendRaw,
        sendSignal,
        resizeTerminal,
        dismissSyncNotice,
        subscribeTerminal,
        observeSession,
        clearObservedSession,
        resumeSession,
        openDraftSession,
        clearDraftSession,
        bootstrapDraftSession,
        spawnBlankPendingTerminal,
        cancelPendingDraft,
        recheckInstalledAgents,
        probeFiles,
        readFile,
      }}
    >
      {children}
    </ConsoleContext.Provider>
  );
}

export function useConsoleStore(): ConsoleContextValue {
  const ctx = useContext(ConsoleContext);
  if (!ctx) throw new Error('useConsoleStore must be used inside ConsoleProvider');
  return ctx;
}
