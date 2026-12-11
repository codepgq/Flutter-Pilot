interface PilotCase {
  name: string;
  runnerName: string;
  sceneId: string;
  httpRules: string[];
  httpPath?: string;
  wsRule?: string;
}

interface FlutterSuite {
  id: string;
  label: string;
  file: string;
  mode: 'runner' | 'pilot';
  cases: PilotCase[];
}

export function loadFlutterE2eConfig(
  configFile: string,
  overrides?: { flutterBin?: string; device?: string },
): Promise<{
  workspace: string;
  cwd: string;
  flutterBin: string;
  device: string;
  args: string[];
  suites: FlutterSuite[];
}>;

export function legacyFlutterSuite(cases: { name: string }[]): FlutterSuite;
