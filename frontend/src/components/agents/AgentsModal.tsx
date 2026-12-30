import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  X,
  Waypoints,
  Plus,
  Copy,
  Check,
  Trash2,
  RefreshCw,
  AlertCircle,
  ShieldCheck,
  Terminal,
  Download,
  Info,
  BookOpen,
  ChevronDown,
  ChevronUp
} from 'lucide-react';
import { RelayAgent } from '../../types';
import { api, getWsBaseUrl } from '../../api/client';
import { usePopup } from '../../context/PopupContext';

interface AgentsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAgentsChanged?: () => void;
}

type AgentOs = 'linux' | 'termux' | 'macos' | 'windows';
type LinuxArch = 'amd64' | 'arm64';
type RunMode = 'foreground' | 'background';

const RELEASE_BASE = 'https://github.com/Sabnish776/CyberOps/releases/latest/download';

const formatLastSeen = (iso?: string | null): string => {
  if (!iso) return 'Never connected';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Never connected';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
};

const isLoopbackWsUrl = (wsUrl: string): boolean => {
  try {
    const h = new URL(wsUrl).hostname.toLowerCase();
    return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
  } catch {
    return false;
  }
};

export const AgentsModal: React.FC<AgentsModalProps> = ({ isOpen, onClose, onAgentsChanged }) => {
  const popup = usePopup();
  const [agents, setAgents] = useState<RelayAgent[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [createdToken, setCreatedToken] = useState<{ name: string; token: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [guideToggled, setGuideToggled] = useState<boolean | null>(null);

  // Command builder preferences
  const [osTab, setOsTab] = useState<AgentOs>('linux');
  const [linuxArch, setLinuxArch] = useState<LinuxArch>('amd64');
  const [runMode, setRunMode] = useState<RunMode>('foreground');
  const [allowLocal, setAllowLocal] = useState(true);
  const [allowTailscale, setAllowTailscale] = useState(true);
  const [allowLan, setAllowLan] = useState(false);
  const [allowAll, setAllowAll] = useState(false);

  const loadAgents = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.agents.list();
      setAgents(list);
    } catch (err: any) {
      setError(err.message || 'Failed to load private relay agents.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    loadAgents();
    const timer = window.setInterval(loadAgents, 5000);
    return () => window.clearInterval(timer);
  }, [isOpen, loadAgents]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const wsUrl = getWsBaseUrl();
  const showLoopbackHint = isLoopbackWsUrl(wsUrl);

  const scopeFlag = useMemo(() => {
    if (allowAll) return '--allow-all';
    const cidrs: string[] = [];
    if (allowLocal) cidrs.push('127.0.0.1/32', '::1/128');
    if (allowTailscale) cidrs.push('100.64.0.0/10');
    if (allowLan) cidrs.push('192.168.0.0/16', '10.0.0.0/8');

    // Default inside the Go binary is already 127.0.0.1/32,::1/128
    if (allowLocal && !allowTailscale && !allowLan) return '';
    if (cidrs.length === 0) return '';
    return `--allow-cidr ${cidrs.join(',')}`;
  }, [allowAll, allowLocal, allowTailscale, allowLan]);

  const generated = useMemo(() => {
    if (!createdToken) return null;
    const token = createdToken.token;
    const extraFlag = scopeFlag ? ` ${scopeFlag}` : '';

    let binary = 'cyberops-agent-linux-amd64';
    let downloadCmd = '';
    let runCmd = '';
    let note = '';

    if (osTab === 'linux') {
      binary = `cyberops-agent-linux-${linuxArch}`;
      downloadCmd = `curl -fsSL -o ${binary} ${RELEASE_BASE}/${binary} && chmod +x ${binary}`;
      runCmd =
        runMode === 'background'
          ? `nohup ./${binary} --server ${wsUrl} --token ${token}${extraFlag} > ~/cyberops-agent.log 2>&1 &`
          : `./${binary} --server ${wsUrl} --token ${token}${extraFlag}`;
      note =
        runMode === 'background'
          ? 'Logs: tail -f ~/cyberops-agent.log · Stop: pkill -f cyberops-agent'
          : '';
    } else if (osTab === 'termux') {
      binary = 'cyberops-agent-android-arm64';
      downloadCmd = `curl -fsSL -o ${binary} ${RELEASE_BASE}/${binary} && chmod +x ${binary}`;
      runCmd =
        runMode === 'background'
          ? `termux-wake-lock && { nohup ./${binary} --server ${wsUrl} --token ${token}${extraFlag} > ~/cyberops-agent.log 2>&1 & }`
          : `./${binary} --server ${wsUrl} --token ${token}${extraFlag}`;
      note =
        runMode === 'background'
          ? 'Logs: tail -f ~/cyberops-agent.log · Stop: pkill -f cyberops-agent · Tip: set Termux battery usage to Unrestricted.'
          : 'Native Android/Termux ARM64 build (PIE + Android DNS). Tip: set Termux battery usage to Unrestricted for long sessions.';
    } else if (osTab === 'macos') {
      binary = 'cyberops-agent-darwin-arm64';
      downloadCmd = `curl -fsSL -o ${binary} ${RELEASE_BASE}/${binary} && chmod +x ${binary} && xattr -d com.apple.quarantine ${binary} 2>/dev/null || true`;
      runCmd =
        runMode === 'background'
          ? `nohup ./${binary} --server ${wsUrl} --token ${token}${extraFlag} > ~/cyberops-agent.log 2>&1 &`
          : `./${binary} --server ${wsUrl} --token ${token}${extraFlag}`;
      note =
        'Apple Silicon (M1–M4). For older Intel Macs, compile with GOOS=darwin GOARCH=amd64 from agent/.';
    } else {
      binary = 'cyberops-agent-windows-amd64.exe';
      downloadCmd = `Invoke-WebRequest -Uri "${RELEASE_BASE}/${binary}" -OutFile ".\\${binary}"`;
      if (runMode === 'background') {
        const argParts = [`"--server"`, `"${wsUrl}"`, `"--token"`, `"${token}"`];
        if (allowAll) {
          argParts.push(`"--allow-all"`);
        } else if (scopeFlag) {
          const val = scopeFlag.replace('--allow-cidr ', '');
          argParts.push(`"--allow-cidr"`, `"${val}"`);
        }
        runCmd = `Start-Process -WindowStyle Hidden .\\${binary} -ArgumentList ${argParts.join(',')}`;
        note = 'Run in PowerShell. Stop later via Task Manager or: Stop-Process -Name cyberops-agent-windows-amd64';
      } else {
        runCmd = `.\\${binary} --server ${wsUrl} --token ${token}${extraFlag}`;
        note = 'Run in PowerShell inside the folder where you downloaded the .exe.';
      }
    }

    const fullCmd =
      osTab === 'windows'
        ? `${downloadCmd}; ${runCmd}`
        : runMode === 'background' && osTab !== 'termux'
          ? `${downloadCmd} && { ${runCmd} }`
          : `${downloadCmd} && ${runCmd}`;

    return { binary, downloadCmd, runCmd, fullCmd, note };
  }, [createdToken, osTab, linuxArch, runMode, scopeFlag, allowAll, wsUrl]);

  if (!isOpen) return null;

  const copyText = (key: string, value: string) => {
    navigator.clipboard.writeText(value);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1800);
  };

  const toggleScope = (
    key: 'local' | 'tailscale' | 'lan',
    checked: boolean
  ) => {
    const nextLocal = key === 'local' ? checked : allowLocal;
    const nextTailscale = key === 'tailscale' ? checked : allowTailscale;
    const nextLan = key === 'lan' ? checked : allowLan;

    // Ensure at least one preset stays enabled when allowAll is off
    if (!nextLocal && !nextTailscale && !nextLan) {
      setAllowLocal(true);
      setAllowTailscale(false);
      setAllowLan(false);
      return;
    }

    setAllowAll(false);
    setAllowLocal(nextLocal);
    setAllowTailscale(nextTailscale);
    setAllowLan(nextLan);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = newName.trim();
    if (trimmed.length < 2) {
      return setError('Agent name must be at least 2 characters.');
    }

    setCreating(true);
    try {
      const res = await api.agents.create(trimmed);
      setCreatedToken({ name: res.agent.name, token: res.token });
      setNewName('');
      await loadAgents();
      onAgentsChanged?.();
    } catch (err: any) {
      setError(err.message || 'Failed to create relay agent.');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (agent: RelayAgent) => {
    const confirmed = await popup.confirm({
      title: 'REVOKE RELAY AGENT',
      message: (
        <div>
          <p style={{ margin: '0 0 0.5rem 0' }}>
            Revoke <strong>{agent.name}</strong> (<code>{agent.tokenPrefix}...</code>)?
          </p>
          <p style={{ margin: 0, fontSize: '0.8rem', color: '#ff4d79' }}>
            Its active relay tunnel disconnects immediately, and servers routed through it will stop connecting until reassigned.
          </p>
        </div>
      ),
      variant: 'danger',
      badgeText: 'ACCESS REVOCATION',
      confirmText: 'Revoke Agent'
    });
    if (!confirmed) return;

    setError(null);
    try {
      await api.agents.revoke(agent.id);
      if (createdToken?.name === agent.name) {
        setCreatedToken(null);
      }
      await loadAgents();
      onAgentsChanged?.();
    } catch (err: any) {
      setError(err.message || 'Failed to revoke relay agent.');
    }
  };

  const cmdBoxStyle: React.CSSProperties = {
    background: '#050811',
    border: '1px solid rgba(0, 240, 255, 0.2)',
    borderRadius: '6px',
    padding: '0.55rem 0.7rem',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '0.5rem',
    fontFamily: 'var(--font-mono)',
    fontSize: '0.72rem',
    color: 'var(--accent-cyan)',
    overflowX: 'auto'
  };

  const tabBtnStyle = (active: boolean): React.CSSProperties => ({
    padding: '0.32rem 0.65rem',
    borderRadius: '6px',
    border: active ? '1px solid rgba(0, 240, 255, 0.45)' : '1px solid var(--border-subtle)',
    background: active ? 'rgba(0, 240, 255, 0.14)' : 'rgba(15, 23, 42, 0.55)',
    color: active ? '#67e8f9' : 'var(--text-secondary)',
    fontSize: '0.75rem',
    fontWeight: 600,
    fontFamily: 'var(--font-mono)',
    cursor: 'pointer'
  });

  const checkboxLabelStyle = (active: boolean): React.CSSProperties => ({
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.4rem',
    fontSize: '0.75rem',
    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
    background: active ? 'rgba(16, 185, 129, 0.1)' : 'rgba(15, 23, 42, 0.45)',
    border: active ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid var(--border-subtle)',
    borderRadius: '6px',
    padding: '0.3rem 0.55rem',
    cursor: 'pointer',
    userSelect: 'none'
  });

  const isGuideOpen = guideToggled ?? agents.length === 0;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-content large"
        style={{ maxWidth: '720px', width: '100%' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2>
            <Waypoints size={19} color="var(--accent-cyan)" />
            <span>Private Relay Agents</span>
          </h2>
          <button
            type="button"
            className="btn btn-outline btn-icon"
            onClick={onClose}
            style={{ padding: '0.35rem', border: 'none' }}
          >
            <X size={18} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
          {/* Collapsible Quick Guide (auto-expanded for first-time users) */}
          <div
            style={{
              background: 'rgba(0, 240, 255, 0.05)',
              border: '1px solid rgba(0, 240, 255, 0.18)',
              borderRadius: '8px',
              overflow: 'hidden'
            }}
          >
            <button
              type="button"
              onClick={() => setGuideToggled(!isGuideOpen)}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.6rem',
                padding: '0.7rem 0.9rem',
                background: 'transparent',
                border: 'none',
                color: 'var(--text-primary)',
                fontSize: '0.82rem',
                fontWeight: 600,
                cursor: 'pointer',
                textAlign: 'left'
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
                <BookOpen size={15} color="var(--accent-cyan)" />
                <span>Quick Guide: Why use an agent &amp; how to connect</span>
              </span>
              {isGuideOpen ? (
                <ChevronUp size={15} color="var(--text-muted)" />
              ) : (
                <ChevronDown size={15} color="var(--text-muted)" />
              )}
            </button>

            {isGuideOpen && (
              <div
                style={{
                  padding: '0 0.9rem 0.85rem 0.9rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.65rem',
                  fontSize: '0.8rem',
                  color: 'var(--text-secondary)',
                  lineHeight: 1.48,
                  borderTop: '1px solid rgba(0, 240, 255, 0.1)'
                }}
              >
                <div style={{ paddingTop: '0.65rem' }}>
                  <strong style={{ color: 'var(--text-primary)' }}>Why do you need it?</strong>{' '}
                  Cloud servers can&apos;t reach devices inside your private <strong>Tailscale</strong>, <strong>ZeroTier</strong>, <strong>WireGuard</strong>, or <strong>home Wi-Fi/NAT</strong>. A relay agent makes a single encrypted <em>outbound</em> connection to CyberOps so you never open router ports or share VPN keys.
                </div>

                <ol style={{ margin: 0, paddingLeft: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                  <li>
                    <strong style={{ color: 'var(--text-primary)' }}>Create an agent below</strong> (e.g. <em>Home Tailnet Bridge</em>) to generate a one-time pairing command.
                  </li>
                  <li>
                    <strong style={{ color: 'var(--text-primary)' }}>Run it on one device</strong> inside that private network. Choose your OS &amp; access scope — one running agent can reach every allowed device on that Tailscale or LAN.
                  </li>
                  <li>
                    <strong style={{ color: 'var(--text-primary)' }}>Add your server</strong> using <strong>Connection Mode → Via Private Agent</strong>, pick this agent, and enter the private IP (e.g. <code>100.x.x.x</code> or <code>127.0.0.1</code> for the agent&apos;s own machine).
                  </li>
                </ol>

                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.45rem', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                  <ShieldCheck size={14} color="var(--accent-emerald)" style={{ flexShrink: 0, marginTop: '2px' }} />
                  <span>
                    Tokens are SHA-256 hashed at rest, scoped strictly to your account, and SSH stays end-to-end encrypted. Revoke an agent anytime to disconnect it immediately.
                  </span>
                </div>
              </div>
            )}
          </div>

          {error && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem',
                background: 'rgba(255, 51, 102, 0.14)',
                border: '1px solid rgba(255, 51, 102, 0.35)',
                color: '#ff6699',
                padding: '8px 12px',
                borderRadius: '6px',
                fontSize: '0.8rem',
                fontFamily: 'var(--font-mono)'
              }}
            >
              <AlertCircle size={15} />
              <span>{error}</span>
            </div>
          )}

          {/* Create Agent Form */}
          <form
            onSubmit={handleCreate}
            style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', alignItems: 'center' }}
          >
            <input
              type="text"
              className="form-control"
              style={{ flex: 1, minWidth: '200px' }}
              placeholder="Agent name (e.g. Home Tailnet Bridge)"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              maxLength={100}
              required
            />
            <button type="submit" className="btn btn-primary btn-sm" disabled={creating}>
              <Plus size={15} />
              <span>{creating ? 'Creating...' : 'Create Agent'}</span>
            </button>
            <button
              type="button"
              className="btn btn-outline btn-icon btn-sm"
              title="Refresh status"
              onClick={loadAgents}
              disabled={loading}
              style={{ padding: '0.42rem' }}
            >
              <RefreshCw size={14} className={loading ? 'spinning' : ''} />
            </button>
          </form>

          {/* One-time pairing command builder */}
          {createdToken && generated && (
            <div
              style={{
                background: 'rgba(16, 185, 129, 0.07)',
                border: '1px solid rgba(16, 185, 129, 0.32)',
                borderRadius: '10px',
                padding: '0.95rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.75rem'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                <strong style={{ color: '#34d399', fontSize: '0.84rem', fontFamily: 'var(--font-mono)' }}>
                  Pairing setup for "{createdToken.name}" — token shown once
                </strong>
                <button
                  type="button"
                  onClick={() => setCreatedToken(null)}
                  style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'flex' }}
                  aria-label="Dismiss pairing instructions"
                >
                  <X size={14} />
                </button>
              </div>

              {showLoopbackHint && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '0.45rem',
                    fontSize: '0.74rem',
                    color: '#fcd34d',
                    background: 'rgba(245, 158, 11, 0.1)',
                    border: '1px solid rgba(245, 158, 11, 0.3)',
                    borderRadius: '6px',
                    padding: '0.5rem 0.65rem'
                  }}
                >
                  <Info size={14} style={{ flexShrink: 0, marginTop: '1px' }} />
                  <span>
                    Local dev detected (<code>{wsUrl}</code>). If running the agent on a different device, replace <code>{wsUrl}</code> with your computer&apos;s LAN IP on port <code>8080</code> (or your deployed <code>wss://</code> backend URL).
                  </span>
                </div>
              )}

              {/* OS Tabs + Architecture / Mode */}
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.6rem', flexWrap: 'wrap', alignItems: 'center' }}>
                <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                  {(
                    [
                      ['linux', 'Linux'],
                      ['termux', 'Termux'],
                      ['macos', 'macOS'],
                      ['windows', 'Windows']
                    ] as [AgentOs, string][]
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      style={tabBtnStyle(osTab === id)}
                      onClick={() => setOsTab(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div style={{ display: 'flex', gap: '0.35rem', alignItems: 'center', flexWrap: 'wrap' }}>
                  {osTab === 'linux' && (
                    <>
                      <button
                        type="button"
                        style={tabBtnStyle(linuxArch === 'amd64')}
                        onClick={() => setLinuxArch('amd64')}
                      >
                        x86_64
                      </button>
                      <button
                        type="button"
                        style={tabBtnStyle(linuxArch === 'arm64')}
                        onClick={() => setLinuxArch('arm64')}
                      >
                        ARM64
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    style={tabBtnStyle(runMode === 'foreground')}
                    onClick={() => setRunMode('foreground')}
                  >
                    Foreground
                  </button>
                  <button
                    type="button"
                    style={tabBtnStyle(runMode === 'background')}
                    onClick={() => setRunMode('background')}
                  >
                    Background
                  </button>
                </div>
              </div>

              {/* Plain-English Access Scope Presets */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                  What should this agent be allowed to reach?
                </span>
                <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                  <label style={checkboxLabelStyle(!allowAll && allowLocal)}>
                    <input
                      type="checkbox"
                      checked={!allowAll && allowLocal}
                      onChange={(e) => toggleScope('local', e.target.checked)}
                    />
                    <span>This machine only</span>
                  </label>
                  <label style={checkboxLabelStyle(!allowAll && allowTailscale)}>
                    <input
                      type="checkbox"
                      checked={!allowAll && allowTailscale}
                      onChange={(e) => toggleScope('tailscale', e.target.checked)}
                    />
                    <span>Tailscale devices</span>
                  </label>
                  <label style={checkboxLabelStyle(!allowAll && allowLan)}>
                    <input
                      type="checkbox"
                      checked={!allowAll && allowLan}
                      onChange={(e) => toggleScope('lan', e.target.checked)}
                    />
                    <span>Home / Local LAN</span>
                  </label>
                  <label style={checkboxLabelStyle(allowAll)}>
                    <input
                      type="checkbox"
                      checked={allowAll}
                      onChange={(e) => setAllowAll(e.target.checked)}
                    />
                    <span>Allow all (advanced)</span>
                  </label>
                </div>
              </div>

              {/* Step 1: Download & Run One-Liner */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.72rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                  <Download size={12} />
                  <span>One-line download &amp; start:</span>
                </div>
                <div style={cmdBoxStyle}>
                  <code style={{ whiteSpace: 'nowrap' }}>{generated.fullCmd}</code>
                  <button
                    type="button"
                    className="btn btn-outline btn-xs"
                    onClick={() => copyText('full', generated.fullCmd)}
                    style={{ flexShrink: 0 }}
                    title="Copy full command"
                  >
                    {copiedKey === 'full' ? <Check size={12} /> : <Copy size={12} />}
                  </button>
                </div>
              </div>

              {/* Step 2: Run-only (if already downloaded) */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.72rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                  <Terminal size={12} />
                  <span>Already downloaded? Run only:</span>
                </div>
                <div style={cmdBoxStyle}>
                  <code style={{ whiteSpace: 'nowrap' }}>{generated.runCmd}</code>
                  <button
                    type="button"
                    className="btn btn-outline btn-xs"
                    onClick={() => copyText('run', generated.runCmd)}
                    style={{ flexShrink: 0 }}
                    title="Copy run command"
                  >
                    {copiedKey === 'run' ? <Check size={12} /> : <Copy size={12} />}
                  </button>
                </div>
              </div>

              {generated.note && (
                <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                  {generated.note}
                </div>
              )}
            </div>
          )}

          {/* Agent list */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
            {agents.length === 0 ? (
              <div
                style={{
                  textAlign: 'center',
                  padding: '2rem 1rem',
                  border: '1px dashed var(--border-subtle)',
                  borderRadius: '8px',
                  color: 'var(--text-muted)',
                  fontSize: '0.84rem'
                }}
              >
                No private relay agents yet. Create one above to connect private/Tailscale servers.
              </div>
            ) : (
              agents.map((agent) => (
                <div
                  key={agent.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.75rem',
                    padding: '0.7rem 0.9rem',
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: '8px',
                    flexWrap: 'wrap'
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <strong style={{ color: 'var(--text-primary)', fontSize: '0.88rem' }}>{agent.name}</strong>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          fontSize: '0.68rem',
                          fontFamily: 'var(--font-mono)',
                          fontWeight: 700,
                          padding: '2px 7px',
                          borderRadius: '999px',
                          background: agent.online ? 'rgba(16, 185, 129, 0.14)' : 'rgba(148, 163, 184, 0.12)',
                          color: agent.online ? '#34d399' : 'var(--text-muted)',
                          border: agent.online ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid rgba(148, 163, 184, 0.25)'
                        }}
                      >
                        <span
                          style={{
                            width: '6px',
                            height: '6px',
                            borderRadius: '50%',
                            background: agent.online ? '#10b981' : '#64748b'
                          }}
                        />
                        {agent.online ? 'ONLINE' : 'OFFLINE'}
                      </span>
                    </div>
                    <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                      Token: {agent.tokenPrefix}… &middot; Last seen: {formatLastSeen(agent.lastSeenAt)}
                    </span>
                  </div>

                  <button
                    type="button"
                    className="btn btn-danger btn-xs"
                    onClick={() => handleRevoke(agent)}
                  >
                    <Trash2 size={13} />
                    <span>Revoke</span>
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-outline" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
