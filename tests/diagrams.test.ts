import { describe, expect, it } from 'vitest';
import { layoutFlow, layoutSequence, wrapLabel } from '@/core/diagrams/layout';
import type { Flowchart, Pie, Sequence } from '@/core/diagrams/mermaid';
import { readDiagram } from '@/core/diagrams/mermaid';

const flow = (text: string) => readDiagram(text) as Flowchart;
const lines = (chart: Flowchart) => chart.lines.map((line) => [line.from, line.to, line.label, line.style, line.end]);

describe('flowcharts', () => {
  it('reads shapes, labels and directions', () => {
    const chart = flow('flowchart LR\n  A[Start here] --> B{Ready?}\n  B -->|yes| C[(Orders)]\n  B -- no --> D([Stop])\n  C -.-> E((x))\n  D ==> F{{"a (b) | c"}}');
    expect(chart.direction).toBe('LR');
    expect(chart.nodes.map((node) => [node.id, node.label, node.shape])).toEqual([
      ['A', 'Start here', 'box'],
      ['B', 'Ready?', 'diamond'],
      ['C', 'Orders', 'database'],
      ['D', 'Stop', 'stadium'],
      ['E', 'x', 'circle'],
      ['F', 'a (b) | c', 'hexagon'],
    ]);
    expect(lines(chart)).toEqual([
      ['A', 'B', '', 'solid', 'arrow'],
      ['B', 'C', 'yes', 'solid', 'arrow'],
      ['B', 'D', 'no', 'solid', 'arrow'],
      ['C', 'E', '', 'dotted', 'arrow'],
      ['D', 'F', '', 'thick', 'arrow'],
    ]);
  });

  it('reads chains, sets of nodes, plain lines and labels written inside a line', () => {
    const chart = flow('graph TD\nA & B --> C --> D\nC --- E\nE -. later .-> A\nD == big ==> E; E --> F');
    expect(chart.direction).toBe('TB');
    expect(lines(chart)).toEqual([
      ['A', 'C', '', 'solid', 'arrow'],
      ['B', 'C', '', 'solid', 'arrow'],
      ['C', 'D', '', 'solid', 'arrow'],
      ['C', 'E', '', 'solid', 'none'],
      ['E', 'A', 'later', 'dotted', 'arrow'],
      ['D', 'E', 'big', 'thick', 'arrow'],
      ['E', 'F', '', 'solid', 'arrow'],
    ]);
  });

  it('reads compact links and names with dashes', () => {
    expect(lines(flow('flowchart TB\nweb-app-->orders-api\norders-api---db[(Data)]'))).toEqual([
      ['web-app', 'orders-api', '', 'solid', 'arrow'],
      ['orders-api', 'db', '', 'solid', 'none'],
    ]);
  });

  it('reads groups inside groups, and a line drawn to a group', () => {
    const chart = flow('flowchart LR\nsubgraph cloud[Cloud]\n  subgraph data\n    db[(DB)]\n  end\n  api\nend\nuser --> cloud\napi --> db');
    expect(chart.groups).toEqual([
      { id: 'cloud', title: 'Cloud', parent: null },
      { id: 'data', title: 'data', parent: 'cloud' },
    ]);
    expect(chart.nodes.find((node) => node.id === 'db')?.group).toBe('data');
    expect(lines(chart)[0].slice(0, 2)).toEqual(['user', 'db']);
  });

  it('ignores styling, comments and front matter', () => {
    const chart = flow('---\ntitle: x\n---\nflowchart TD\n%% note\nclassDef hot fill:#f00\nA:::hot --> B\nstyle A fill:#fff\nlinkStyle 0 stroke:#000');
    expect(chart.nodes.map((node) => node.id)).toEqual(['A', 'B']);
  });

  it('answers nothing for what it cannot draw', () => {
    expect(readDiagram('classDiagram\nA <|-- B')).toBeNull();
    expect(readDiagram('')).toBeNull();
    expect(readDiagram('flowchart LR')).toBeNull();
    expect(readDiagram('just text')).toBeNull();
  });
});

function overlaps(boxes: readonly { x: number; y: number; w: number; h: number }[]): number {
  let count = 0;
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => (count += a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5 ? 1 : 0)));
  return count;
}

