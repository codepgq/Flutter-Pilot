import { createHash } from 'node:crypto';
import type { Action, Element, GraphEdge, GraphNode, MonkeyConfig, Observation, Selector } from './model';

export const identityHash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);

export const actionId = (action: Action) =>
  identityHash(
    action.keyName
      ? [action.identity, action.tool, action.direction, action.keyName]
      : [action.identity, action.tool, action.direction],
  );

export interface Candidate {
  action: Action;
  selector: Selector;
  inputKind?: string;
  inputOptions?: readonly number[];
  element?: Element;
  navigation?: boolean;
}

type Focus = NonNullable<NonNullable<MonkeyConfig['planning']>['focus']>[number];
export const automaticModule = { id: 'auto', name: '自动探索' };
export const focusId = (index: number) => 'focus-' + (index + 1);
const routePath = (route?: string) => route?.split(/[?#]/)[0];

export function matchesTarget(candidate: Candidate, targets?: MonkeyConfig['deferTargets']) {
  const key = candidate.element?.key ?? candidate.action.stable?.key;
  const testId = candidate.element?.testId ?? candidate.action.stable?.testId;
  return (
    (key !== undefined && targets?.widgetKeys?.includes(key)) ||
    (testId !== undefined && targets?.testIds?.includes(testId))
  );
}

export function focusForEntry(candidate: Candidate, focus: readonly Focus[]) {
  if (candidate.action.tool !== 'tap') return -1;
  return focus.findIndex(
    ({ entry }) =>
      ('widgetKey' in entry && candidate.action.stable?.key === entry.widgetKey) ||
      ('testId' in entry && candidate.action.stable?.testId === entry.testId),
  );
}

export function isBoundary(candidate: Candidate, targets?: MonkeyConfig['deferTargets']) {
  return (
    !!candidate.element?.leavesApp ||
    ['cycle_background', 'cycle_page_visibility'].includes(candidate.action.tool) ||
    !!matchesTarget(candidate, targets)
  );
}

export function boundaryId(candidate: Candidate) {
  const target = candidate.action.stable;
  return target
    ? identityHash([target.source, target.key, target.testId, target.frame])
    : candidate.action.identity;
}

export const isStressAction = ({ action }: Candidate) =>
  ['double_tap', 'long_press', 'pinch', 'rotate_gesture', 'rotate_viewport', 'rotate_device'].includes(
    action.tool,
  );

export class ExplorationMap {
  readonly modules = new Map<string, { id: string; name: string; focus?: Focus }>([
    [automaticModule.id, automaticModule],
  ]);
  readonly screens = new Map<
    string,
    {
      ordinary: string[];
      pressure: string[];
      inputs: Map<string, number>;
      deferred: { action: string; target: string }[];
      depth: number;
    }
  >();
  private readonly routes = new Map<string, Map<string, GraphEdge>>();
  private root?: string;
  readonly observedFocus = new Set<number>();
  private readonly focus: readonly Focus[];
  constructor(
    readonly config: MonkeyConfig,
    readonly nodes: Map<string, GraphNode>,
  ) {
    this.focus = config.mode === 'planned' ? (config.planning?.focus ?? []) : [];
    for (const [index, focus] of this.focus.entries())
      this.modules.set(focusId(index), { id: focusId(index), name: focus.name, focus });
  }

  see(state: string, screen: Observation, candidates: readonly Candidate[], from?: string, via?: Candidate) {
    const node = this.nodes.get(state);
    if (!node) return;
    this.root ??= state;
    const parent = from ? this.nodes.get(from) : undefined;
    const index = this.focus.findIndex(
      ({ entry }) => 'route' in entry && routePath(screen.route) === entry.route,
    );
    const entryIndex = via && from !== state ? focusForEntry(via, this.focus) : -1;
    for (const candidate of candidates) {
      const match = focusForEntry(candidate, this.focus);
      if (match >= 0) this.observedFocus.add(match);
    }
    if (index >= 0) node.module = focusId(index);
    else if (entryIndex >= 0) node.module = focusId(entryIndex);
    else if (!node.module) {
      if (
        via &&
        from !== state &&
        (from === this.root || (via.element?.navigation === true && via.element.type === 'tab')) &&
        parent?.page !== node.page
      ) {
        const id = 'branch-' + via.action.identity;
        if (!this.modules.has(id) && this.modules.size < 100)
          this.modules.set(id, { id, name: '入口 ' + this.modules.size });
        if (this.modules.has(id)) node.module = id;
      }
      node.module ??= parent?.module ?? automaticModule.id;
    }
    node.uncertainIdentity = !screen.route;
    const internal = candidates.filter((candidate) => !isBoundary(candidate, this.config.deferTargets));
    const standard = internal.filter((candidate) => !isStressAction(candidate));
    const ordinary = [
      ...new Set(
        (this.config.mode === 'stress' || this.config.mode === 'hybrid' || !standard.length
          ? internal
          : standard
        ).map(({ action }) => actionId(action)),
      ),
    ].slice(0, 500);
    const pressure = [
      ...new Set(internal.filter(isStressAction).map(({ action }) => actionId(action))),
    ].slice(0, 500);
    const deferred = candidates
      .filter(
        (item) =>
          isBoundary(item, this.config.deferTargets) &&
          (item.action.stable || item.element?.leavesApp || !item.element),
      )
      .map((item) => ({ action: actionId(item.action), target: boundaryId(item) }))
      .slice(0, 500);
    const prior = this.screens.get(state);
    const depth = from === undefined ? (prior?.depth ?? 0) : (this.screens.get(from)?.depth ?? 0) + 1;
    const inputs = new Map(
      candidates
        .filter((candidate) => candidate.inputOptions && !isBoundary(candidate, this.config.deferTargets))
        .map((candidate) => [actionId(candidate.action), candidate.inputOptions!.length]),
    );
    this.screens.set(state, {
      ordinary,
      pressure,
      inputs,
      deferred,
      depth: Math.min(prior?.depth ?? Infinity, depth),
    });
    this.update(state);
  }

  update(state: string) {
    const node = this.nodes.get(state);
    const screen = this.screens.get(state);
    if (!node || !screen) return;
    node.exploration =
      this.frontier(state) > 0
        ? 'partial'
        : screen.deferred.some(({ action }) => !node.executed[action])
          ? 'deferred'
          : 'exhausted';
  }

  assignFocus(state: string, index: number) {
    const node = this.nodes.get(state);
    if (node) node.module = focusId(index);
  }

  frontier(state: string) {
    const node = this.nodes.get(state);
    const screen = this.screens.get(state);
    return (
      screen?.ordinary.filter(
        (id) => !node?.executed[id] || (node.inputCategories?.[id] ?? 0) < (screen.inputs.get(id) ?? 0),
      ).length ?? 0
    );
  }

  navigation(from: string, to: string, candidate: Candidate) {
    if (from === to || !this.nodes.has(to)) return;
    const { action } = candidate;
    if (!(
      (action.tool === 'tap' &&
        action.stable &&
        (candidate.navigation || focusForEntry(candidate, this.focus) >= 0)) ||
      action.tool === 'back'
    ))
      return;
    const edges = this.routes.get(from) ?? new Map();
    const id = actionId(action);
    const prior = edges.get(id);
    if (prior && prior.to !== to) {
      prior.to = ''; // This action has multiple observed destinations.
    } else if (prior) prior.count++;
    else edges.set(id, { from, to, action: id, tool: action.tool, count: 1 });
    this.routes.set(from, edges);
  }

  invalidate(from: string, action: Action) {
    this.routes.get(from)?.delete(actionId(action));
  }

  reachable(state: string, local: readonly Candidate[]) {
    const ids = new Map<string, number>();
    for (const { action } of local) {
      const id = actionId(action);
      ids.set(id, (ids.get(id) ?? 0) + 1);
    }
    const paths = new Map<string, { distance: number; first?: string }>([[state, { distance: 0 }]]);
    const queue = [state];
    for (const from of queue) {
      const prior = paths.get(from)!;
      const edges = [...(this.routes.get(from)?.values() ?? [])].sort((a, b) => a.count - b.count);
      for (const edge of edges) {
        if (!edge.to || paths.has(edge.to) || (from === state && ids.get(edge.action) !== 1)) continue;
        paths.set(edge.to, { distance: prior.distance + 1, first: prior.first ?? edge.action });
        queue.push(edge.to);
      }
    }
    return paths;
  }
}
