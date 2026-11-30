import { describe, expect, it } from 'vitest';
import { balanceBubble } from '../src/overlay/balance-view';

describe('balance bubble text', () => {
  it('shows the total and the breakdown in CNY', () => {
    const view = balanceBubble({
      currency: 'CNY',
      total: '110.00',
      granted: '10.00',
      toppedUp: '100.00',
      available: true,
    });
    expect(view.title).toContain('¥110.00');
    expect(view.body).toContain('¥10.00');
    expect(view.body).toContain('¥100.00');
  });

  it('marks an unavailable balance', () => {
    const view = balanceBubble({
      currency: 'CNY',
      total: '0.00',
      granted: '0.00',
      toppedUp: '0.00',
      available: false,
    });
    expect(view.body).not.toBe('');
    expect(view.body).toContain('¥0.00');
  });
});
