import React, { useEffect, useState, useCallback } from 'react';
import {
  Shield,
  Users,
  Search,
  RefreshCw,
  KeyRound,
  Trash2,
  UserCheck,
  UserX,
  ArrowUpCircle,
  ArrowDownCircle,
  ScrollText,
  X,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  Server
} from 'lucide-react';
import { AdminUser, AuditLogEntry, User } from '../../types';
import { api } from '../../api/client';
import { usePopup } from '../../context/PopupContext';

interface AdminWorkspaceProps {
  currentUser: User | null;
  isVisible: boolean;
}

type AdminTab = 'users' | 'audit';

const formatDateTime = (iso?: string): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
};

const formatDate = (iso?: string): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });
};

export const AdminWorkspace: React.FC<AdminWorkspaceProps> = ({ currentUser, isVisible }) => {
  const popup = usePopup();
  const [activeTab, setActiveTab] = useState<AdminTab>('users');
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [logQuery, setLogQuery] = useState('');
  const [busyUserId, setBusyUserId] = useState<number | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Reset password modal state
  const [resetTarget, setResetTarget] = useState<AdminUser | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [resetSaving, setResetSaving] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setLoadingUsers(true);
    try {
      const data = await api.admin.listUsers();
      setUsers(data);
    } catch (err: any) {
      setBanner({ type: 'error', text: err.message || 'Failed to load users.' });
    } finally {
      setLoadingUsers(false);
    }
  }, []);

  const loadAuditLogs = useCallback(async () => {
    setLoadingLogs(true);
    try {
      const data = await api.admin.listAuditLogs();
      setAuditLogs(data);
    } catch (err: any) {
      setBanner({ type: 'error', text: err.message || 'Failed to load audit logs.' });
    } finally {
      setLoadingLogs(false);
    }
  }, []);

  useEffect(() => {
    if (isVisible && currentUser?.role === 'ADMIN') {
      loadUsers();
      loadAuditLogs();
    }
  }, [isVisible, currentUser?.role, loadUsers, loadAuditLogs]);

  const handleRefresh = () => {
    setBanner(null);
    if (activeTab === 'users') {
      loadUsers();
    } else {
      loadAuditLogs();
    }
  };

  const handleToggleRole = async (target: AdminUser) => {
    const nextRole = target.role === 'ADMIN' ? 'USER' : 'ADMIN';
    const confirmed = await popup.confirm({
      title: nextRole === 'ADMIN' ? 'PROMOTE TO ADMIN' : 'DEMOTE TO USER',
      message: (
        <div>
          <p style={{ margin: '0 0 0.5rem 0' }}>
            Change role for <strong>{target.name}</strong> ({target.email}) from{' '}
            <strong>{target.role}</strong> to <strong>{nextRole}</strong>?
          </p>
          <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-muted)' }}>
            {nextRole === 'ADMIN'
              ? 'This user will gain access to User Management and Audit Logs.'
              : 'This user will lose access to the Admin Console immediately.'}
          </p>
        </div>
      ),
      variant: nextRole === 'ADMIN' ? 'warning' : 'danger',
      badgeText: 'ACCESS CONTROL',
      confirmText: nextRole === 'ADMIN' ? 'Promote to Admin' : 'Demote to User'
    });
    if (!confirmed) return;

    setBusyUserId(target.id);
    setBanner(null);
    try {
      const updated = await api.admin.updateRole(target.id, nextRole);
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      setBanner({ type: 'success', text: `Updated ${updated.email} to ${updated.role}.` });
      loadAuditLogs();
    } catch (err: any) {
      setBanner({ type: 'error', text: err.message || 'Failed to update role.' });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleToggleStatus = async (target: AdminUser) => {
    const nextEnabled = !target.enabled;
    const confirmed = await popup.confirm({
      title: nextEnabled ? 'ENABLE USER ACCOUNT' : 'DISABLE USER ACCOUNT',
      message: (
        <div>
          <p style={{ margin: '0 0 0.5rem 0' }}>
            {nextEnabled ? 'Re-enable' : 'Suspend'}{' '}
            <strong>{target.name}</strong> ({target.email})?
          </p>
          {!nextEnabled && (
            <div
              style={{
                fontSize: '0.8rem',
                color: '#ff4d79',
                background: 'rgba(255, 51, 102, 0.1)',
                padding: '8px 12px',
                borderRadius: '4px',
                border: '1px solid rgba(255, 51, 102, 0.25)'
              }}
            >
              Active API access, SSH sessions, and open tunnels for this user will be terminated immediately.
            </div>
          )}
        </div>
      ),
      variant: nextEnabled ? 'warning' : 'danger',
      badgeText: nextEnabled ? 'REACTIVATION' : 'ACCOUNT SUSPENSION',
      confirmText: nextEnabled ? 'Enable User' : 'Disable User'
    });
    if (!confirmed) return;

    setBusyUserId(target.id);
    setBanner(null);
    try {
      const updated = await api.admin.updateStatus(target.id, nextEnabled);
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      setBanner({
        type: 'success',
        text: `${updated.email} is now ${updated.enabled ? 'active' : 'disabled'}.`
      });
      loadAuditLogs();
    } catch (err: any) {
      setBanner({ type: 'error', text: err.message || 'Failed to update account status.' });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleDeleteUser = async (target: AdminUser) => {
    const confirmed = await popup.confirm({
      title: 'DELETE USER ACCOUNT',
      message: (
        <div>
          <p style={{ margin: '0 0 0.5rem 0' }}>
            Permanently delete <strong>{target.name}</strong> ({target.email})?
          </p>
          <div
            style={{
              fontSize: '0.8rem',
              color: '#ff4d79',
              background: 'rgba(255, 51, 102, 0.1)',
              padding: '8px 12px',
              borderRadius: '4px',
              border: '1px solid rgba(255, 51, 102, 0.25)'
            }}
          >
            This permanently deletes their {target.serverCount} server profile(s), encrypted credentials,
            tunnels, groups, tags, and terminates all active SSH sessions.
          </div>
        </div>
      ),
      variant: 'danger',
      badgeText: 'IRREVERSIBLE ACTION',
      confirmText: 'Delete User'
    });
    if (!confirmed) return;

    setBusyUserId(target.id);
    setBanner(null);
    try {
      await api.admin.deleteUser(target.id);
      setUsers((prev) => prev.filter((u) => u.id !== target.id));
      setBanner({ type: 'success', text: `Deleted user ${target.email}.` });
      loadAuditLogs();
    } catch (err: any) {
      setBanner({ type: 'error', text: err.message || 'Failed to delete user.' });
    } finally {
      setBusyUserId(null);
    }
  };

  const openResetModal = (target: AdminUser) => {
    setResetTarget(target);
    setResetPasswordValue('');
    setShowResetPassword(false);
    setResetError(null);
  };

  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetError(null);

    if (resetPasswordValue.length < 6) {
      return setResetError('New password must be at least 6 characters.');
    }

    setResetSaving(true);
    try {
      await api.admin.resetPassword(resetTarget.id, resetPasswordValue);
      setBanner({ type: 'success', text: `Password reset for ${resetTarget.email}.` });
      setResetTarget(null);
      setResetPasswordValue('');
      loadAuditLogs();
    } catch (err: any) {
      setResetError(err.message || 'Failed to reset password.');
    } finally {
      setResetSaving(false);
    }
  };

  const adminCount = users.filter((u) => u.role === 'ADMIN').length;
  const activeCount = users.filter((u) => u.enabled).length;
  const disabledCount = users.length - activeCount;

  const filteredUsers = users.filter((u) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      u.name.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.role.toLowerCase().includes(q)
    );
  });

  const filteredLogs = auditLogs.filter((l) => {
    const q = logQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      l.action.toLowerCase().includes(q) ||
      l.result.toLowerCase().includes(q) ||
      (l.details || '').toLowerCase().includes(q) ||
      (l.serverName || '').toLowerCase().includes(q) ||
      String(l.userId ?? '').includes(q)
    );
  });

  const statCardStyle: React.CSSProperties = {
    flex: '1 1 150px',
    background: 'var(--bg-card)',
    border: '1px solid var(--border-subtle)',
    borderRadius: '10px',
    padding: '0.85rem 1rem',
    display: 'flex',
    flexDirection: 'column',
    gap: '0.25rem'
  };

  const thStyle: React.CSSProperties = {
    textAlign: 'left',
    padding: '0.7rem 0.9rem',
    fontSize: '0.72rem',
    fontFamily: 'var(--font-mono)',
    color: 'var(--text-muted)',
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
    borderBottom: '1px solid var(--border-subtle)',
    whiteSpace: 'nowrap'
  };

  const tdStyle: React.CSSProperties = {
    padding: '0.75rem 0.9rem',
    fontSize: '0.84rem',
    borderBottom: '1px solid rgba(255, 255, 255, 0.05)',
    verticalAlign: 'middle'
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      {/* Header */}
      <div className="dashboard-header" style={{ marginBottom: 0 }}>
        <div className="dashboard-headline">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <h1>
              <Shield size={22} color="var(--accent-cyan)" />
              <span>Admin Console</span>
            </h1>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={handleRefresh}
              disabled={loadingUsers || loadingLogs}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.75rem' }}
            >
              <RefreshCw size={12} className={loadingUsers || loadingLogs ? 'spinning' : ''} />
              <span>Refresh</span>
            </button>
          </div>
          <p>Manage CyberOps user accounts, roles, access status, password resets, and recent audit events.</p>
        </div>

        <div className="pill-selector">
          <div
            className={`pill-option ${activeTab === 'users' ? 'active' : ''}`}
            onClick={() => setActiveTab('users')}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '0.45rem 0.9rem' }}
          >
            <Users size={14} />
            <span>Users ({users.length})</span>
          </div>
          <div
            className={`pill-option ${activeTab === 'audit' ? 'active' : ''}`}
            onClick={() => setActiveTab('audit')}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '0.45rem 0.9rem' }}
          >
            <ScrollText size={14} />
            <span>Audit Logs</span>
          </div>
        </div>
      </div>

      {/* KPI Strip */}
      <div style={{ display: 'flex', gap: '0.85rem', flexWrap: 'wrap' }}>
        <div style={statCardStyle}>
          <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>TOTAL USERS</span>
          <span style={{ fontSize: '1.45rem', fontWeight: 700, color: 'var(--text-primary)' }}>{users.length}</span>
        </div>
        <div style={statCardStyle}>
          <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>ADMINISTRATORS</span>
          <span style={{ fontSize: '1.45rem', fontWeight: 700, color: 'var(--accent-cyan)' }}>{adminCount}</span>
        </div>
        <div style={statCardStyle}>
          <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>ACTIVE</span>
          <span style={{ fontSize: '1.45rem', fontWeight: 700, color: 'var(--accent-emerald)' }}>{activeCount}</span>
        </div>
        <div style={statCardStyle}>
          <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>DISABLED</span>
          <span style={{ fontSize: '1.45rem', fontWeight: 700, color: disabledCount > 0 ? '#ff6699' : 'var(--text-secondary)' }}>
            {disabledCount}
          </span>
        </div>
      </div>

      {/* Banner */}
      {banner && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem',
            padding: '10px 14px',
            borderRadius: '8px',
            fontSize: '0.82rem',
            fontFamily: 'var(--font-mono)',
            background: banner.type === 'success' ? 'rgba(16, 185, 129, 0.14)' : 'rgba(255, 51, 102, 0.14)',
            border: banner.type === 'success' ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid rgba(255, 51, 102, 0.35)',
            color: banner.type === 'success' ? '#34d399' : '#ff6699'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            {banner.type === 'success' ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
            <span>{banner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            style={{ background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', display: 'flex' }}
          >
            <X size={15} />
          </button>
        </div>
      )}

      {activeTab === 'users' ? (
        <>
          <div className="search-filter-bar" style={{ marginBottom: 0 }}>
            <div className="search-input-wrapper">
              <Search size={16} className="search-icon" />
              <input
                type="text"
                className="search-input"
                placeholder="Search users by name, email, or role..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
          </div>

          <div
            style={{
              background: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '12px',
              overflowX: 'auto'
            }}
          >
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={thStyle}>User</th>
                  <th style={thStyle}>Role</th>
                  <th style={thStyle}>Status</th>
                  <th style={thStyle}>Servers</th>
                  <th style={thStyle}>Joined</th>
                  <th style={{ ...thStyle, textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {loadingUsers && users.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ ...tdStyle, textAlign: 'center', padding: '2.5rem', color: 'var(--text-muted)' }}>
                      Loading users...
                    </td>
                  </tr>
                ) : filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ ...tdStyle, textAlign: 'center', padding: '2.5rem', color: 'var(--text-muted)' }}>
                      No matching users found.
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map((u) => {
                    const isSelf = currentUser?.id === u.id;
                    const isBusy = busyUserId === u.id;
                    return (
                      <tr key={u.id}>
                        <td style={tdStyle}>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                            <div style={{ fontWeight: 600, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <span>{u.name}</span>
                              {isSelf && (
                                <span
                                  style={{
                                    fontSize: '0.65rem',
                                    fontFamily: 'var(--font-mono)',
                                    padding: '1px 6px',
                                    borderRadius: '4px',
                                    background: 'rgba(0, 240, 255, 0.12)',
                                    color: 'var(--accent-cyan)',
                                    border: '1px solid rgba(0, 240, 255, 0.25)'
                                  }}
                                >
                                  YOU
                                </span>
                              )}
                            </div>
                            <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                              {u.email}
                            </span>
                          </div>
                        </td>
                        <td style={tdStyle}>
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              fontSize: '0.72rem',
                              fontFamily: 'var(--font-mono)',
                              fontWeight: 600,
                              padding: '3px 8px',
                              borderRadius: '999px',
                              background: u.role === 'ADMIN' ? 'rgba(0, 240, 255, 0.14)' : 'rgba(148, 163, 184, 0.12)',
                              color: u.role === 'ADMIN' ? 'var(--accent-cyan)' : 'var(--text-secondary)',
                              border: u.role === 'ADMIN' ? '1px solid rgba(0, 240, 255, 0.35)' : '1px solid rgba(148, 163, 184, 0.25)'
                            }}
                          >
                            {u.role === 'ADMIN' && <Shield size={11} />}
                            {u.role}
                          </span>
                        </td>
                        <td style={tdStyle}>
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              fontSize: '0.72rem',
                              fontFamily: 'var(--font-mono)',
                              fontWeight: 600,
                              padding: '3px 8px',
                              borderRadius: '999px',
                              background: u.enabled ? 'rgba(16, 185, 129, 0.14)' : 'rgba(255, 51, 102, 0.14)',
                              color: u.enabled ? '#34d399' : '#ff6699',
                              border: u.enabled ? '1px solid rgba(16, 185, 129, 0.3)' : '1px solid rgba(255, 51, 102, 0.3)'
                            }}
                          >
                            {u.enabled ? 'ACTIVE' : 'DISABLED'}
                          </span>
                        </td>
                        <td style={tdStyle}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontFamily: 'var(--font-mono)', color: 'var(--text-secondary)' }}>
                            <Server size={13} color="var(--text-muted)" />
                            {u.serverCount}
                          </span>
                        </td>
                        <td style={{ ...tdStyle, fontFamily: 'var(--font-mono)', fontSize: '0.78rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                          {formatDate(u.createdAt)}
                        </td>
                        <td style={{ ...tdStyle, textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'inline-flex', gap: '0.4rem' }}>
                            <button
                              type="button"
                              className="btn btn-outline btn-icon btn-sm"
                              title={u.role === 'ADMIN' ? 'Demote to USER' : 'Promote to ADMIN'}
                              disabled={isSelf || isBusy}
                              onClick={() => handleToggleRole(u)}
                              style={{ padding: '0.35rem' }}
                            >
                              {u.role === 'ADMIN' ? <ArrowDownCircle size={15} /> : <ArrowUpCircle size={15} color="var(--accent-cyan)" />}
                            </button>
                            <button
                              type="button"
                              className="btn btn-outline btn-icon btn-sm"
                              title={u.enabled ? 'Disable user' : 'Enable user'}
                              disabled={isSelf || isBusy}
                              onClick={() => handleToggleStatus(u)}
                              style={{ padding: '0.35rem' }}
                            >
                              {u.enabled ? <UserX size={15} color="#f59e0b" /> : <UserCheck size={15} color="#34d399" />}
                            </button>
                            <button
                              type="button"
                              className="btn btn-outline btn-icon btn-sm"
                              title="Reset password"
                              disabled={isBusy}
                              onClick={() => openResetModal(u)}
                              style={{ padding: '0.35rem' }}
                            >
                              <KeyRound size={15} color="var(--accent-cyan)" />
                            </button>
                            <button
                              type="button"
                              className="btn btn-outline btn-icon btn-sm"
                              title="Delete user"
                              disabled={isSelf || isBusy}
                              onClick={() => handleDeleteUser(u)}
                              style={{ padding: '0.35rem' }}
                            >
                              <Trash2 size={15} color={isSelf ? 'var(--text-muted)' : '#ff4d79'} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <>
          <div className="search-filter-bar" style={{ marginBottom: 0 }}>
            <div className="search-input-wrapper">
              <Search size={16} className="search-icon" />
              <input
                type="text"
                className="search-input"
                placeholder="Filter logs by action, result, user ID, server, or details..."
                value={logQuery}
                onChange={(e) => setLogQuery(e.target.value)}
              />
            </div>
          </div>

          <div
            style={{
              background: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '12px',
              overflowX: 'auto'
            }}
          >
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={thStyle}>Time</th>
                  <th style={thStyle}>Action</th>
                  <th style={thStyle}>Result</th>
                  <th style={thStyle}>User ID</th>
                  <th style={thStyle}>Server</th>
                  <th style={thStyle}>Details</th>
                </tr>
              </thead>
              <tbody>
                {loadingLogs && auditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ ...tdStyle, textAlign: 'center', padding: '2.5rem', color: 'var(--text-muted)' }}>
                      Loading audit logs...
                    </td>
                  </tr>
                ) : filteredLogs.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ ...tdStyle, textAlign: 'center', padding: '2.5rem', color: 'var(--text-muted)' }}>
                      No matching audit events found.
                    </td>
                  </tr>
                ) : (
                  filteredLogs.map((log) => (
                    <tr key={log.id}>
                      <td style={{ ...tdStyle, fontFamily: 'var(--font-mono)', fontSize: '0.75rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                        {formatDateTime(log.timestamp)}
                      </td>
                      <td style={{ ...tdStyle, fontFamily: 'var(--font-mono)', fontSize: '0.76rem', color: 'var(--accent-cyan)', whiteSpace: 'nowrap' }}>
                        {log.action}
                      </td>
                      <td style={tdStyle}>
                        <span
                          style={{
                            fontSize: '0.68rem',
                            fontFamily: 'var(--font-mono)',
                            fontWeight: 600,
                            padding: '2px 7px',
                            borderRadius: '999px',
                            background: log.result === 'SUCCESS' ? 'rgba(16, 185, 129, 0.14)' : 'rgba(255, 51, 102, 0.14)',
                            color: log.result === 'SUCCESS' ? '#34d399' : '#ff6699'
                          }}
                        >
                          {log.result}
                        </span>
                      </td>
                      <td style={{ ...tdStyle, fontFamily: 'var(--font-mono)', color: 'var(--text-secondary)' }}>
                        {log.userId != null ? `#${log.userId}` : '—'}
                      </td>
                      <td style={{ ...tdStyle, fontFamily: 'var(--font-mono)', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                        {log.serverName || '—'}
                      </td>
                      <td style={{ ...tdStyle, fontSize: '0.78rem', color: 'var(--text-secondary)', maxWidth: '380px' }}>
                        {log.details || '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Reset Password Modal */}
      {resetTarget && (
        <div className="modal-overlay" onClick={() => !resetSaving && setResetTarget(null)}>
          <div
            className="modal-content"
            style={{ maxWidth: '420px', width: '100%' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h2>
                <KeyRound size={18} color="var(--accent-cyan)" />
                <span>Reset User Password</span>
              </h2>
              <button
                type="button"
                className="btn btn-outline btn-icon"
                onClick={() => setResetTarget(null)}
                disabled={resetSaving}
                style={{ padding: '0.35rem', border: 'none' }}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleResetPasswordSubmit}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                  Set a temporary password for <strong>{resetTarget.name}</strong> ({resetTarget.email}).
                </p>

                {resetError && (
                  <div
                    style={{
                      background: 'rgba(255, 51, 102, 0.14)',
                      border: '1px solid rgba(255, 51, 102, 0.35)',
                      color: '#ff6699',
                      padding: '8px 12px',
                      borderRadius: '6px',
                      fontSize: '0.8rem',
                      fontFamily: 'var(--font-mono)'
                    }}
                  >
                    {resetError}
                  </div>
                )}

                <div className="form-group">
                  <label htmlFor="admin-reset-password">NEW PASSWORD</label>
                  <div style={{ position: 'relative' }}>
                    <input
                      id="admin-reset-password"
                      type={showResetPassword ? 'text' : 'password'}
                      className="form-control"
                      style={{ width: '100%', paddingRight: '38px' }}
                      value={resetPasswordValue}
                      onChange={(e) => setResetPasswordValue(e.target.value)}
                      placeholder="At least 6 characters"
                      minLength={6}
                      maxLength={128}
                      autoComplete="new-password"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowResetPassword((v) => !v)}
                      style={{
                        position: 'absolute',
                        right: '10px',
                        top: '50%',
                        transform: 'translateY(-50%)',
                        background: 'transparent',
                        border: 'none',
                        color: 'var(--text-muted)',
                        cursor: 'pointer',
                        display: 'flex'
                      }}
                    >
                      {showResetPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => setResetTarget(null)}
                  disabled={resetSaving}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={resetSaving}>
                  {resetSaving ? 'Resetting...' : 'Reset Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
