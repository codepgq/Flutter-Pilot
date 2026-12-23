import { createHash } from 'node:crypto';
import { z } from 'zod';

type Member = string | { testId: string };
type Suite = { id: string; cases: Member[] };
export const caseFilters = z
  .array(
    z
      .object({
        suite: z.string().min(1),
        keys: z.array(z.string().min(1)).min(1).max(100),
      })
      .strict(),
  )
  .max(100);
export type CaseFilters = z.infer<typeof caseFilters>;

export function members<T extends Member>(cases: T[]) {
  const seen = new Map<string, number>();
  return cases.map((item) => {
    const testId = typeof item === 'string' ? item : item.testId;
    const n = (seen.get(testId) ?? 0) + 1;
    seen.set(testId, n);
    return { item, testId, key: n === 1 ? testId : testId + '#' + n };
  });
}

export function selectedMembers<T extends Member>(suite: { id: string; cases: T[] }, filters?: CaseFilters) {
  const keys = filters?.find((f) => f.suite === suite.id)?.keys;
  const entries = members(suite.cases);
  if (!keys) return entries;
  const selected = entries.filter((m) => keys.includes(m.key));
  if (!selected.length || selected.length !== keys.length)
    throw Error('批次 ' + suite.id + ' 的用例选择已失效，请重新选择业务套件。');
  return selected;
}

// Carry only a positional mask bound to the exact ordered suite definitions into the worker.
const subsetSchema = z
  .object({
    revision: z.string().length(64),
    masks: z
      .array(z.string().regex(/^[01]{1,100}$/))
      .min(1)
      .max(100),
  })
  .strict();
export type BatchSubset = z.infer<typeof subsetSchema>;
function revision(suites: Suite[]) {
  return createHash('sha256').update(JSON.stringify(suites)).digest('hex');
}
export function batchSubset(suites: Suite[], filters?: CaseFilters): BatchSubset | undefined {
  if (!filters?.some((f) => suites.some((s) => s.id === f.suite))) return;
  return {
    revision: revision(suites),
    masks: suites.map((s) => {
      const keys = new Set(selectedMembers(s, filters).map((m) => m.key));
      return members(s.cases)
        .map((m) => (keys.has(m.key) ? '1' : '0'))
        .join('');
    }),
  };
}
export function filteredSuites<T extends Suite>(suites: T[], subset?: BatchSubset) {
  if (subset === undefined) return suites;
  const { revision: expected, masks } = subsetSchema.parse(subset);
  if (
    expected !== revision(suites) ||
    suites.length !== masks.length ||
    suites.some((s, i) => s.cases.length !== masks[i].length || !masks[i].includes('1'))
  )
    throw Error('批次内容已更改，请重新选择用例。');
  return suites.map((s, i) => ({ ...s, cases: s.cases.filter((_, j) => masks[i][j] === '1') }) as T);
}
