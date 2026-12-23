export const modeNames = { selfCheck: '功能验证', business: '业务测试', all: '完整测试' } as const;
export type QuickMode = keyof typeof modeNames;
export function quickMode(value: unknown): QuickMode {
  if (value === undefined) return 'business';
  if (value === 'business' || value === 'selfCheck' || value === 'all') return value;
  throw Error('测试模式必须是 business、selfCheck 或 all。');
}
export type QuickPlan = {
  network?: 'mock_scene' | 'real_api' | 'mixed';
  suites: string[];
  unique: number;
  total: number;
  caseIds?: string[];
  timeline?: QuickSuite[];
};
export type QuickPlans = Partial<Record<QuickMode, QuickPlan>>;

export function formatDuration(ms: number) {
  if (ms < 1000) return Math.max(0, Math.round(ms)) + ' ms';
  const tenths = Math.round(ms / 100);
  const minutes = Math.floor(tenths / 600);
  return (minutes ? minutes + ' 分 ' : '') + ((tenths % 600) / 10).toFixed(1) + ' 秒';
}

export interface QuickCase {
  durationMs?: number;
  startedAt?: number;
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

export type BusinessPickerData = {
  revision: string;
  warning?: string;
  batches: { id: string; cases: { key: string; testId: string; name: string; selected: boolean }[] }[];
  ungrouped: { testId: string; name: string }[];
};
