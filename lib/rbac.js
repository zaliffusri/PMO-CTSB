import { isHrCalendarOnly, normalizeRole, PMO_ROLES } from './permissions.js';

export const APP_MODULES = [
  'dashboard',
  'search',
  'reports',
  'finance',
  'projects',
  'helpdesk',
  'myWork',
  'clients',
  'calendar',
  'gantt',
  'team',
  'users',
  'history',
  'settings',
  'account',
];

const ALL_MODULES = new Set(APP_MODULES);

const ROLE_MODULES = {
  admin: ALL_MODULES,
  pmo: new Set(APP_MODULES.filter((module) => !['users', 'history', 'settings'].includes(module))),
  finance: new Set(['dashboard', 'reports', 'finance', 'projects', 'calendar', 'account']),
  hr: new Set(['calendar', 'account']),
  user: new Set(['projects', 'helpdesk', 'myWork', 'calendar', 'account']),
};

export function appRole(user) {
  const role = normalizeRole(user?.role);
  if (role === 'pmo officer' || role === 'pmo_officer') return 'pmo';
  if (ROLE_MODULES[role]) return role;
  return 'user';
}

export function canAccessModule(user, module) {
  if (!user || !module) return false;
  return ROLE_MODULES[appRole(user)].has(module);
}

export function homePathForUser(user) {
  const role = appRole(user);
  if (role === 'hr') return '/calendar';
  if (role === 'user') return '/my-work';
  return '/';
}

export function canManageClients(user) {
  return PMO_ROLES.has(normalizeRole(user?.role));
}

export function canManageTeam(user) {
  return PMO_ROLES.has(normalizeRole(user?.role));
}

export function isFinanceRole(user) {
  return appRole(user) === 'finance';
}

export { isHrCalendarOnly };
