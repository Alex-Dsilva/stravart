import { describe, expect, it } from 'vitest';
import { milestoneOf, milestoneText } from './guide';

describe('progress milestones', () => {
  it('names the last milestone reached', () => {
    expect(milestoneOf(0)).toBe(0);
    expect(milestoneOf(0.249)).toBe(0);
    expect(milestoneOf(0.25)).toBe(25);
    expect(milestoneOf(0.5)).toBe(50);
    expect(milestoneOf(0.8)).toBe(75);
    expect(milestoneOf(0.979)).toBe(75);
    expect(milestoneOf(0.98)).toBe(100); // GPS rarely catches every metre
    expect(milestoneOf(1)).toBe(100);
  });

  it('cheers in plain words', () => {
    expect(milestoneText(50, 'the route')).toBe('Halfway! 50% of the route is drawn.');
    expect(milestoneText(100, 'today’s part')).toMatch(/^All of today’s part is drawn/);
  });
});
