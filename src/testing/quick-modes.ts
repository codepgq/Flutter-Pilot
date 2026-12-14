export const modeNames = { selfCheck: '功能验证', business: '业务测试', all: '完整测试' } as const;
export type QuickMode = keyof typeof modeNames;
export function quickMode(value: unknown): QuickMode {
  if (value === undefined) return 'business';
  if (value === 'business' || value === 'selfCheck' || value === 'all') return value;
  throw Error('测试模式必须是 business、selfCheck 或 all。');
}
export type QuickPlan = {
  suites: string[];
  unique: number;
  total: number;
  caseIds?: string[];
  timeline?: QuickSuite[];
};
export type QuickPlans = Partial<Record<QuickMode, QuickPlan>>;

export interface QuickCase {
  testId: string;
  name?: string;
  status: 'pending' | 'running' | 'passed' | 'failed' | 'error' | 'skipped' | 'uncertain' | 'cancelled';
  reason?: string;
}
export interface QuickSuite {
  suite: string;
  stage?: 'business' | 'selfCheck';
  cases: QuickCase[];
  reason?: string;
}