describe('flowchart layout', () => {
  const cases = {
    chain: 'flowchart TB\nA-->B-->C-->D',
    wide: 'flowchart LR\nA-->B\nA-->C\nA-->D\nA-->E\nB & C & D & E-->F',
    loop: 'flowchart TB\nA-->B\nB-->C\nC-->A\nC-->C\nB-->D',
    long: 'flowchart TB\nA-->B-->C-->D-->E\nA-->|skips everything|E\nE-->A',
    groups: 'flowchart LR\nsubgraph one[First group]\nA-->B\nend\nsubgraph two[Second group]\nC-->D\nend\nA-->C\nB-->D\nE-->A',
    alone: 'flowchart TB\nA\nB\nC-->D',
  };
  for (const [name, text] of Object.entries(cases))
    it(`places "${name}" without overlaps and inside its own frame`, () => {
      const chart = flow(text);
      const placed = layoutFlow(chart);
      expect(overlaps(placed.nodes)).toBe(0);
      expect(placed.lines).toHaveLength(chart.lines.length);
      for (const box of [...placed.nodes, ...placed.groups]) {
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.w).toBeLessThanOrEqual(placed.width);
        expect(box.y + box.h).toBeLessThanOrEqual(placed.height);
      }
      for (const line of placed.lines) expect(line.d).toMatch(/^M[-\d. ]+[LC]/);
    });

  it('follows the direction of the chart', () => {
    const at = (text: string) => new Map(layoutFlow(flow(text)).nodes.map((node) => [node.id, node]));
    expect(at('flowchart TB\nA-->B').get('A')!.y).toBeLessThan(at('flowchart TB\nA-->B').get('B')!.y);
    expect(at('flowchart BT\nA-->B').get('A')!.y).toBeGreaterThan(at('flowchart BT\nA-->B').get('B')!.y);
    expect(at('flowchart LR\nA-->B').get('A')!.x).toBeLessThan(at('flowchart LR\nA-->B').get('B')!.x);
    expect(at('flowchart RL\nA-->B').get('A')!.x).toBeGreaterThan(at('flowchart RL\nA-->B').get('B')!.x);
  });

  it('keeps an arrow that goes back pointing at its target', () => {
    const chart = layoutFlow(flow('flowchart TB\nA-->B\nB-->A'));
    expect(chart.lines.map((line) => [line.start, line.end])).toEqual([
      ['none', 'arrow'],
      ['arrow', 'none'],
    ]);
  });

  it('keeps nodes outside a group out of its frame', () => {
    const placed = layoutFlow(flow(cases.groups));
    const outside = placed.nodes.find((node) => node.id === 'E')!;
    expect(placed.groups).toHaveLength(2);
    for (const group of placed.groups) expect(overlaps([group, outside])).toBe(0);
    expect(overlaps(placed.groups)).toBe(0);
  });

  it('breaks long labels at words', () => {
    expect(wrapLabel('a service that keeps the orders of every shop')).toEqual(['a service that keeps the', 'orders of every shop']);
    expect(wrapLabel('one\ntwo')).toEqual(['one', 'two']);
    expect(wrapLabel('x'.repeat(60)).join('')).toBe('x'.repeat(60));
  });
});

describe('sequence diagrams and pies', () => {
  const text = 'sequenceDiagram\n  autonumber\n  actor U as User\n  participant A as API\n  U->>+A: POST /orders\n  Note over U,A: signed\n  alt stock\n    A-->>-U: 201\n  else none\n    A--xU: 409\n  end\n  A->>A: clean up\n  A-)Q: event';

  it('reads people, messages, notes and frames', () => {
    const sequence = readDiagram(text) as Sequence;
    expect(sequence.numbered).toBe(true);
    expect(sequence.participants).toEqual([
      { id: 'U', name: 'User', actor: true },
      { id: 'A', name: 'API', actor: false },
      { id: 'Q', name: 'Q', actor: false },
    ]);
    expect(sequence.items.map((item) => item.kind)).toEqual(['message', 'note', 'open', 'message', 'branch', 'message', 'close', 'message', 'message']);
    expect(sequence.items[3]).toMatchObject({ from: 'A', to: 'U', text: '201', dashed: true, head: 'arrow' });
    expect(sequence.items[5]).toMatchObject({ head: 'cross' });
    expect(sequence.items[8]).toMatchObject({ to: 'Q', head: 'open' });
  });

  it('places everything in reading order inside its frame', () => {
    const placed = layoutSequence(readDiagram(text) as Sequence);
    const ys = placed.marks.filter((mark) => mark.kind === 'message').map((mark) => mark.y);
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
    expect(placed.columns.map((column) => column.x)).toEqual([...placed.columns.map((column) => column.x)].sort((a, b) => a - b));
    for (const mark of placed.marks) if (mark.kind === 'frame') expect(mark.x + mark.w).toBeLessThanOrEqual(placed.width);
    for (const column of placed.columns) expect(column.x + column.w / 2).toBeLessThanOrEqual(placed.width);
  });

  it('closes a frame that is still being written', () => {
    const sequence = readDiagram('sequenceDiagram\nA->>B: x\nloop every minute\nB->>A: y') as Sequence;
    expect(sequence.items[sequence.items.length - 1].kind).toBe('close');
    expect(layoutSequence(sequence).marks.find((mark) => mark.kind === 'frame')).toMatchObject({ name: 'loop', text: 'every minute' });
  });

  it('reads a pie', () => {
    expect(readDiagram('pie showData title Traffic\n "Web" : 60\n "App" : 40') as Pie).toEqual({
      kind: 'pie',
      title: 'Traffic',
      parts: [
        { label: 'Web', value: 60 },
        { label: 'App', value: 40 },
      ],
    });
  });
});
