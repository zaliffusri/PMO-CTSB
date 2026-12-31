import { canAccessModule, canManageClients, canManageTeam } from '../lib/rbac.js';
import { isHrCalendarOnly, normalizeRole } from '../lib/permissions.js';

function deny(res, message = 'Forbidden') {
  return res.status(403).json({ error: message });
}

function pathStarts(path, prefix) {
  return path === prefix || path.startsWith(`${prefix}/`);
}

const HR_GET_PREFIXES = [
  '/activities',
  '/people',
  '/availability',
  '/projects',
  '/settings',
  '/attachments',
];

export function enforceApiRbac(req, res, next) {
  if (!req.user) return deny(res, 'Unauthorized');

  const path = req.path || '';
  const method = String(req.method || 'GET').toUpperCase();

  if (isHrCalendarOnly(req.user)) {
    if (method === 'GET' && HR_GET_PREFIXES.some((prefix) => pathStarts(path, prefix))) {
      return next();
    }
    return deny(res, 'HR access is limited to calendar');
  }

  if (pathStarts(path, '/users') && !canAccessModule(req.user, 'users')) {
    return deny(res, 'Admin access required');
  }
  if (pathStarts(path, '/audit-log') && !canAccessModule(req.user, 'history')) {
    return deny(res, 'Admin access required');
  }
  if (pathStarts(path, '/admin') && normalizeRole(req.user.role) !== 'admin') {
    return deny(res, 'Admin access required');
  }
  if (pathStarts(path, '/issues') && !canAccessModule(req.user, 'helpdesk')) {
    return deny(res, 'Helpdesk access required');
  }
  if (pathStarts(path, '/dashboard') && !canAccessModule(req.user, 'dashboard')) {
    return deny(res, 'Dashboard access required');
  }
  if (pathStarts(path, '/search') && !canAccessModule(req.user, 'search')) {
    return deny(res, 'Search access required');
  }
  if (pathStarts(path, '/clients') && method !== 'GET' && !canManageClients(req.user)) {
    return deny(res, 'Only PMO can manage clients');
  }
  if (pathStarts(path, '/people') && method !== 'GET' && !canManageTeam(req.user)) {
    return deny(res, 'Only PMO can manage the team roster');
  }

  return next();
}
