import React from 'react';
import {
  Terminal,
  Plus,
  LogOut,
  User as UserIcon,
  Monitor,
  Server,
  Radio,
  Share2,
  Shield,
  PanelLeft,
  Waypoints
} from 'lucide-react';
import { User, TerminalTabItem } from '../../types';

interface NavbarProps {
  user: User | null;
  activeTabs: TerminalTabItem[];
  activeView: 'dashboard' | 'terminal' | 'broadcast' | 'network' | 'desktop' | 'admin';
  setActiveView: (view: 'dashboard' | 'terminal' | 'broadcast' | 'network' | 'desktop' | 'admin') => void;
  showTunnelMatrix?: boolean;
  isSidebarHidden?: boolean;
  onToggleSidebar: () => void;
  onPrefetchView?: (view: 'dashboard' | 'terminal' | 'broadcast' | 'network' | 'desktop' | 'admin') => void;
  onOpenAddServer: () => void;
  onOpenAgents?: () => void;
  onOpenProfile: () => void;
  onLogout: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  user,
  activeTabs,
  activeView,
  setActiveView,
  showTunnelMatrix = true,
  isSidebarHidden = false,
  onToggleSidebar,
  onPrefetchView,
  onOpenAddServer,
  onOpenAgents,
  onOpenProfile,
  onLogout
}) => {
  return (
    <nav className="navbar">
      <div className="navbar-left">
        <div className="navbar-brand-row">
          <button
            type="button"
            className={`btn btn-outline btn-icon sidebar-toggle-btn ${isSidebarHidden ? 'sidebar-toggle-highlight' : ''}`}
            onClick={onToggleSidebar}
            title={isSidebarHidden ? 'Show Sidebar' : 'Toggle Sidebar'}
            aria-label={isSidebarHidden ? 'Show Sidebar' : 'Toggle Sidebar'}
          >
            <PanelLeft size={16} />
          </button>

          <div className="brand" style={{ cursor: 'pointer' }} onClick={() => setActiveView('dashboard')}>
            <div className="brand-icon-wrapper">
              <Terminal size={20} />
            </div>
            <span>CyberOps</span>
          </div>
        </div>

        <div className="navbar-nav-tabs">
          <button
            className={`btn btn-sm ${activeView === 'dashboard' ? 'btn-primary' : 'btn-outline'}`}
            style={{ border: 'none' }}
            onClick={() => setActiveView('dashboard')}
          >
            <Server size={14} />
            <span>Dashboard</span>
          </button>

          <button
            className={`btn btn-sm ${activeView === 'broadcast' ? 'btn-primary' : 'btn-outline'}`}
            style={{ border: 'none' }}
            onMouseEnter={() => onPrefetchView?.('broadcast')}
            onFocus={() => onPrefetchView?.('broadcast')}
            onClick={() => setActiveView('broadcast')}
          >
            <Radio size={14} />
            <span>Broadcast</span>
          </button>

          {showTunnelMatrix && (
            <button
              className={`btn btn-sm ${activeView === 'network' ? 'btn-primary' : 'btn-outline'}`}
              style={{ border: 'none' }}
              onMouseEnter={() => onPrefetchView?.('network')}
              onFocus={() => onPrefetchView?.('network')}
              onClick={() => setActiveView('network')}
            >
              <Share2 size={14} />
              <span>Tunnel Matrix</span>
            </button>
          )}

          <button
            className={`btn btn-sm ${activeView === 'desktop' ? 'btn-primary' : 'btn-outline'}`}
            style={{ border: 'none' }}
            onMouseEnter={() => onPrefetchView?.('desktop')}
            onFocus={() => onPrefetchView?.('desktop')}
            onClick={() => setActiveView('desktop')}
          >
            <Monitor size={14} />
            <span>Desktops</span>
          </button>

          <button
            className={`btn btn-sm ${activeView === 'terminal' ? 'btn-primary' : 'btn-outline'}`}
            style={{ border: 'none', position: 'relative' }}
            onMouseEnter={() => onPrefetchView?.('terminal')}
            onFocus={() => onPrefetchView?.('terminal')}
            onClick={() => setActiveView('terminal')}
          >
            <Terminal size={14} />
            <span>Terminals</span>
            {activeTabs.length > 0 && (
              <span
                style={{
                  background: '#10b981',
                  color: '#ffffff',
                  fontSize: '0.65rem',
                  fontWeight: 700,
                  padding: '1px 5px',
                  borderRadius: '10px',
                  marginLeft: '4px'
                }}
              >
                {activeTabs.length}
              </span>
            )}
          </button>

          {user?.role === 'ADMIN' && (
            <button
              className={`btn btn-sm ${activeView === 'admin' ? 'btn-primary' : 'btn-outline'}`}
              style={{ border: 'none' }}
              onMouseEnter={() => onPrefetchView?.('admin')}
              onFocus={() => onPrefetchView?.('admin')}
              onClick={() => setActiveView('admin')}
            >
              <Shield size={14} />
              <span>Admin</span>
            </button>
          )}
        </div>
      </div>

      <div className="nav-actions">
        {onOpenAgents && (
          <button
            type="button"
            className="btn btn-outline btn-sm"
            title="Manage Private Relay Agents"
            onClick={onOpenAgents}
          >
            <Waypoints size={15} color="var(--accent-cyan)" />
            <span className="nav-btn-label">Agents</span>
          </button>
        )}

        <button className="btn btn-primary btn-sm nav-add-btn" onClick={onOpenAddServer}>
          <Plus size={16} />
          <span className="nav-btn-label">Add Server</span>
        </button>

        {user && (
          <div className="nav-user-group">
            <button
              type="button"
              className="btn btn-outline btn-sm nav-profile-btn"
              title="Manage Profile & Password"
              onClick={onOpenProfile}
            >
              <UserIcon size={15} color="var(--accent-cyan)" />
              <span className="nav-user-name">{user.name}</span>
            </button>

            <button
              className="btn btn-outline btn-icon"
              title="Logout"
              onClick={onLogout}
              style={{ padding: '0.4rem' }}
            >
              <LogOut size={16} />
            </button>
          </div>
        )}
      </div>
    </nav>
  );
};
