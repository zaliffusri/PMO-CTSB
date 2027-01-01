export const OPTIONAL_SETTINGS_COLUMNS = new Set([
  'helpdesk_sla',
  'org_display_name',
  'org_tagline',
  'org_logo_url',
  'org_banner_url',
  'epbt_modules',
]);

export function isSettingsSchemaError(error) {
  return /schema cache|PGRST204|Could not find|does not exist/i.test(String(error?.message || ''));
}

/** Column named in a PostgREST/Postgres missing-column error, if it is on the row. */
export function missingSettingsAppColumn(error, row) {
  const msg = String(error?.message || '');
  const match = msg.match(/Could not find the '([^']+)' column/i)
    || msg.match(/column "([^"]+)"/i)
    || msg.match(/'([^']+)' column/i);
  const column = match?.[1];
  if (!column || !row || !Object.prototype.hasOwnProperty.call(row, column)) return null;
  return column;
}
