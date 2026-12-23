import React, { useEffect, useState } from 'react';
import {
  X,
  User as UserIcon,
  Mail,
  Lock,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Eye,
  EyeOff,
  Calendar
} from 'lucide-react';
import { User } from '../../types';
import { api } from '../../api/client';

interface ProfileModalProps {
  isOpen: boolean;
  user: User | null;
  onClose: () => void;
  onUserUpdated: (user: User) => void;
}

type ProfileTab = 'details' | 'password';

const formatDate = (iso?: string): string | null => {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });
};

const getPasswordStrength = (pwd: string): { label: string; color: string; percent: number } => {
  if (!pwd) return { label: '', color: 'transparent', percent: 0 };
  let score = 0;
  if (pwd.length >= 6) score += 1;
  if (pwd.length >= 10) score += 1;
  if (/[A-Z]/.test(pwd) && /[a-z]/.test(pwd)) score += 1;
  if (/\d/.test(pwd)) score += 1;
  if (/[^A-Za-z0-9]/.test(pwd)) score += 1;

  if (score <= 1) return { label: 'Weak', color: '#ff4d79', percent: 25 };
  if (score === 2) return { label: 'Fair', color: '#f59e0b', percent: 50 };
  if (score === 3 || score === 4) return { label: 'Good', color: '#00f0ff', percent: 75 };
  return { label: 'Strong', color: '#10b981', percent: 100 };
};

