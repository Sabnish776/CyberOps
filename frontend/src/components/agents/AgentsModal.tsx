import React, { useEffect, useState, useCallback } from 'react';
import {
  X,
  Waypoints,
  Plus,
  Copy,
  Check,
  Trash2,
  RefreshCw,
  AlertCircle,
  ShieldCheck
} from 'lucide-react';
import { RelayAgent } from '../../types';
import { api, getWsBaseUrl } from '../../api/client';
import { usePopup } from '../../context/PopupContext';

interface AgentsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAgentsChanged?: () => void;
}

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

export const AgentsModal: React.FC<AgentsModalProps> = ({ isOpen, onClose, onAgentsChanged }) => {
  const popup = usePopup();
  const [agents, setAgents] = useState<RelayAgent[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [createdToken, setCreatedToken] = useState<{ name: string; token: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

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

  if (!isOpen) return null;

  const wsUrl = getWsBaseUrl();

  const copyText = (key: string, value: string) => {
    navigator.clipboard.writeText(value);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1800);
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

  const standaloneCmd = createdToken
    ? `./cyberops-agent --server ${wsUrl} --token ${createdToken.token}`
    : '';
  const tailscaleCmd = createdToken
    ? `./cyberops-agent --server ${wsUrl} --token ${createdToken.token} --allow-cidr 100.64.0.0/10,192.168.1.0/24`
    : '';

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
    fontSize: '0.73rem',
    color: 'var(--accent-cyan)',
    overflowX: 'auto'
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-content large"
        style={{ maxWidth: '680px', width: '100%' }}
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
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '0.6rem',
              fontSize: '0.82rem',
              color: 'var(--text-secondary)',
              background: 'rgba(0, 240, 255, 0.05)',
              border: '1px solid rgba(0, 240, 255, 0.16)',
              borderRadius: '8px',
              padding: '0.75rem 0.9rem'
            }}
          >
            <ShieldCheck size={17} color="var(--accent-cyan)" style={{ flexShrink: 0, marginTop: '2px' }} />
            <span>
              Run one tiny outbound Go binary (<code>agent/</code>) inside your Tailscale, ZeroTier, WireGuard, or home LAN.
              No inbound ports required, tokens are SHA-256 hashed at rest, and only your account can route through your agents.
            </span>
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

          {/* One-time pairing token display */}
          {createdToken && (
            <div
              style={{
                background: 'rgba(16, 185, 129, 0.08)',
                border: '1px solid rgba(16, 185, 129, 0.35)',
                borderRadius: '8px',
                padding: '0.9rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.65rem'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                <strong style={{ color: '#34d399', fontSize: '0.84rem', fontFamily: 'var(--font-mono)' }}>
                  Pairing token for "{createdToken.name}" — shown only once
                </strong>
                <button
                  type="button"
                  onClick={() => setCreatedToken(null)}
                  style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'flex' }}
                >
                  <X size={14} />
                </button>
              </div>

              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                Single machine (127.0.0.1 only):
              </div>
              <div style={cmdBoxStyle}>
                <code style={{ whiteSpace: 'nowrap' }}>{standaloneCmd}</code>
                <button
                  type="button"
                  className="btn btn-outline btn-xs"
                  onClick={() => copyText('standalone', standaloneCmd)}
                  style={{ flexShrink: 0 }}
                >
                  {copiedKey === 'standalone' ? <Check size={12} /> : <Copy size={12} />}
                </button>
              </div>

              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                Bridge for Tailscale / home LAN:
              </div>
              <div style={cmdBoxStyle}>
                <code style={{ whiteSpace: 'nowrap' }}>{tailscaleCmd}</code>
                <button
                  type="button"
                  className="btn btn-outline btn-xs"
                  onClick={() => copyText('tailscale', tailscaleCmd)}
                  style={{ flexShrink: 0 }}
                >
                  {copiedKey === 'tailscale' ? <Check size={12} /> : <Copy size={12} />}
                </button>
              </div>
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
