import { expect, test } from './fixtures';
import { dateRange } from './helpers/dates';

// Night Shift spike: a CrossCheck-style cross-user unit. The view-only user owns
// nothing, so every read of the admin-owned website must be refused.
const READS = [
  { suffix: '', params: undefined },
  { suffix: '/stats', params: {} },
  { suffix: '/metrics', params: { type: 'path' } },
];

test.describe("cross-user access to another owner's website (spike)", () => {
  for (const { suffix, params } of READS) {
    test(`viewer is refused GET /api/websites/{id}${suffix}`, async ({ viewer, seed }) => {
      const response = await viewer.get(`/api/websites/${seed.website.id}${suffix}`, {
        params: params && dateRange(seed, params),
      });

      expect([401, 403, 404]).toContain(response.status);
    });
  }
});
