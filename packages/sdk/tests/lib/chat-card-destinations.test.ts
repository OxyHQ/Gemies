import { describe, expect, it } from 'vitest';
import { contactDestinations } from '../../src/lib/chat-card-destinations';

describe('contact destinations', () => {
  it('opens only the number or email address shown on a contact card', () => {
    expect(contactDestinations('+1 (202) 555-0143', 'team+design@example.org')).toEqual({
      call: 'tel:+12025550143',
      email: 'mailto:team%2Bdesign@example.org',
    });
    expect(contactDestinations('555;ext=2')).toEqual({ call: undefined, email: undefined });
    expect(contactDestinations()).toEqual({ call: undefined, email: undefined });
  });
});
