import { describe, expect, test } from 'vitest';
import { crosscheckSonarDrill } from './crosscheck-sonar-drill';

describe('crosscheckSonarDrill', () => {
  test('returns 1 for a positive number', () => {
    expect(crosscheckSonarDrill(5)).toBe(1);
  });

  test('returns 0 for zero and negative numbers', () => {
    expect(crosscheckSonarDrill(0)).toBe(0);
    expect(crosscheckSonarDrill(-1)).toBe(0);
  });
});
