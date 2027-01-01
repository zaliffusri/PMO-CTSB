import { describe, expect, it } from 'vitest';
import {
  appRole,
  canAccessModule,
  canManageClients,
  homePathForUser,
} from '../lib/rbac.js';
import { isIssueVisible } from '../lib/issueAccess.js';
import { normalizeProjectAssignmentRole } from '../lib/projectConstants.js';

const admin = { id: 1, role: 'admin' };
const pmo = { id: 2, role: 'pmo' };
const finance = { id: 3, role: 'finance' };
const hr = { id: 4, role: 'hr' };
const user = { id: 5, role: 'user' };
const analyst = { id: 6, role: 'analyst' };
const deliveryTeam = { id: 7, role: 'delivery_team' };

describe('rbac modules', () => {
  it('gives admin every module, including users and settings', () => {
    expect(canAccessModule(admin, 'users')).toBe(true);
    expect(canAccessModule(admin, 'settings')).toBe(true);
    expect(canAccessModule(admin, 'helpdesk')).toBe(true);
  });

  it('lets pmo run delivery without admin pages', () => {
    expect(canAccessModule(pmo, 'dashboard')).toBe(true);
    expect(canAccessModule(pmo, 'clients')).toBe(true);
    expect(canAccessModule(pmo, 'finance')).toBe(true);
    expect(canAccessModule(pmo, 'users')).toBe(false);
    expect(canAccessModule(pmo, 'settings')).toBe(false);
  });

  it('keeps finance on dashboard, projects, reports, and finance', () => {
    expect(canAccessModule(finance, 'dashboard')).toBe(true);
    expect(canAccessModule(finance, 'projects')).toBe(true);
    expect(canAccessModule(finance, 'finance')).toBe(true);
    expect(canAccessModule(finance, 'reports')).toBe(true);
    expect(canAccessModule(finance, 'calendar')).toBe(true);
    expect(canAccessModule(finance, 'helpdesk')).toBe(false);
    expect(canAccessModule(finance, 'clients')).toBe(false);
    expect(canAccessModule(finance, 'team')).toBe(false);
  });

  it('keeps hr on calendar and account', () => {
    expect(canAccessModule(hr, 'calendar')).toBe(true);
    expect(canAccessModule(hr, 'account')).toBe(true);
    expect(canAccessModule(hr, 'projects')).toBe(false);
    expect(homePathForUser(hr)).toBe('/calendar');
  });

  it('keeps user on assigned delivery work', () => {
    expect(canAccessModule(user, 'myWork')).toBe(true);
    expect(canAccessModule(user, 'projects')).toBe(true);
    expect(canAccessModule(user, 'helpdesk')).toBe(true);
    expect(canAccessModule(user, 'calendar')).toBe(true);
    expect(canAccessModule(user, 'dashboard')).toBe(false);
    expect(canAccessModule(user, 'reports')).toBe(false);
    expect(canAccessModule(user, 'clients')).toBe(false);
    expect(homePathForUser(user)).toBe('/my-work');
  });

  it('lets analyst keep helpdesk and assigned delivery work', () => {
    expect(canAccessModule(analyst, 'myWork')).toBe(true);
    expect(canAccessModule(analyst, 'projects')).toBe(true);
    expect(canAccessModule(analyst, 'helpdesk')).toBe(true);
    expect(canAccessModule(analyst, 'calendar')).toBe(true);
    expect(canAccessModule(analyst, 'dashboard')).toBe(false);
    expect(homePathForUser(analyst)).toBe('/my-work');
  });

  it('hides helpdesk from delivery team', () => {
    expect(canAccessModule(deliveryTeam, 'myWork')).toBe(true);
    expect(canAccessModule(deliveryTeam, 'projects')).toBe(true);
    expect(canAccessModule(deliveryTeam, 'calendar')).toBe(true);
    expect(canAccessModule(deliveryTeam, 'helpdesk')).toBe(false);
    expect(canAccessModule(deliveryTeam, 'dashboard')).toBe(false);
    expect(homePathForUser(deliveryTeam)).toBe('/my-work');
    expect(appRole({ role: 'Delivery Team' })).toBe('delivery_team');
  });

  it('treats legacy pmo officer as pmo', () => {
    expect(appRole({ role: 'pmo officer' })).toBe('pmo');
    expect(canManageClients({ role: 'pmo_officer' })).toBe(true);
  });
});

describe('helpdesk visibility after rbac', () => {
  const issue = { id: 9, status: 'open', assignee_person_id: 5, reporter_user_id: 1, project_id: 4 };

  it('hides tickets from finance', () => {
    expect(isIssueVisible(finance, issue)).toBe(false);
  });

  it('hides tickets from delivery team', () => {
    expect(isIssueVisible(deliveryTeam, issue)).toBe(false);
  });
});

describe('project assignment titles', () => {
  it('accepts Data Team as a project role', () => {
    expect(normalizeProjectAssignmentRole('Data Team')).toBe('Data Team');
    expect(normalizeProjectAssignmentRole('team data')).toBe('Data Team');
    expect(normalizeProjectAssignmentRole('data analyst')).toBe('Data Team');
  });
});
