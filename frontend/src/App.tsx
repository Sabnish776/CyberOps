import React, { useState, useEffect, useMemo, Suspense, lazy } from 'react';
import { Navbar } from './components/layout/Navbar';
import { CyberHUD } from './components/layout/CyberHUD';
import { ServerCard } from './components/dashboard/ServerCard';
import { AuthModal } from './components/auth/AuthModal';
import { api, authStorage, isLocalDeployment } from './api/client';
import { User, ServerProfile, TerminalTabItem, ServerCreateInput, ServerStatusInfo } from './types';
import {
  Search,
  Server,
  Plus,
  Layers,
  Tag as TagIcon,
  Trash2,
  LayoutGrid,
  List,
  Rows,
  RefreshCw,
  PanelLeftClose,
  PanelLeftOpen,
  X
} from 'lucide-react';
import { usePopup } from './context/PopupContext';

// Lazy-loaded heavy workspaces & modals (keeps login and initial dashboard bundle lightweight)
const loadTerminalWorkspace = () => import('./components/terminal/TerminalWorkspace');
const loadBroadcastWorkspace = () => import('./components/broadcast/BroadcastWorkspace');
const loadTunnelMatrixWorkspace = () => import('./components/network/TunnelMatrixWorkspace');
const loadGuiGridWorkspace = () => import('./components/desktop/GuiGridWorkspace');
const loadAdminWorkspace = () => import('./components/admin/AdminWorkspace');

const TerminalWorkspace = lazy(() =>
  loadTerminalWorkspace().then((m) => ({ default: m.TerminalWorkspace }))
);
const BroadcastWorkspace = lazy(() =>
  loadBroadcastWorkspace().then((m) => ({ default: m.BroadcastWorkspace }))
);
const TunnelMatrixWorkspace = lazy(() =>
  loadTunnelMatrixWorkspace().then((m) => ({ default: m.TunnelMatrixWorkspace }))
);
const GuiGridWorkspace = lazy(() =>
  loadGuiGridWorkspace().then((m) => ({ default: m.GuiGridWorkspace }))
);
const AdminWorkspace = lazy(() =>
  loadAdminWorkspace().then((m) => ({ default: m.AdminWorkspace }))
);
const ServerModal = lazy(() =>
  import('./components/dashboard/ServerModal').then((m) => ({ default: m.ServerModal }))
);
const FileManagerModal = lazy(() =>
  import('./components/sftp/FileManagerModal').then((m) => ({ default: m.FileManagerModal }))
);
const MonitoringModal = lazy(() =>
  import('./components/monitoring/MonitoringModal').then((m) => ({ default: m.MonitoringModal }))
);
const TunnelManagerModal = lazy(() =>
  import('./components/tunnels/TunnelManagerModal').then((m) => ({ default: m.TunnelManagerModal }))
);
const DatabaseConsoleModal = lazy(() =>
  import('./components/database/DatabaseConsoleModal').then((m) => ({ default: m.DatabaseConsoleModal }))
);
const ServiceManagerModal = lazy(() =>
  import('./components/services/ServiceManagerModal').then((m) => ({ default: m.ServiceManagerModal }))
);
const RemoteDesktopModal = lazy(() =>
  import('./components/desktop/RemoteDesktopModal').then((m) => ({ default: m.RemoteDesktopModal }))
);
const ProfileModal = lazy(() =>
  import('./components/auth/ProfileModal').then((m) => ({ default: m.ProfileModal }))
);
const AgentsModal = lazy(() =>
  import('./components/agents/AgentsModal').then((m) => ({ default: m.AgentsModal }))
);
const CommandPalette = lazy(() =>
  import('./components/layout/CommandPalette').then((m) => ({ default: m.CommandPalette }))
);

type ActiveView = 'dashboard' | 'terminal' | 'broadcast' | 'network' | 'desktop' | 'admin';
type SidebarMode = 'expanded' | 'collapsed' | 'hidden';

const WorkspaceFallback: React.FC<{ label?: string }> = ({ label = 'Loading module...' }) => (
  <div className="workspace-loader">
    <div className="workspace-loader-spinner" />
    <span>{label}</span>
  </div>
);

