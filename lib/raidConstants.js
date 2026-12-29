/** RAID is hidden from the project workspace and excluded from project health. */
export const RAID_ENABLED = false;

export const RAID_KINDS = [
  { id: 'risk', label: 'Risk' },
  { id: 'assumption', label: 'Assumption' },
  { id: 'issue', label: 'Impediment' },
  { id: 'dependency', label: 'Dependency' },
];

export const RAID_STATUSES = [
  { id: 'open', label: 'Open' },
  { id: 'watching', label: 'Watching' },
  { id: 'mitigating', label: 'Mitigating' },
  { id: 'closed', label: 'Closed' },
];

export const RAID_IMPACTS = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'critical', label: 'Critical' },
];