export const ProfileModal: React.FC<ProfileModalProps> = ({
  isOpen,
  user,
  onClose,
  onUserUpdated
}) => {
  const [activeTab, setActiveTab] = useState<ProfileTab>('details');

  // Profile details state
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [emailConfirmPassword, setEmailConfirmPassword] = useState('');
  const [showEmailPassword, setShowEmailPassword] = useState(false);

  // Password change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Feedback state
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && user) {
      setName(user.name);
      setEmail(user.email);
      setEmailConfirmPassword('');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowEmailPassword(false);
      setShowCurrentPassword(false);
      setShowNewPassword(false);
      setShowConfirmPassword(false);
      setError(null);
      setSuccess(null);
      setActiveTab('details');
    }
  }, [isOpen, user]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !user) return null;

  const trimmedName = name.trim();
  const normalizedEmail = email.trim().toLowerCase();
  const emailChanged = normalizedEmail !== user.email.trim().toLowerCase();
  const hasProfileChanges = trimmedName !== user.name || emailChanged;
  const strength = getPasswordStrength(newPassword);
  const createdLabel = formatDate(user.createdAt);

  const switchTab = (tab: ProfileTab) => {
    setActiveTab(tab);
    setError(null);
    setSuccess(null);
  };

  const handleProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (trimmedName.length < 2) {
      return setError('Display name must be at least 2 characters.');
    }
    if (!normalizedEmail) {
      return setError('Email address is required.');
    }
    if (emailChanged && !emailConfirmPassword) {
      return setError('Please enter your current password to confirm your email change.');
    }

    setLoading(true);
    try {
      const res = await api.auth.updateProfile({
        name: trimmedName,
        email: normalizedEmail,
        ...(emailChanged ? { currentPassword: emailConfirmPassword } : {})
      });
      onUserUpdated(res.user);
      setName(res.user.name);
      setEmail(res.user.email);
      setEmailConfirmPassword('');
      setSuccess(
        emailChanged
          ? 'Profile and email updated successfully. Your session has been refreshed.'
          : 'Profile details updated successfully.'
      );
    } catch (err: any) {
      setError(err.message || 'Failed to update profile.');
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!currentPassword) {
      return setError('Current password is required.');
    }
    if (newPassword.length < 6) {
      return setError('New password must be at least 6 characters.');
    }
    if (newPassword !== confirmPassword) {
      return setError('New password and confirmation do not match.');
    }
    if (newPassword === currentPassword) {
      return setError('New password must be different from your current password.');
    }

    setLoading(true);
    try {
      const res = await api.auth.changePassword({
        currentPassword,
        newPassword
      });
      onUserUpdated(res.user);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setSuccess('Password changed successfully. Your previous session token has been revoked.');
    } catch (err: any) {
      setError(err.message || 'Failed to change password.');
    } finally {
      setLoading(false);
    }
  };

  const inputIconStyle: React.CSSProperties = {
    position: 'absolute',
    left: '12px',
    top: '50%',
    transform: 'translateY(-50%)',
    color: 'var(--text-muted)',
    pointerEvents: 'none'
  };

  const toggleBtnStyle: React.CSSProperties = {
    position: 'absolute',
    right: '10px',
    top: '50%',
    transform: 'translateY(-50%)',
    background: 'transparent',
    border: 'none',
    color: 'var(--text-muted)',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    padding: '4px'
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-content"
        style={{ maxWidth: '480px', width: '100%' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2>
            <ShieldCheck size={18} color="var(--accent-cyan)" />
            <span>Profile Management</span>
          </h2>
          <button
            type="button"
            className="btn btn-outline btn-icon"
            onClick={onClose}
            title="Close"
            style={{ padding: '0.35rem', border: 'none' }}
          >
            <X size={18} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem' }}>
          {/* Account summary bar */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '0.75rem',
              padding: '0.75rem 0.9rem',
              borderRadius: '8px',
              background: 'rgba(0, 240, 255, 0.05)',
              border: '1px solid rgba(0, 240, 255, 0.16)'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: 0 }}>
              <div
                style={{
                  width: '38px',
                  height: '38px',
                  borderRadius: '10px',
                  background: 'linear-gradient(135deg, rgba(0, 255, 157, 0.2), rgba(0, 240, 255, 0.2))',
                  border: '1px solid rgba(0, 240, 255, 0.35)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'var(--accent-cyan)',
                  fontWeight: 700,
                  fontFamily: 'var(--font-mono)',
                  flexShrink: 0
                }}
              >
                {user.name.slice(0, 2).toUpperCase()}
              </div>
              <div style={{ minWidth: 0 }}>
                <div
                  style={{
                    fontWeight: 600,
                    color: 'var(--text-primary)',
                    fontSize: '0.92rem',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.45rem'
                  }}
                >
                  <span>{user.name}</span>
                  {user.role && (
                    <span
                      style={{
                        fontSize: '0.62rem',
                        fontFamily: 'var(--font-mono)',
                        fontWeight: 700,
                        padding: '1px 6px',
                        borderRadius: '999px',
                        background: user.role === 'ADMIN' ? 'rgba(0, 240, 255, 0.16)' : 'rgba(148, 163, 184, 0.14)',
                        color: user.role === 'ADMIN' ? 'var(--accent-cyan)' : 'var(--text-secondary)',
                        border: user.role === 'ADMIN' ? '1px solid rgba(0, 240, 255, 0.35)' : '1px solid rgba(148, 163, 184, 0.25)'
                      }}
                    >
                      {user.role}
                    </span>
                  )}
                </div>
                <div
                  style={{
                    fontSize: '0.78rem',
                    color: 'var(--text-muted)',
                    fontFamily: 'var(--font-mono)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap'
                  }}
                >
                  {user.email}
                </div>
              </div>
            </div>

            {createdLabel && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.35rem',
                  fontSize: '0.7rem',
                  color: 'var(--text-muted)',
                  fontFamily: 'var(--font-mono)',
                  flexShrink: 0
                }}
                title="Account creation date"
              >
                <Calendar size={12} />
                <span>{createdLabel}</span>
              </div>
            )}
          </div>

          {/* Tab selector */}
          <div className="pill-selector" style={{ width: '100%' }}>
            <div
              className={`pill-option ${activeTab === 'details' ? 'active' : ''}`}
              onClick={() => switchTab('details')}
            >
              Profile Details
            </div>
            <div
              className={`pill-option ${activeTab === 'password' ? 'active' : ''}`}
              onClick={() => switchTab('password')}
            >
              Change Password
            </div>
          </div>

          {/* Error / Success banners */}
          {error && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.55rem',
                background: 'rgba(255, 51, 102, 0.14)',
                border: '1px solid rgba(255, 51, 102, 0.35)',
                color: '#ff6699',
                padding: '9px 12px',
                borderRadius: '6px',
                fontSize: '0.82rem',
                fontFamily: 'var(--font-mono)'
              }}
            >
              <AlertCircle size={15} style={{ flexShrink: 0 }} />
              <span>{error}</span>
            </div>
          )}

          {success && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.55rem',
                background: 'rgba(16, 185, 129, 0.14)',
                border: '1px solid rgba(16, 185, 129, 0.35)',
                color: '#34d399',
                padding: '9px 12px',
                borderRadius: '6px',
                fontSize: '0.82rem',
                fontFamily: 'var(--font-mono)'
              }}
            >
              <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
              <span>{success}</span>
            </div>
          )}

          {activeTab === 'details' ? (
            <form
              id="profile-details-form"
              onSubmit={handleProfileSubmit}
              style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}
            >
              <div className="form-group">
                <label htmlFor="profile-name">FULL NAME</label>
                <div style={{ position: 'relative' }}>
                  <UserIcon size={16} style={inputIconStyle} />
                  <input
                    id="profile-name"
                    type="text"
                    className="form-control"
                    style={{ width: '100%', paddingLeft: '38px' }}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your display name"
                    maxLength={100}
                    autoComplete="name"
                    required
                  />
                </div>
              </div>

              <div className="form-group">
                <label htmlFor="profile-email">EMAIL ADDRESS</label>
                <div style={{ position: 'relative' }}>
                  <Mail size={16} style={inputIconStyle} />
                  <input
                    id="profile-email"
                    type="email"
                    className="form-control"
                    style={{ width: '100%', paddingLeft: '38px' }}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@company.com"
                    maxLength={150}
                    autoComplete="email"
                    required
                  />
                </div>
              </div>

              {emailChanged && (
                <div className="form-group">
                  <label htmlFor="profile-email-password">
                    CURRENT PASSWORD <span style={{ color: '#f59e0b' }}>(REQUIRED FOR EMAIL CHANGE)</span>
                  </label>
                  <div style={{ position: 'relative' }}>
                    <Lock size={16} style={inputIconStyle} />
                    <input
                      id="profile-email-password"
                      type={showEmailPassword ? 'text' : 'password'}
                      className="form-control"
                      style={{ width: '100%', paddingLeft: '38px', paddingRight: '38px' }}
                      value={emailConfirmPassword}
                      onChange={(e) => setEmailConfirmPassword(e.target.value)}
                      placeholder="Confirm your current password"
                      autoComplete="current-password"
                      required
                    />
                    <button
                      type="button"
                      style={toggleBtnStyle}
                      onClick={() => setShowEmailPassword((v) => !v)}
                      title={showEmailPassword ? 'Hide password' : 'Show password'}
                    >
                      {showEmailPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>
              )}
            </form>
          ) : (
            <form
              id="profile-password-form"
              onSubmit={handlePasswordSubmit}
              style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}
            >
              <div className="form-group">
                <label htmlFor="current-password">CURRENT PASSWORD</label>
                <div style={{ position: 'relative' }}>
                  <Lock size={16} style={inputIconStyle} />
                  <input
                    id="current-password"
                    type={showCurrentPassword ? 'text' : 'password'}
                    className="form-control"
                    style={{ width: '100%', paddingLeft: '38px', paddingRight: '38px' }}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Enter current password"
                    autoComplete="current-password"
                    required
                  />
                  <button
                    type="button"
                    style={toggleBtnStyle}
                    onClick={() => setShowCurrentPassword((v) => !v)}
                    title={showCurrentPassword ? 'Hide password' : 'Show password'}
                  >
                    {showCurrentPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <div className="form-group">
                <label htmlFor="new-password">NEW PASSWORD</label>
                <div style={{ position: 'relative' }}>
                  <Lock size={16} style={inputIconStyle} />
                  <input
                    id="new-password"
                    type={showNewPassword ? 'text' : 'password'}
                    className="form-control"
                    style={{ width: '100%', paddingLeft: '38px', paddingRight: '38px' }}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="At least 6 characters"
                    minLength={6}
                    maxLength={128}
                    autoComplete="new-password"
                    required
                  />
                  <button
                    type="button"
                    style={toggleBtnStyle}
                    onClick={() => setShowNewPassword((v) => !v)}
                    title={showNewPassword ? 'Hide password' : 'Show password'}
                  >
                    {showNewPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>

                {newPassword && (
                  <div style={{ marginTop: '0.45rem' }}>
                    <div
                      style={{
                        height: '4px',
                        width: '100%',
                        borderRadius: '4px',
                        background: 'rgba(255, 255, 255, 0.08)',
                        overflow: 'hidden'
                      }}
                    >
                      <div
                        style={{
                          height: '100%',
                          width: `${strength.percent}%`,
                          background: strength.color,
                          transition: 'width 0.2s ease, background 0.2s ease'
                        }}
                      />
                    </div>
                    <div
                      style={{
                        marginTop: '0.25rem',
                        fontSize: '0.7rem',
                        color: strength.color,
                        fontFamily: 'var(--font-mono)'
                      }}
                    >
                      Strength: {strength.label}
                    </div>
                  </div>
                )}
              </div>

              <div className="form-group">
                <label htmlFor="confirm-new-password">CONFIRM NEW PASSWORD</label>
                <div style={{ position: 'relative' }}>
                  <Lock size={16} style={inputIconStyle} />
                  <input
                    id="confirm-new-password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    className="form-control"
                    style={{ width: '100%', paddingLeft: '38px', paddingRight: '38px' }}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    minLength={6}
                    maxLength={128}
                    autoComplete="new-password"
                    required
                  />
                  <button
                    type="button"
                    style={toggleBtnStyle}
                    onClick={() => setShowConfirmPassword((v) => !v)}
                    title={showConfirmPassword ? 'Hide password' : 'Show password'}
                  >
                    {showConfirmPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <div
                style={{
                  fontSize: '0.75rem',
                  color: 'var(--text-muted)',
                  background: 'rgba(255, 255, 255, 0.03)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '6px',
                  padding: '8px 10px'
                }}
              >
                Changing your password automatically rotates your active session token and invalidates the previous one.
              </div>
            </form>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={loading}>
            Close
          </button>
          {activeTab === 'details' ? (
            <button
              type="submit"
              form="profile-details-form"
              className="btn btn-primary"
              disabled={loading || !hasProfileChanges}
            >
              {loading ? 'Saving...' : 'Save Changes'}
            </button>
          ) : (
            <button
              type="submit"
              form="profile-password-form"
              className="btn btn-primary"
              disabled={loading}
            >
              {loading ? 'Updating...' : 'Update Password'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
