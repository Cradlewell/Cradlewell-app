// Minimal expect() on top of node:assert so tests run with `node --test` (no bundler needed).
import assert from 'node:assert/strict';

export function expect(actual) {
  return {
    toBe: (v) => assert.strictEqual(actual, v),
    toEqual: (v) => assert.deepStrictEqual(actual, v),
    toContain: (v) => assert.ok(actual.includes(v), `expected ${JSON.stringify(actual)} to contain ${JSON.stringify(v)}`),
    toMatch: (re) => assert.match(String(actual), re),
    toBeNull: () => assert.strictEqual(actual, null),
    toBeUndefined: () => assert.strictEqual(actual, undefined),
    toHaveLength: (n) => assert.strictEqual(actual.length, n),
    get not() {
      return { toContain: (v) => assert.ok(!actual.includes(v), `expected not to contain ${JSON.stringify(v)}`) };
    },
  };
}
