import { describe, it, expect } from 'vitest';
import {
  ISSUE_INTAKE_CHANNELS,
  ISSUE_RESOLUTION_METHODS,
  intakeChannelLabel,
  resolutionMethodLabel,
} from '../lib/issueConstants.js';
import { parseResolutionMethod } from '../lib/issueWorkflow.js';

describe('ticket-only helpdesk channels', () => {
  it('offers client ticket as the only current intake and resolution channel', () => {
    expect(ISSUE_INTAKE_CHANNELS.map((c) => c.id)).toEqual(['helpdesk']);
    expect(ISSUE_RESOLUTION_METHODS.map((m) => m.id)).toEqual(['ticket']);
    expect(intakeChannelLabel('helpdesk')).toBe('Client ticket');
    expect(resolutionMethodLabel('ticket')).toBe('Client ticket');
  });

  it('still labels historical mediums on old records', () => {
    expect(intakeChannelLabel('whatsapp')).toBe('WhatsApp');
    expect(resolutionMethodLabel('call')).toBe('Phone call');
  });

  it('accepts only ticket as a new resolution method', () => {
    expect(parseResolutionMethod('ticket')).toBe('ticket');
    expect(parseResolutionMethod('whatsapp')).toBeNull();
    expect(parseResolutionMethod('call')).toBeNull();
  });
});
