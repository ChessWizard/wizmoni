import { arrange, insertAt, settle } from './layout';
import type { DashboardRange, PlacedWidget, Widget, WidgetKind } from './model';
import { MAX_WIDGETS, addWidget, replaceWidget } from './model';
import type { ChangedSetting, DropReason } from './plan-settings';

export interface CurrentBoard {
  name: string;
  description: string | null;
  range: DashboardRange;
  widgets: readonly PlacedWidget[];
}

export interface Place {
  col: number;
  row: number;
}

export type PlannedChange =
  | { action: 'add'; widget: Widget; place: Place | null; reason: string }
  | { action: 'update'; before: PlacedWidget; widget: Widget; place: Place | null; settings: ChangedSetting[]; reason: string }
  | { action: 'remove'; widget: Widget; reason: string };

export interface PlannedBoard {
  name: string | null;
  description: string | null;
  range: DashboardRange | null;
  summary: string;
  gaps: string[];
  changes: PlannedChange[];
  dropped: { title: string; kind: WidgetKind; reason: DropReason; detail?: string }[];
}

/** The board after the chosen changes: removed widgets leave first, then sizes change, then every widget with a place goes there. */
export function applyChanges(current: readonly PlacedWidget[], changes: readonly PlannedChange[]): { widgets: PlacedWidget[]; touched: string[] } {
  const gone = new Set(changes.flatMap((change) => (change.action === 'remove' ? [change.widget.id] : [])));
  const has = (list: readonly PlacedWidget[], id: string) => list.some((widget) => widget.id === id);
  let list: PlacedWidget[] = gone.size ? settle(current.filter((widget) => !gone.has(widget.id))) : [...current];
  const touched: string[] = [];
  const moved: { widget: Widget; place: Place }[] = [];
  for (const change of changes) {
    if (change.action !== 'update' || !has(list, change.widget.id)) continue;
    touched.push(change.widget.id);
    if (change.place) moved.push({ widget: change.widget, place: change.place });
    else list = replaceWidget(list, change.widget);
  }
  if (moved.length) list = settle(list.filter((widget) => !moved.some((item) => item.widget.id === widget.id)));
  const room = MAX_WIDGETS - list.length - moved.length;
  const added = changes.flatMap((change) => (change.action === 'add' && !has(current, change.widget.id) ? [change] : [])).slice(0, Math.max(0, room));
  const placed = [...moved, ...added.flatMap(({ widget, place }) => (place ? [{ widget, place }] : []))].sort((a, b) => a.place.row - b.place.row || a.place.col - b.place.col);
  for (const { widget, place } of placed) list = insertAt(list, widget, place.col, place.row);
  const rest = added.filter((change) => !change.place).map((change) => change.widget);
  list = list.length ? rest.reduce(addWidget, list) : arrange(rest);
  return { widgets: list, touched: [...touched, ...added.map((change) => change.widget.id)] };
}

export const BOARD_PARTS = ['name', 'description', 'range'] as const;
export type BoardPart = (typeof BOARD_PARTS)[number];

export function changeKey(change: PlannedChange): string {
  return `${change.action}:${change.widget.id}`;
}

/** A plan without what someone left out of it, named by change key or by part of the board. */
export function choosePlan(plan: PlannedBoard, left: ReadonlySet<string>): PlannedBoard {
  return {
    ...plan,
    name: left.has('name') ? null : plan.name,
    description: left.has('description') ? null : plan.description,
    range: left.has('range') ? null : plan.range,
    changes: plan.changes.filter((change) => !left.has(changeKey(change))),
  };
}

export function planSize(plan: PlannedBoard): number {
  return plan.changes.length + BOARD_PARTS.filter((part) => plan[part] !== null).length;
}

/** How many widgets a board would hold with the changes made. */
export function widgetsAfter(current: readonly PlacedWidget[], changes: readonly PlannedChange[]): number {
  return changes.reduce((count, change) => count + (change.action === 'add' ? 1 : change.action === 'remove' ? -1 : 0), current.length);
}
