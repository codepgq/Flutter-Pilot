export interface DashboardTest {
  id: string;
  command?: string;
}
export interface DashboardRun {
  id: string;
  testId: string;
  command: string;
  status: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  exitCode: number | null;
  signal: string | null;
  failure: string | null;
  stdout: string;
  stderr: string;
}
export function discoverTests(packageFile: string): Promise<DashboardTest[]>;
export function summarizeFailure(
  exitCode: number | null,
  signal: string | null,
  stderr: string,
  stdout: string,
  errorMessage?: string,
): string | null;
export function createTestRunner(options: {
  tests: DashboardTest[];
  reportDir: string;
  cwd: string;
  spawn?: (...args: any[]) => any;
  now?: () => Date;
}): {
  run(testId: string): Promise<DashboardRun>;
  getActive(): Pick<DashboardRun, 'id' | 'testId' | 'status'> | null;
};
export function renderReport(run: Partial<DashboardRun>): string;
export function renderExperimentReport(experiment: Record<string, unknown>): string;

export function redactSecrets(value?: string): string;

export function startDashboard(options?: {
  listenPort?: number;
  reportDir?: string;
  cwd?: string;
  pilotWorkspace?: string;
  flutterBin?: string;
  flutterDevice?: string;
  flutterConfig?: string;
  flutterEnvironment?: (...args: any[]) => Promise<any>;
  flutterLaunch?: (...args: any[]) => any;
  pilotConnect?: (workspace: string) => Promise<{
    call(name: string, args?: Record<string, unknown>): Promise<unknown>;
    close(): Promise<void>;
  }>;
}): Promise<{ port: number; close(): Promise<void> }>;