export const App: React.FC = () => {
  const popup = usePopup();
  const showTunnelMatrix = isLocalDeployment();
  const [user, setUser] = useState<User | null>(authStorage.getUser());
  const [servers, setServers] = useState<ServerProfile[]>([]);
  const [groups, setGroups] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);

  // Real Health Check & Dynamic Status
  const [serverStatuses, setServerStatuses] = useState<Record<number, ServerStatusInfo>>({});
  const [isCheckingAll, setIsCheckingAll] = useState<boolean>(false);

  // Listing Style (grid, list, compact)
  const [viewMode, setViewMode] = useState<'grid' | 'list' | 'compact'>(() => {
    const saved = localStorage.getItem('server_view_mode');
    return (saved === 'list' || saved === 'compact') ? saved : 'grid';
  });

  const handleSetViewMode = (mode: 'grid' | 'list' | 'compact') => {
    setViewMode(mode);
    localStorage.setItem('server_view_mode', mode);
  };

  // Sidebar state (desktop shrink/hide + mobile drawer)
  const [sidebarMode, setSidebarMode] = useState<SidebarMode>(() => {
    const saved = localStorage.getItem('sidebar_mode');
    return (saved === 'collapsed' || saved === 'hidden') ? saved : 'expanded';
  });
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState<boolean>(false);

  const updateSidebarMode = (mode: SidebarMode) => {
    setSidebarMode(mode);
    localStorage.setItem('sidebar_mode', mode);
  };

  const handleToggleSidebar = () => {
    if (window.innerWidth <= 768) {
      setMobileSidebarOpen((prev) => !prev);
    } else if (sidebarMode === 'hidden') {
      updateSidebarMode('expanded');
    } else {
      updateSidebarMode('hidden');
    }
  };

  // Filtering & View state
  const [activeView, setActiveView] = useState<ActiveView>('dashboard');
  const [visitedViews, setVisitedViews] = useState<Set<ActiveView>>(() => new Set(['dashboard']));
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Terminal Tabs
  const [terminalTabs, setTerminalTabs] = useState<TerminalTabItem[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);

  // Modals
  const [serverModalOpen, setServerModalOpen] = useState(false);
  const [editServer, setEditServer] = useState<ServerProfile | null>(null);
  const [sftpServer, setSftpServer] = useState<ServerProfile | null>(null);
  const [monitorServer, setMonitorServer] = useState<ServerProfile | null>(null);
  const [tunnelServer, setTunnelServer] = useState<ServerProfile | null>(null);
  const [tunnelPreset, setTunnelPreset] = useState<{ name?: string; serviceType?: string; port?: number } | null>(null);
  const [databaseServer, setDatabaseServer] = useState<ServerProfile | null>(null);
  const [databasePreset, setDatabasePreset] = useState<{ type: 'MYSQL' | 'POSTGRES' | 'REDIS'; port?: number } | null>(null);
  const [serviceServer, setServiceServer] = useState<ServerProfile | null>(null);
  const [desktopServer, setDesktopServer] = useState<ServerProfile | null>(null);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [agentsModalOpen, setAgentsModalOpen] = useState(false);

  // Shortcuts & Live Counters
  const [commandPaletteOpen, setCommandPaletteOpen] = useState<boolean>(false);
  const [activeTunnelsCount, setActiveTunnelsCount] = useState<number>(0);

  // Track visited views so heavy workspaces lazy-load only when opened and stay mounted after
  useEffect(() => {
    setVisitedViews((prev) => {
      if (prev.has(activeView)) return prev;
      const next = new Set(prev);
      next.add(activeView);
      return next;
    });
  }, [activeView]);

  const handleCheckAllServers = async (serverList?: ServerProfile[]) => {
    const targets = serverList || servers;
    if (!targets || targets.length === 0) return;

    setIsCheckingAll(true);
    setServerStatuses((prev) => {
      const next = { ...prev };
      targets.forEach((s) => {
        next[s.id] = { status: 'CHECKING' };
      });
      return next;
    });

    await Promise.allSettled(
      targets.map(async (server) => {
        try {
          const res = await api.servers.test(server.id, 5000);
          setServerStatuses((prev) => ({
            ...prev,
            [server.id]: {
              status: res.success ? 'ONLINE' : 'OFFLINE',
              latencyMs: res.latencyMs,
              message: res.message,
              lastChecked: Date.now()
            }
          }));
        } catch (err: any) {
          setServerStatuses((prev) => ({
            ...prev,
            [server.id]: {
              status: 'OFFLINE',
              message: err.message || 'Connection test failed',
              lastChecked: Date.now()
            }
          }));
        }
      })
    );

    setIsCheckingAll(false);
  };

  const fetchServers = async () => {
    if (!user) return;
    try {
      const [serverList, groupList, tagList] = await Promise.all([
        api.servers.list(),
        api.servers.getGroups(),
        api.servers.getTags()
      ]);
      setServers(serverList);
      setGroups(groupList);
      setTags(tagList);
      handleCheckAllServers(serverList);
    } catch (err) {
      console.error('Failed to load servers', err);
    }
  };

  const fetchTunnelsCount = async () => {
    if (!user) return;
    try {
      const all = await api.tunnels.listAll();
      setActiveTunnelsCount(all.filter((t) => t.active).length);
    } catch {
      // Ignore
    }
  };

  useEffect(() => {
    if (user?.id) {
      api.auth.me()
        .then((freshUser) => {
          authStorage.setUser(freshUser);
          setUser(freshUser);
        })
        .catch(() => {
          authStorage.clearToken();
          setUser(null);
        });
      fetchServers();
      fetchTunnelsCount();
      const tunnelInterval = setInterval(fetchTunnelsCount, 5000);
      return () => clearInterval(tunnelInterval);
    }
  }, [user?.id]);

  // Silently preload lazy workspace chunks during idle time after login
  // (keeps unauthenticated mobile login fast while making tab switches instant)
  useEffect(() => {
    if (!user?.id) return;
    const isAdminUser = user.role === 'ADMIN';
    const preload = () => {
      loadBroadcastWorkspace().catch(() => {});
      loadTerminalWorkspace().catch(() => {});
      loadGuiGridWorkspace().catch(() => {});
      if (showTunnelMatrix) {
        loadTunnelMatrixWorkspace().catch(() => {});
      }
      if (isAdminUser) {
        loadAdminWorkspace().catch(() => {});
      }
    };

    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === 'function') {
      const idleId = w.requestIdleCallback(preload, { timeout: 2500 });
      return () => w.cancelIdleCallback?.(idleId);
    }
    const timer = window.setTimeout(preload, 900);
    return () => window.clearTimeout(timer);
  }, [user?.id, user?.role, showTunnelMatrix]);

  const handlePrefetchView = (view: ActiveView) => {
    if (view === 'broadcast') loadBroadcastWorkspace().catch(() => {});
    else if (view === 'terminal') loadTerminalWorkspace().catch(() => {});
    else if (view === 'desktop') loadGuiGridWorkspace().catch(() => {});
    else if (view === 'network' && showTunnelMatrix) loadTunnelMatrixWorkspace().catch(() => {});
    else if (view === 'admin' && user?.role === 'ADMIN') loadAdminWorkspace().catch(() => {});
  };

  useEffect(() => {
    if (activeView === 'terminal' || activeView === 'desktop') {
      setTimeout(() => {
        window.dispatchEvent(new Event('resize'));
      }, 50);
    }
  }, [activeView, sidebarMode]);

  useEffect(() => {
    if (activeView === 'admin' && user?.role !== 'ADMIN') {
      setActiveView('dashboard');
    } else if (activeView === 'network' && !showTunnelMatrix) {
      setActiveView('dashboard');
    }
  }, [activeView, user?.role, showTunnelMatrix]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        if (!user) return;
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      } else if (e.key === 'Escape' && mobileSidebarOpen) {
        setMobileSidebarOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [user, mobileSidebarOpen]);

  // Compute server counts per group and hide any group with 0 servers
  const groupCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    servers.forEach((s) => {
      if (s.groupName) {
        counts[s.groupName] = (counts[s.groupName] || 0) + 1;
      }
    });
    return counts;
  }, [servers]);

  const visibleGroups = useMemo(
    () => groups.filter((g) => (groupCounts[g] || 0) > 0),
    [groups, groupCounts]
  );

  // Compute server counts per tag and hide any tag with 0 servers
  const tagCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    servers.forEach((s) => {
      (s.tags || []).forEach((t) => {
        counts[t] = (counts[t] || 0) + 1;
      });
    });
    return counts;
  }, [servers]);

  const visibleTags = useMemo(
    () => tags.filter((t) => (tagCounts[t] || 0) > 0),
    [tags, tagCounts]
  );

  // Clear selectedGroup/selectedTag automatically if they drop to 0 servers
  useEffect(() => {
    if (selectedGroup && !visibleGroups.includes(selectedGroup)) {
      setSelectedGroup(null);
    }
  }, [selectedGroup, visibleGroups]);

  useEffect(() => {
    if (selectedTag && !visibleTags.includes(selectedTag)) {
      setSelectedTag(null);
    }
  }, [selectedTag, visibleTags]);

  const handleLogout = async () => {
    await api.auth.logout();
    setProfileModalOpen(false);
    setAgentsModalOpen(false);
    setMobileSidebarOpen(false);
    setCommandPaletteOpen(false);
    setActiveView('dashboard');
    setVisitedViews(new Set(['dashboard']));
    setUser(null);
    setServers([]);
    setGroups([]);
    setTags([]);
    setTerminalTabs([]);
    setActiveTabId(null);
  };

  const handleConnect = async (server: ServerProfile) => {
    try {
      const res = await api.servers.connect(server.id);
      const newTab: TerminalTabItem = {
        id: res.sessionId,
        serverId: server.id,
        serverName: server.name,
        serverHostname: server.hostname,
        status: 'CONNECTING'
      };

      setTerminalTabs((prev) => [...prev, newTab]);
      setActiveTabId(res.sessionId);
      setActiveView('terminal');
    } catch (err: any) {
      await popup.alert({
        title: 'CONNECTION FAILED',
        message: `Could not connect to ${server.name} (${server.hostname}): ${err.message}`,
        variant: 'danger',
        badgeText: 'SSH SESSION ERROR'
      });
    }
  };

  const handleConnectWithCommand = async (server: ServerProfile, command: string) => {
    try {
      const res = await api.servers.connect(server.id);
      const newTab: TerminalTabItem = {
        id: res.sessionId,
        serverId: server.id,
        serverName: server.name,
        serverHostname: server.hostname,
        status: 'CONNECTING',
        initialCommand: command
      };

      setTerminalTabs((prev) => [...prev, newTab]);
      setActiveTabId(res.sessionId);
      setActiveView('terminal');
    } catch (err: any) {
      await popup.alert({
        title: 'CONNECTION FAILED',
        message: `Could not connect to ${server.name}: ${err.message}`,
        variant: 'danger',
        badgeText: 'SSH CLI ERROR'
      });
    }
  };

  const handleOpenTunnelFromService = (server: ServerProfile, port: number, serviceName: string) => {
    setServiceServer(null);
    setTunnelPreset({ name: serviceName, port });
    setTunnelServer(server);
  };

  const handleOpenDatabaseFromService = (server: ServerProfile, type: 'MYSQL' | 'POSTGRES' | 'REDIS', port?: number) => {
    setServiceServer(null);
    setDatabasePreset({ type, port });
    setDatabaseServer(server);
  };

  const handleCloseTab = (id: string) => {
    api.sessions.terminate(id).catch(() => {});
    setTerminalTabs((prev) => {
      const remaining = prev.filter((t) => t.id !== id);
      if (activeTabId === id) {
        setActiveTabId(remaining.length > 0 ? remaining[remaining.length - 1].id : null);
      }
      return remaining;
    });
  };

  const handleTabStatusChange = (id: string, status: 'CONNECTING' | 'CONNECTED' | 'DISCONNECTED' | 'ERROR') => {
    setTerminalTabs((prev) =>
      prev.map((tab) => (tab.id === id ? { ...tab, status } : tab))
    );
  };

  const handleSaveServer = async (input: ServerCreateInput) => {
    if (editServer) {
      await api.servers.update(editServer.id, input);
    } else {
      await api.servers.create(input);
    }
    fetchServers();
  };

  const handleDeleteServer = async (server: ServerProfile) => {
    const confirmed = await popup.confirm({
      title: 'DELETE SERVER PROFILE',
      message: (
        <div>
          <p style={{ margin: '0 0 0.5rem 0' }}>
            Are you sure you want to delete <strong>{server.name}</strong> ({server.username}@{server.hostname}:{server.port})?
          </p>
          <div style={{
            fontSize: '0.8rem',
            color: '#ff4d79',
            background: 'rgba(255, 51, 102, 0.1)',
            padding: '8px 12px',
            borderRadius: '4px',
            border: '1px solid rgba(255, 51, 102, 0.25)'
          }}>
            Active SSH sessions, open tunnels, and terminal tabs for this server will be terminated.
          </div>
        </div>
      ),
      variant: 'danger',
      badgeText: 'IRREVERSIBLE ACTION',
      confirmText: 'Delete Server'
    });

    if (!confirmed) return;

    try {
      await api.servers.delete(server.id);
      fetchServers();
      setTerminalTabs((prev) => prev.filter((t) => t.serverId !== server.id));
    } catch (err: any) {
      await popup.alert({
        title: 'DELETE FAILED',
        message: `Could not delete ${server.name}: ${err.message}`,
        variant: 'danger'
      });
    }
  };

  const handleDeleteGlobalTag = async (tagName: string) => {
    const confirmed = await popup.confirm({
      title: 'DELETE TAG GLOBALLY',
      message: (
        <div>
          <p style={{ margin: '0 0 0.6rem 0' }}>
            Delete tag <span className="tag-badge" style={{ verticalAlign: 'middle' }}>#{tagName}</span> completely from the system?
          </p>
          <div style={{
            fontSize: '0.8rem',
            color: '#f59e0b',
            background: 'rgba(245, 158, 11, 0.1)',
            padding: '8px 12px',
            borderRadius: '4px',
            border: '1px solid rgba(245, 158, 11, 0.25)'
          }}>
            This will automatically detach and remove this tag from all servers currently tagged with it.
          </div>
        </div>
      ),
      variant: 'danger',
      badgeText: 'TAG PROTOCOL / GLOBAL REMOVAL',
      confirmText: 'Delete Tag Globally'
    });

    if (!confirmed) return;

    try {
      await api.servers.deleteTag(tagName);
      if (selectedTag === tagName) {
        setSelectedTag(null);
      }
      fetchServers();
    } catch (err: any) {
      await popup.alert({
        title: 'TAG DELETION FAILED',
        message: err.message,
        variant: 'danger'
      });
    }
  };

  const handleRemoveTagFromServer = async (serverId: number, tagName: string) => {
    const targetServer = servers.find((s) => s.id === serverId);
    const serverName = targetServer ? targetServer.name : `Server #${serverId}`;

    const confirmed = await popup.confirm({
      title: 'REMOVE TAG FROM SERVER',
      message: (
        <div>
          <p style={{ margin: '0 0 0.5rem 0' }}>
            Remove tag <span className="tag-badge" style={{ verticalAlign: 'middle' }}>#{tagName}</span> from <strong>{serverName}</strong>?
          </p>
          <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-muted)' }}>
            If no other server uses this tag, it will be deleted automatically.
          </p>
        </div>
      ),
      variant: 'warning',
      badgeText: 'TAG DETACHMENT',
      confirmText: 'Remove Tag'
    });

    if (!confirmed) return;

    try {
      await api.servers.removeTag(serverId, tagName);
      fetchServers();
    } catch (err: any) {
      await popup.alert({
        title: 'REMOVE TAG FAILED',
        message: err.message,
        variant: 'danger'
      });
    }
  };

  const handleSelectGroup = (grp: string | null) => {
    setSelectedGroup(grp);
    if (window.innerWidth <= 768) {
      setMobileSidebarOpen(false);
    }
  };

  const handleSelectTag = (tag: string | null) => {
    setSelectedTag(tag);
    if (window.innerWidth <= 768) {
      setMobileSidebarOpen(false);
    }
  };

  // Filtered servers
  const filteredServers = servers.filter((s) => {
    const matchesSearch =
      s.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      s.hostname.toLowerCase().includes(searchQuery.toLowerCase()) ||
      s.username.toLowerCase().includes(searchQuery.toLowerCase());

    const matchesGroup = !selectedGroup || s.groupName === selectedGroup;
    const matchesTag = !selectedTag || (s.tags && s.tags.includes(selectedTag));

    return matchesSearch && matchesGroup && matchesTag;
  });

  // Render ONLY the lightweight login screen before authentication
  // (avoids mounting heavy dashboard layers and mobile GPU backdrop-filter bugs)
  if (!user) {
    return <AuthModal onSuccess={(u) => setUser(u)} />;
  }

  const isCollapsed = sidebarMode === 'collapsed' && !mobileSidebarOpen;
  const sidebarClasses = [
    'sidebar',
    sidebarMode === 'collapsed' ? 'collapsed' : '',
    sidebarMode === 'hidden' ? 'hidden-desktop' : '',
    mobileSidebarOpen ? 'mobile-open' : ''
  ].filter(Boolean).join(' ');

  return (
    <div className="app-container">
      <CyberHUD
        activeTabsCount={terminalTabs.length}
        activeTunnelsCount={activeTunnelsCount}
        onOpenCommandPalette={() => setCommandPaletteOpen(true)}
      />

      <Navbar
        user={user}
        activeTabs={terminalTabs}
        activeView={activeView}
        setActiveView={(v) => {
          setActiveView(v);
          setMobileSidebarOpen(false);
        }}
        showTunnelMatrix={showTunnelMatrix}
        isSidebarHidden={sidebarMode === 'hidden'}
        onToggleSidebar={handleToggleSidebar}
        onPrefetchView={handlePrefetchView}
        onOpenAddServer={() => { setEditServer(null); setServerModalOpen(true); }}
        onOpenAgents={() => setAgentsModalOpen(true)}
        onOpenProfile={() => setProfileModalOpen(true)}
        onLogout={handleLogout}
      />

      <div className="main-layout">
        {/* Mobile drawer backdrop */}
        {mobileSidebarOpen && (
          <div
            className="sidebar-backdrop"
            onClick={() => setMobileSidebarOpen(false)}
          />
        )}

        {/* Left Sidebar (shrinkable, hideable on desktop; drawer on mobile) */}
        <aside className={sidebarClasses}>
          <div className="sidebar-controls-row">
            {!isCollapsed && (
              <span className="sidebar-panel-label">Workspace</span>
            )}
            <div className="sidebar-control-buttons">
              <button
                type="button"
                className="sidebar-ctrl-btn sidebar-desktop-only"
                onClick={() => updateSidebarMode(sidebarMode === 'collapsed' ? 'expanded' : 'collapsed')}
                title={sidebarMode === 'collapsed' ? 'Expand sidebar' : 'Shrink sidebar'}
                aria-label={sidebarMode === 'collapsed' ? 'Expand sidebar' : 'Shrink sidebar'}
              >
                {sidebarMode === 'collapsed' ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
              </button>
              <button
                type="button"
                className="sidebar-ctrl-btn"
                onClick={() => {
                  if (mobileSidebarOpen) {
                    setMobileSidebarOpen(false);
                  } else {
                    updateSidebarMode('hidden');
                  }
                }}
                title={mobileSidebarOpen ? 'Close sidebar' : 'Hide sidebar'}
                aria-label={mobileSidebarOpen ? 'Close sidebar' : 'Hide sidebar'}
              >
                <X size={14} />
              </button>
            </div>
          </div>

          <div className="sidebar-section">
            {!isCollapsed && <div className="sidebar-title">Server Groups</div>}
            <div
              className={`sidebar-item ${selectedGroup === null ? 'active' : ''}`}
              onClick={() => handleSelectGroup(null)}
              title={`All Servers (${servers.length})`}
            >
              <div className="sidebar-item-label">
                <Layers size={14} />
                {!isCollapsed && <span>All Servers</span>}
              </div>
              {!isCollapsed && <span className="badge-count">{servers.length}</span>}
            </div>

            {visibleGroups.map((grp) => {
              const count = groupCounts[grp] || 0;
              return (
                <div
                  key={grp}
                  className={`sidebar-item ${selectedGroup === grp ? 'active' : ''}`}
                  onClick={() => handleSelectGroup(grp)}
                  title={`${grp} (${count})`}
                >
                  {isCollapsed ? (
                    <span className="sidebar-collapsed-initial">{grp.slice(0, 2).toUpperCase()}</span>
                  ) : (
                    <>
                      <span className="sidebar-item-text">{grp}</span>
                      <span className="badge-count">{count}</span>
                    </>
                  )}
                </div>
              );
            })}
          </div>

          {visibleTags.length > 0 && (
            <div className="sidebar-section">
              {!isCollapsed && <div className="sidebar-title">Tags</div>}
              <div
                className={`sidebar-item ${selectedTag === null ? 'active' : ''}`}
                onClick={() => handleSelectTag(null)}
                title="All Tags"
              >
                <div className="sidebar-item-label">
                  <TagIcon size={13} />
                  {!isCollapsed && <span>All Tags</span>}
                </div>
              </div>
              {visibleTags.map((t) => {
                const count = tagCounts[t] || 0;
                return (
                  <div
                    key={t}
                    className={`sidebar-item sidebar-tag-item ${selectedTag === t ? 'active' : ''}`}
                    onClick={() => handleSelectTag(t === selectedTag ? null : t)}
                    title={`#${t} (${count})`}
                  >
                    {isCollapsed ? (
                      <span className="sidebar-collapsed-initial">#</span>
                    ) : (
                      <>
                        <div className="sidebar-item-label">
                          <TagIcon size={12} />
                          <span className="sidebar-item-text">#{t}</span>
                        </div>
                        <div className="sidebar-tag-actions">
                          <span className="badge-count">{count}</span>
                          <button
                            type="button"
                            className="sidebar-tag-delete-btn"
                            title={`Delete tag #${t} globally (removes from all servers)`}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteGlobalTag(t);
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </aside>

        {/* Content Area */}
        <main className="content-area">
          <div
            className="dashboard-container"
            style={{ display: activeView === 'dashboard' ? 'block' : 'none' }}
          >
            <div className="dashboard-header">
              <div className="dashboard-headline">
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', flexWrap: 'wrap' }}>
                  <h1>
                    <Server size={22} color="var(--accent-emerald)" />
                    <span>Server Workspace</span>
                  </h1>

                  <button
                    className={`btn btn-outline btn-sm ${isCheckingAll ? 'pulse-checking' : ''}`}
                    onClick={() => handleCheckAllServers(servers)}
                    disabled={isCheckingAll}
                    title="Simultaneously check live connection for all servers"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '4px 10px',
                      fontSize: '0.75rem',
                      fontFamily: 'var(--font-mono)',
                      borderColor: isCheckingAll ? 'var(--accent-cyan)' : 'var(--border-subtle)',
                      background: isCheckingAll ? 'rgba(0, 240, 255, 0.1)' : 'transparent'
                    }}
                  >
                    <RefreshCw size={12} className={isCheckingAll ? 'spinning' : ''} color={isCheckingAll ? 'var(--accent-cyan)' : 'inherit'} />
                    <span>{isCheckingAll ? 'Checking Connection...' : 'Refresh Status'}</span>
                  </button>
                </div>
                <p>Manage remote SSH machines, interactive shells, services, tunnels & SQL consoles.</p>
              </div>

              <button
                className="btn btn-primary dashboard-add-btn"
                onClick={() => { setEditServer(null); setServerModalOpen(true); }}
              >
                <Plus size={16} />
                <span>Add Server Profile</span>
              </button>
            </div>

            <div className="search-filter-bar">
              <div className="search-input-wrapper">
                <Search size={16} className="search-icon" />
                <input
                  type="text"
                  className="search-input"
                  placeholder="Search by server name, host IP, or user... (Ctrl+K)"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>

              {/* View Mode Switcher */}
              <div className="view-mode-switcher">
                <button
                  type="button"
                  className={`view-mode-btn ${viewMode === 'grid' ? 'active' : ''}`}
                  onClick={() => handleSetViewMode('grid')}
                  title="Cards Layout"
                >
                  <LayoutGrid size={15} />
                  <span>Cards</span>
                </button>
                <button
                  type="button"
                  className={`view-mode-btn ${viewMode === 'list' ? 'active' : ''}`}
                  onClick={() => handleSetViewMode('list')}
                  title="List / Table Layout"
                >
                  <List size={15} />
                  <span>List</span>
                </button>
                <button
                  type="button"
                  className={`view-mode-btn ${viewMode === 'compact' ? 'active' : ''}`}
                  onClick={() => handleSetViewMode('compact')}
                  title="Compact Grid Layout"
                >
                  <Rows size={15} />
                  <span>Compact</span>
                </button>
              </div>
            </div>

            {filteredServers.length === 0 ? (
              <div
                style={{
                  textAlign: 'center',
                  padding: '3rem 1.5rem',
                  background: 'var(--bg-card)',
                  borderRadius: '16px',
                  border: '1px dashed var(--border-subtle)'
                }}
              >
                <Server size={44} color="var(--text-muted)" style={{ marginBottom: '1rem' }} />
                <h3 style={{ color: 'var(--text-primary)', marginBottom: '0.5rem' }}>No Servers Found</h3>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '1.5rem' }}>
                  {searchQuery ? 'No servers match your search criteria.' : 'Get started by adding your first remote SSH server.'}
                </p>
                <button
                  className="btn btn-primary"
                  onClick={() => { setEditServer(null); setServerModalOpen(true); }}
                >
                  <Plus size={16} />
                  <span>Add Server Profile</span>
                </button>
              </div>
            ) : (
              <div className={viewMode === 'list' ? 'server-list-container' : viewMode === 'compact' ? 'server-grid server-compact-grid' : 'server-grid'}>
                {filteredServers.map((server) => (
                  <ServerCard
                    key={server.id}
                    server={server}
                    statusInfo={serverStatuses[server.id]}
                    viewMode={viewMode}
                    onConnect={handleConnect}
                    onOpenServices={(s) => setServiceServer(s)}
                    onOpenSftp={(s) => setSftpServer(s)}
                    onOpenMonitoring={(s) => setMonitorServer(s)}
                    onOpenTunnels={(s) => setTunnelServer(s)}
                    onOpenDatabase={(s) => setDatabaseServer(s)}
                    onOpenDesktop={(s) => setDesktopServer(s)}
                    onEdit={(s) => { setEditServer(s); setServerModalOpen(true); }}
                    onDelete={handleDeleteServer}
                    onRemoveTag={handleRemoveTagFromServer}
                  />
                ))}
              </div>
            )}
          </div>

          {/* Cluster Broadcast Shell View */}
          {visitedViews.has('broadcast') && (
            <div
              className="broadcast-container"
              style={{ display: activeView === 'broadcast' ? 'block' : 'none' }}
            >
              <Suspense fallback={<WorkspaceFallback label="Loading Broadcast Shell..." />}>
                <BroadcastWorkspace
                  servers={servers}
                  serverStatuses={serverStatuses}
                  onOpenTerminal={(server) => {
                    handleConnect(server);
                    setActiveView('terminal');
                  }}
                />
              </Suspense>
            </div>
          )}

          {/* Terminal Workspace View */}
          {visitedViews.has('terminal') && (
            <div
              style={{
                display: activeView === 'terminal' ? 'flex' : 'none',
                flex: 1,
                flexDirection: 'column',
                height: '100%',
                width: '100%',
                overflow: 'hidden'
              }}
            >
              <Suspense fallback={<WorkspaceFallback label="Loading Terminal Engine..." />}>
                <TerminalWorkspace
                  tabs={terminalTabs}
                  activeTabId={activeTabId}
                  onSelectTab={(id) => setActiveTabId(id)}
                  onCloseTab={handleCloseTab}
                  onNewConnection={() => setActiveView('dashboard')}
                  onTabStatusChange={handleTabStatusChange}
                />
              </Suspense>
            </div>
          )}

          {/* Tunnel Matrix View (local deployments only) */}
          {showTunnelMatrix && visitedViews.has('network') && (
            <div
              style={{
                display: activeView === 'network' ? 'flex' : 'none',
                flex: 1,
                flexDirection: 'column',
                height: '100%',
                width: '100%',
                overflow: 'hidden'
              }}
            >
              <Suspense fallback={<WorkspaceFallback label="Loading Tunnel Matrix..." />}>
                <TunnelMatrixWorkspace servers={servers} isVisible={activeView === 'network'} />
              </Suspense>
            </div>
          )}

          {/* Desktop Grid View */}
          {visitedViews.has('desktop') && (
            <div
              style={{
                display: activeView === 'desktop' ? 'flex' : 'none',
                flex: 1,
                flexDirection: 'column',
                height: '100%',
                width: '100%',
                overflow: 'hidden',
                background: 'var(--bg-main)'
              }}
            >
              <Suspense fallback={<WorkspaceFallback label="Loading Remote Desktop..." />}>
                <GuiGridWorkspace servers={filteredServers} isVisible={activeView === 'desktop'} />
              </Suspense>
            </div>
          )}

          {/* Admin Console View */}
          {user.role === 'ADMIN' && visitedViews.has('admin') && (
            <div
              className="dashboard-container"
              style={{ display: activeView === 'admin' ? 'block' : 'none' }}
            >
              <Suspense fallback={<WorkspaceFallback label="Loading Admin Console..." />}>
                <AdminWorkspace currentUser={user} isVisible={activeView === 'admin'} />
              </Suspense>
            </div>
          )}
        </main>
      </div>

      {/* Lazy Modals (loaded only when opened) */}
      <Suspense fallback={null}>
        {serverModalOpen && (
          <ServerModal
            isOpen={serverModalOpen}
            onClose={() => { setServerModalOpen(false); setEditServer(null); }}
            onSubmit={handleSaveServer}
            editServer={editServer}
          />
        )}

        {sftpServer && (
          <FileManagerModal
            server={sftpServer}
            isOpen={!!sftpServer}
            onClose={() => setSftpServer(null)}
          />
        )}

        {monitorServer && (
          <MonitoringModal
            server={monitorServer}
            isOpen={!!monitorServer}
            onClose={() => setMonitorServer(null)}
          />
        )}

        {tunnelServer && (
          <TunnelManagerModal
            server={tunnelServer}
            isOpen={!!tunnelServer}
            onClose={() => { setTunnelServer(null); setTunnelPreset(null); }}
            onTunnelChanged={fetchTunnelsCount}
            initialPreset={tunnelPreset}
          />
        )}

        {databaseServer && (
          <DatabaseConsoleModal
            server={databaseServer}
            isOpen={!!databaseServer}
            onClose={() => { setDatabaseServer(null); setDatabasePreset(null); }}
            initialServiceType={databasePreset?.type}
            initialPort={databasePreset?.port}
          />
        )}

        {serviceServer && (
          <ServiceManagerModal
            key={`svc-modal-${serviceServer.id}`}
            server={serviceServer}
            isOpen={!!serviceServer}
            onClose={() => setServiceServer(null)}
            onConnectWithCommand={handleConnectWithCommand}
            onOpenTunnel={handleOpenTunnelFromService}
            onOpenDatabaseConsole={handleOpenDatabaseFromService}
          />
        )}

        {desktopServer && (
          <RemoteDesktopModal
            server={desktopServer}
            isOpen={!!desktopServer}
            onClose={() => setDesktopServer(null)}
          />
        )}

        {profileModalOpen && (
          <ProfileModal
            isOpen={profileModalOpen}
            user={user}
            onClose={() => setProfileModalOpen(false)}
            onUserUpdated={(updatedUser) => setUser(updatedUser)}
          />
        )}

        {agentsModalOpen && (
          <AgentsModal
            isOpen={agentsModalOpen}
            onClose={() => setAgentsModalOpen(false)}
            onAgentsChanged={fetchServers}
          />
        )}

        {commandPaletteOpen && (
          <CommandPalette
            isOpen={commandPaletteOpen}
            onClose={() => setCommandPaletteOpen(false)}
            servers={servers}
            isAdmin={user.role === 'ADMIN'}
            onSelectServerConnect={handleConnect}
            onSelectServerServices={(s) => setServiceServer(s)}
            onSelectServerTunnels={(s) => setTunnelServer(s)}
            onSelectServerDatabase={(s) => setDatabaseServer(s)}
            onSelectServerSftp={(s) => setSftpServer(s)}
            onSelectServerMonitoring={(s) => setMonitorServer(s)}
            onOpenAddServer={() => { setEditServer(null); setServerModalOpen(true); }}
            onOpenAgents={() => setAgentsModalOpen(true)}
            onOpenProfile={() => setProfileModalOpen(true)}
            onSwitchView={(v) => setActiveView(v)}
          />
        )}
      </Suspense>
    </div>
  );
};
