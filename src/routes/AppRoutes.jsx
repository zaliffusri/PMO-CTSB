import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import { canAccessModule, homePathForUser } from '../../lib/rbac.js';
import { isHrCalendarOnly } from '../../lib/permissions.js';
import { TIMESHEETS_ENABLED } from '../../lib/hoursUtils.js';
import Dashboard from '../pages/Dashboard';
import Projects from '../pages/Projects';
import ProjectDetail from '../pages/ProjectDetail';
import Clients from '../pages/Clients';
import Team from '../pages/Team';
import Calendar from '../pages/Calendar';
import Gantt from '../pages/Gantt';
import Issues from '../pages/Issues';
import MyWork from '../pages/MyWork';
import Finance from '../pages/Finance';
import Reports from '../pages/Reports';
import Users from '../pages/Users';
import Account from '../pages/Account';
import History from '../pages/History';
import SettingsLayout from '../pages/settings/SettingsLayout';
import SettingsLocations from '../pages/settings/SettingsLocations';
import SettingsModules from '../pages/settings/SettingsModules';
import SettingsHelpdesk from '../pages/settings/SettingsHelpdesk';
import SettingsBranding from '../pages/settings/SettingsBranding';
import SettingsEmail from '../pages/settings/SettingsEmail';
import SettingsTeams from '../pages/settings/SettingsTeams';
import SettingsSso from '../pages/settings/SettingsSso';
import Search from '../pages/Search';
import Timesheets from '../pages/Timesheets';

function Guard({ user, module, children }) {
  if (!canAccessModule(user, module)) {
    return <Navigate to={homePathForUser(user)} replace />;
  }
  return children;
}

export default function AppRoutes() {
  const { user } = useAuth();
  const hrOnly = isHrCalendarOnly(user);
  const home = homePathForUser(user);

  if (hrOnly) {
    return (
      <Routes>
        <Route path="/calendar" element={<Calendar />} />
        <Route path="/account" element={<Account />} />
        <Route path="*" element={<Navigate to="/calendar" replace />} />
      </Routes>
    );
  }

  return (
    <Routes>
      <Route path="/" element={<Guard user={user} module="dashboard"><Dashboard /></Guard>} />
      <Route path="/projects" element={<Guard user={user} module="projects"><Projects /></Guard>} />
      <Route path="/projects/:id" element={<Guard user={user} module="projects"><ProjectDetail /></Guard>} />
      <Route path="/clients" element={<Guard user={user} module="clients"><Clients /></Guard>} />
      <Route path="/team" element={<Guard user={user} module="team"><Team /></Guard>} />
      <Route path="/users" element={<Guard user={user} module="users"><Users /></Guard>} />
      <Route path="/history" element={<Guard user={user} module="history"><History /></Guard>} />
      <Route path="/settings" element={<Guard user={user} module="settings"><SettingsLayout /></Guard>}>
        <Route index element={<Navigate to="/settings/locations" replace />} />
        <Route path="general" element={<Navigate to="/settings/locations" replace />} />
        <Route path="locations" element={<SettingsLocations />} />
        <Route path="modules" element={<SettingsModules />} />
        <Route path="helpdesk" element={<SettingsHelpdesk />} />
        <Route path="branding" element={<SettingsBranding />} />
        <Route path="appearance" element={<Navigate to="/settings/branding" replace />} />
        <Route path="teams" element={<SettingsTeams />} />
        <Route path="email" element={<SettingsEmail />} />
        <Route path="microsoft" element={<SettingsSso />} />
        <Route path="teams-calendar" element={<Navigate to="/settings/microsoft" replace />} />
      </Route>
      <Route path="/calendar" element={<Guard user={user} module="calendar"><Calendar /></Guard>} />
      <Route path="/reports" element={<Guard user={user} module="reports"><Reports /></Guard>} />
      <Route path="/gantt" element={<Guard user={user} module="gantt"><Gantt /></Guard>} />
      <Route path="/helpdesk" element={<Guard user={user} module="helpdesk"><Issues /></Guard>} />
      <Route path="/search" element={<Guard user={user} module="search"><Search /></Guard>} />
      <Route path="/knowledge" element={<Navigate to="/helpdesk" replace />} />
      <Route
        path="/timesheets"
        element={TIMESHEETS_ENABLED ? <Timesheets /> : <Navigate to={home} replace />}
      />
      <Route path="/my-work" element={<Guard user={user} module="myWork"><MyWork /></Guard>} />
      <Route path="/finance" element={<Guard user={user} module="finance"><Finance /></Guard>} />
      <Route path="/account" element={<Account />} />
      <Route path="*" element={<Navigate to={home} replace />} />
    </Routes>
  );
}
