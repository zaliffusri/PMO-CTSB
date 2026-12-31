import { useState, useEffect, useMemo } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import NotificationBell from '../components/NotificationBell';
import NavIcon from '../components/NavIcon';
import UserAvatar from '../components/UserAvatar';
import ThemeToggle from '../components/ThemeToggle';
import { useBranding } from '../context/BrandingContext';
import { isHrCalendarOnly } from '../../lib/permissions.js';
import { canAccessModule } from '../../lib/rbac.js';
import { TIMESHEETS_ENABLED } from '../../lib/hoursUtils.js';
import { pageTitle } from '../navigation/pageTitles.js';
import PartnerLogos from '../components/PartnerLogos';
import SystemLogo from '../components/SystemLogo';
import LanguageToggle from '../components/LanguageToggle';
import { useLocale } from '../context/LocaleContext';

const SIDEBAR_STORAGE_KEY = 'pmo-sidebar-mode';
const SIDEBAR_MODES = ['expanded', 'collapsed', 'hidden'];

function readSidebarMode() {
  if (typeof window === 'undefined') return 'expanded';
  const stored = localStorage.getItem(SIDEBAR_STORAGE_KEY);
  return SIDEBAR_MODES.includes(stored) ? stored : 'expanded';
}

function SidebarIcon({ children }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      {children}
    </svg>
  );
}

function NavItem({ to, end, icon, label, onNavigate, compact }) {
  return (
    <NavLink
      to={to}
      end={end}
      title={compact ? label : undefined}
      className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
      onClick={onNavigate}
    >
      <NavIcon name={icon} />
      <span className="nav-link-label">{label}</span>
    </NavLink>
  );
}

