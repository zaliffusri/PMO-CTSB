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

const DELIVERY_STAFF_MODULES = ['projects', 'helpdesk', 'myWork', 'calendar', 'account'];

const ROLE_MODULES = {
  admin: ALL_MODULES,
  pmo: new Set(APP_MODULES.filter((module) => !['users', 'history', 'settings'].includes(module))),
  finance: new Set(['dashboard', 'reports', 'finance', 'projects', 'calendar', 'account']),
  hr: new Set(['calendar', 'account']),
  analyst: new Set(DELIVERY_STAFF_MODULES),
  delivery_team: new Set(['projects', 'myWork', 'calendar', 'account']),
  user: new Set(DELIVERY_STAFF_MODULES),
};

export function appRole(user) {
  const role = normalizeRole(user?.role);
  if (role === 'pmo officer' || role === 'pmo_officer') return 'pmo';
  if (role === 'delivery team' || role === 'delivery-team') return 'delivery_team';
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
  if (role === 'user' || role === 'analyst' || role === 'delivery_team') return '/my-work';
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
