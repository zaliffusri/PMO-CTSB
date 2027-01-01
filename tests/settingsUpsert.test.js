import { describe, expect, it } from 'vitest';
import {
  OPTIONAL_SETTINGS_COLUMNS,
  missingSettingsAppColumn,
} from '../lib/settingsAppColumns.js';
import { resolveHelpdeskSlaPolicy } from '../lib/sla.js';

function dropMissingOptionalColumns(startRow, errors) {
  let row = { ...startRow };
  for (const error of errors) {
    const missing = missingSettingsAppColumn(error, row);
    if (!missing || !OPTIONAL_SETTINGS_COLUMNS.has(missing)) {
      throw new Error(`unexpected schema error: ${error.message}`);
    }
    const next = { ...row };
    delete next[missing];
    row = next;
  }
  return row;
}

describe('settings upsert missing columns', () => {
  const row = {
    id: 1,
    helpdesk_sla: { holidays: ['2027-01-02'] },
    org_display_name: 'C360',
    org_tagline: 'PROJECT MANAGEMENT',
    org_logo_url: '/brand/c360-pm.png',
    org_banner_url: null,
    epbt_modules: [],
  };

  it('reads the missing column named by PostgREST', () => {
    const error = {
      message: "Could not find the 'org_display_name' column of 'settings_app' in the schema cache",
    };
    expect(missingSettingsAppColumn(error, row)).toBe('org_display_name');
  });

  it('keeps helpdesk_sla when only branding columns are missing', () => {
    const saved = dropMissingOptionalColumns(row, [
      { message: "Could not find the 'org_display_name' column of 'settings_app' in the schema cache" },
      { message: "Could not find the 'org_tagline' column of 'settings_app' in the schema cache" },
      { message: "Could not find the 'org_logo_url' column of 'settings_app' in the schema cache" },
      { message: "Could not find the 'org_banner_url' column of 'settings_app' in the schema cache" },
    ]);
    expect(saved.helpdesk_sla.holidays).toEqual(['2027-01-02']);
    expect(saved).not.toHaveProperty('org_display_name');
  });

  it('returns null when the named column is not on the row', () => {
    const error = {
      message: "Could not find the 'org_banner_url' column of 'settings_app' in the schema cache",
    };
    expect(missingSettingsAppColumn(error, { id: 1, helpdesk_sla: {} })).toBeNull();
  });

  it('keeps an explicit holiday list that omits New Year', () => {
    const policy = resolveHelpdeskSlaPolicy({
      helpdesk_sla: { holidays: ['2027-01-02', '2027-02-06'] },
    });
    expect(policy.holidays).toEqual(['2027-01-02', '2027-02-06']);
    expect(policy.holidays).not.toContain('2027-01-01');
  });
});
