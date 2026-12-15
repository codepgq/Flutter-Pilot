export function checkSimulator(device: string, inventory: unknown): void;
export function requireTestSimulator(device: string, signal?: AbortSignal): Promise<void>;
export function findBootedTestSimulator(signal?: AbortSignal): Promise<string>;
export const simulatorId: RegExp;
export function checkFlutterTestDevice(
  flutter: string,
  cwd: string,
  device: string,
  signal?: AbortSignal,
): Promise<void>;
export function prepareTestSimulator(device?: string, signal?: AbortSignal): Promise<string>;