export default function AppShell({ children }) {
  const [navOpen, setNavOpen] = useState(false);
  const [sidebarMode, setSidebarMode] = useState(readSidebarMode);
  const [settingsSidebarPeek, setSettingsSidebarPeek] = useState(false);
  const { user, logout } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const isAdmin = canAccessModule(user, 'settings');
  const hrOnly = isHrCalendarOnly(user);
  const showDashboard = canAccessModule(user, 'dashboard');
  const showSearch = canAccessModule(user, 'search');
  const showReports = canAccessModule(user, 'reports');
  const showFinance = canAccessModule(user, 'finance');
  const showProjects = canAccessModule(user, 'projects');
  const showHelpdesk = canAccessModule(user, 'helpdesk');
  const showMyWork = canAccessModule(user, 'myWork');
  const showClients = canAccessModule(user, 'clients');
  const showCalendar = canAccessModule(user, 'calendar');
  const showGantt = canAccessModule(user, 'gantt');
  const showTeam = canAccessModule(user, 'team');
  const showUsers = canAccessModule(user, 'users');
  const showHistory = canAccessModule(user, 'history');
  const showOverview = showDashboard || showSearch || showReports || showFinance;
  const showDelivery = showProjects || showHelpdesk || showMyWork || showClients || showCalendar || showGantt;
  const isSettingsSidebar = isAdmin && (pathname.startsWith('/settings') || settingsSidebarPeek);
  const { branding } = useBranding();
  const { t } = useLocale();
  const title = useMemo(() => pageTitle(pathname, t), [pathname, t]);
  const sidebarCompact = sidebarMode === 'collapsed';
  const sidebarHidden = sidebarMode === 'hidden';
  const closeNav = () => setNavOpen(false);

  useEffect(() => {
    if (pathname.startsWith('/settings')) setSettingsSidebarPeek(false);
  }, [pathname]);

  useEffect(() => {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, sidebarMode);
    document.documentElement.setAttribute('data-sidebar', sidebarMode);
  }, [sidebarMode]);

  const openSidebar = () => {
    setSidebarMode('expanded');
    setNavOpen(true);
  };

  const collapseSidebar = () => {
    setSidebarMode((mode) => (mode === 'collapsed' ? 'expanded' : 'collapsed'));
  };

  const hideSidebar = () => {
    setSidebarMode('hidden');
    setNavOpen(false);
  };

  return (
    <div className={`app-layout sidebar-${sidebarMode}`}>
      <header className="app-header">
        <div className="app-header-brand">
          <SystemLogo size="sm" className="app-brand-logo app-brand-logo--sm" />
        </div>
        <div className="app-header-actions">
          {user && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={logout}>
              {t('nav.signOut')}
            </button>
          )}
          {/* Mobile global header — same ThemeToggle control; desktop uses app-topbar only */}
          <LanguageToggle className="lang-toggle--mobile-header" />
          <ThemeToggle className="theme-toggle--mobile-header" />
          <button type="button" className="app-nav-toggle" onClick={() => setNavOpen(!navOpen)} aria-label="Toggle menu">
            {navOpen ? '✕' : '☰'}
          </button>
        </div>
      </header>

      {navOpen && (
        <button
          type="button"
          className="nav-mobile-backdrop"
          aria-label="Close menu"
          onClick={closeNav}
        />
      )}

      <aside className={`app-nav ${navOpen ? 'open' : 'closed'} ${sidebarCompact ? 'sidebar-compact' : ''}`}>
        <div className="nav-brand-row">
          <div className="nav-brand">
            <SystemLogo
              size={sidebarCompact ? 'icon' : 'md'}
              markOnly={sidebarCompact}
              className="app-brand-logo"
            />
          </div>
          <div className="nav-brand-actions">
            <button
              type="button"
              className="sidebar-ctrl-btn sidebar-ctrl-desktop"
              onClick={collapseSidebar}
              aria-label={sidebarCompact ? 'Expand sidebar' : 'Collapse sidebar'}
              title={sidebarCompact ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              <SidebarIcon>
                {sidebarCompact ? (
                  <path d="M9 18l6-6-6-6" />
                ) : (
                  <path d="M15 18l-6-6 6-6" />
                )}
              </SidebarIcon>
            </button>
            <button
              type="button"
              className="sidebar-ctrl-btn sidebar-ctrl-desktop"
              onClick={hideSidebar}
              aria-label="Hide sidebar"
              title="Hide sidebar"
            >
              <SidebarIcon>
                <path d="M18 6L6 18M6 6l12 12" />
              </SidebarIcon>
            </button>
            <button
              type="button"
              className="sidebar-ctrl-btn sidebar-ctrl-mobile"
              onClick={closeNav}
              aria-label="Close menu"
            >
              <SidebarIcon>
                <path d="M18 6L6 18M6 6l12 12" />
              </SidebarIcon>
            </button>
          </div>
        </div>

        <div className="nav-scroll">
          {hrOnly ? (
            <>
              <div className="nav-section-label">{t('nav.schedule')}</div>
              <NavItem to="/calendar" icon="calendar" label={t('nav.calendar')} onNavigate={closeNav} compact={sidebarCompact} />
            </>
          ) : isSettingsSidebar ? (
            <>
              <button
                type="button"
                className="nav-link nav-back-link"
                title={sidebarCompact ? t('nav.mainMenu') : undefined}
                onClick={() => {
                  setSettingsSidebarPeek(false);
                  if (pathname.startsWith('/settings')) navigate('/');
                  closeNav();
                }}
              >
                <span className="nav-back-icon" aria-hidden>←</span>
                <span className="nav-link-label">{t('nav.mainMenu')}</span>
              </button>
              <div className="nav-section-label">{t('nav.settings')}</div>
              <NavLink
                to="/settings/branding"
                className={({ isActive }) => `nav-link nav-sublink ${isActive ? 'active' : ''}`}
                onClick={closeNav}
              >
                <NavIcon name="settings" />
                <span className="nav-link-label">{t('nav.branding')}</span>
              </NavLink>
              <NavLink
                to="/settings/locations"
                title={sidebarCompact ? t('nav.locations') : undefined}
                className={({ isActive }) => `nav-link nav-sublink ${isActive ? 'active' : ''}`}
                onClick={closeNav}
              >
                <NavIcon name="settings" />
                <span className="nav-link-label">{t('nav.locations')}</span>
              </NavLink>
              <NavLink
                to="/settings/modules"
                title={sidebarCompact ? t('nav.modules') : undefined}
                className={({ isActive }) => `nav-link nav-sublink ${isActive ? 'active' : ''}`}
                onClick={closeNav}
              >
                <NavIcon name="settings" />
                <span className="nav-link-label">{t('nav.modules')}</span>
              </NavLink>
              <NavLink
                to="/settings/helpdesk"
                title={sidebarCompact ? t('nav.helpdeskSla') : undefined}
                className={({ isActive }) => `nav-link nav-sublink ${isActive ? 'active' : ''}`}
                onClick={closeNav}
              >
                <NavIcon name="settings" />
                <span className="nav-link-label">{t('nav.helpdeskSla')}</span>
              </NavLink>
              <NavLink
                to="/settings/teams"
                title={sidebarCompact ? t('nav.teamsNotify') : undefined}
                className={({ isActive }) => `nav-link nav-sublink ${isActive ? 'active' : ''}`}
                onClick={closeNav}
              >
                <NavIcon name="settings" />
                <span className="nav-link-label">{t('nav.teamsNotify')}</span>
              </NavLink>
              <NavLink
                to="/settings/email"
                title={sidebarCompact ? t('nav.email') : undefined}
                className={({ isActive }) => `nav-link nav-sublink ${isActive ? 'active' : ''}`}
                onClick={closeNav}
              >
                <NavIcon name="settings" />
                <span className="nav-link-label">{t('nav.email')}</span>
              </NavLink>
              <NavLink
                to="/settings/microsoft"
                title={sidebarCompact ? t('nav.microsoft') : undefined}
                className={({ isActive }) => `nav-link nav-sublink ${isActive ? 'active' : ''}`}
                onClick={closeNav}
              >
                <NavIcon name="settings" />
                <span className="nav-link-label">{t('nav.microsoft')}</span>
              </NavLink>
            </>
          ) : (
            <>
              {showOverview && <div className="nav-section-label">{t('nav.overview')}</div>}
              {showDashboard && (
                <NavItem to="/" end icon="dashboard" label={t('nav.dashboard')} onNavigate={closeNav} compact={sidebarCompact} />
              )}
              {showSearch && (
                <NavItem to="/search" icon="search" label={t('nav.search')} onNavigate={closeNav} compact={sidebarCompact} />
              )}
              {showReports && (
                <NavItem to="/reports" icon="reports" label={t('nav.reports')} onNavigate={closeNav} compact={sidebarCompact} />
              )}
              {showFinance && (
                <NavItem to="/finance" icon="finance" label={t('nav.finance')} onNavigate={closeNav} compact={sidebarCompact} />
              )}

              {showDelivery && <div className="nav-section-label">{t('nav.delivery')}</div>}
              {showProjects && (
                <NavItem to="/projects" icon="projects" label={t('nav.projects')} onNavigate={closeNav} compact={sidebarCompact} />
              )}
              {showHelpdesk && (
                <NavItem to="/helpdesk" icon="helpdesk" label={t('nav.helpdesk')} onNavigate={closeNav} compact={sidebarCompact} />
              )}
              {showMyWork && (
                <NavItem to="/my-work" icon="mywork" label={t('nav.myWork')} onNavigate={closeNav} compact={sidebarCompact} />
              )}
              {TIMESHEETS_ENABLED && showMyWork && (
                <NavItem to="/timesheets" icon="finance" label={t('nav.timesheets')} onNavigate={closeNav} compact={sidebarCompact} />
              )}
              {showClients && (
                <NavItem to="/clients" icon="clients" label={t('nav.clients')} onNavigate={closeNav} compact={sidebarCompact} />
              )}
              {showCalendar && (
                <NavItem to="/calendar" icon="calendar" label={t('nav.calendar')} onNavigate={closeNav} compact={sidebarCompact} />
              )}
              {showGantt && (
                <NavItem to="/gantt" icon="gantt" label={t('nav.gantt')} onNavigate={closeNav} compact={sidebarCompact} />
              )}

              {showTeam && (
                <>
                  <div className="nav-section-label">{t('nav.people')}</div>
                  <NavItem to="/team" icon="team" label={t('nav.team')} onNavigate={closeNav} compact={sidebarCompact} />
                </>
              )}

              {isAdmin && (
                <>
                  <div className="nav-section-label">{t('nav.admin')}</div>
                  {showUsers && (
                    <NavItem to="/users" icon="users" label={t('nav.users')} onNavigate={closeNav} compact={sidebarCompact} />
                  )}
                  {showHistory && (
                    <NavItem to="/history" icon="history" label={t('nav.history')} onNavigate={closeNav} compact={sidebarCompact} />
                  )}
                  <button
                    type="button"
                    className={`nav-link${settingsSidebarPeek ? ' active' : ''}`}
                    title={sidebarCompact ? t('nav.settings') : undefined}
                    onClick={() => {
                      setSettingsSidebarPeek(true);
                      closeNav();
                    }}
                  >
                    <NavIcon name="settings" />
                    <span className="nav-link-label">{t('nav.settings')}</span>
                  </button>
                </>
              )}
            </>
          )}
        </div>

        {user && (
          <div className="nav-footer">
            {!sidebarCompact && <PartnerLogos variant="sidebar" />}
            <NavLink to="/account" className="nav-user-card" title={sidebarCompact ? t('nav.account') : undefined} onClick={closeNav}>
              <UserAvatar name={user.name} email={user.email} src={user.avatar_url} size="md" />
              <div className="nav-user-meta">
                <div className="nav-user-name">{user.name || user.email}</div>
                <div className="nav-user-role">{t(`role.${user.role}`) || user.role}</div>
              </div>
            </NavLink>
            <button type="button" className="btn btn-ghost btn-sm nav-logout" onClick={logout}>
              <span className="nav-link-label">{t('nav.signOut')}</span>
            </button>
          </div>
        )}
      </aside>

      <div className="app-shell">
        <header className="app-topbar">
          <div className="app-topbar-start">
            {sidebarHidden && (
              <button
                type="button"
                className="sidebar-ctrl-btn sidebar-open-btn"
                onClick={openSidebar}
                aria-label={t('nav.showSidebar')}
                title={t('nav.showSidebar')}
              >
                <SidebarIcon>
                  <path d="M3 6h18M3 12h18M3 18h18" />
                </SidebarIcon>
              </button>
            )}
            <div>
              <p className="app-topbar-eyebrow">{t('chrome.workspace')}</p>
              <h1 className="app-topbar-title">{title}</h1>
            </div>
          </div>
          <div className="app-topbar-actions">
            {!hrOnly && <NotificationBell />}
            <LanguageToggle className="lang-toggle--topbar" />
            <ThemeToggle className="theme-toggle--topbar" />
            {user && (
              <NavLink to="/account" className="app-topbar-user">
                <UserAvatar name={user.name} email={user.email} src={user.avatar_url} size="sm" />
                <span className="app-topbar-user-name">{user.name?.split(' ')[0] || t('nav.account')}</span>
              </NavLink>
            )}
          </div>
        </header>
        <main className="app-main">
          <div className="app-content">{children}</div>
        </main>
      </div>
    </div>
  );
}
