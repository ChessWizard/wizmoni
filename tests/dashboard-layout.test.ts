import { describe, expect, it } from 'vitest';
import type { Placed, Tile } from '@/core/dashboards/layout';
import { GRID_COLUMNS, append, arrange, columnNear, insertAt, insertCopy, moveInOrder, moveStep, moveTo, resizeTo, rowsOf, settle, without } from '@/core/dashboards/layout';

function board(...rows: string[]): Placed[] {
  const found = new Map<string, Placed>();
  rows.forEach((line, row) => {
    [...line].forEach((letter, col) => {
      if (letter === '.') return;
      const tile = found.get(letter);
      if (!tile) found.set(letter, { id: letter, col, row, w: 1, h: 1 });
      else found.set(letter, { ...tile, w: Math.max(tile.w, col - tile.col + 1), h: Math.max(tile.h, row - tile.row + 1) });
    });
  });
  return [...found.values()].sort((a, b) => a.row - b.row || a.col - b.col);
}

function draw(list: readonly Placed[]): string[] {
  const grid = Array.from({ length: rowsOf(list) }, () => new Array<string>(GRID_COLUMNS).fill('.'));
  for (const tile of list) {
    for (let row = tile.row; row < tile.row + tile.h; row += 1) {
      for (let col = tile.col; col < tile.col + tile.w; col += 1) {
        expect(grid[row][col], `${tile.id} stands on ${grid[row][col]}`).toBe('.');
        grid[row][col] = tile.id;
      }
    }
  }
  return grid.map((line) => line.join(''));
}

const tiles = (...sizes: [string, number, number][]): Tile[] => sizes.map(([id, w, h]) => ({ id, w, h }));

describe('the places of a board', () => {
  it('lay out boards without places the way the browser used to flow them', () => {
    expect(draw(arrange(tiles(['R', 12, 1], ['F', 6, 2], ['I', 6, 2], ['A', 3, 1], ['B', 3, 1], ['P', 6, 2])))).toEqual(['RRRRRRRRRRRR', 'FFFFFFIIIIII', 'FFFFFFIIIIII', 'AAABBBPPPPPP', '......PPPPPP']);
    expect(draw(arrange(tiles(['P', 6, 2], ['A', 3, 1], ['B', 3, 1], ['Q', 6, 1])))).toEqual(['PPPPPPAAABBB', 'PPPPPPQQQQQQ']);
    expect(draw(arrange(tiles(['P', 8, 2], ['A', 6, 1], ['B', 4, 1])))).toEqual(['PPPPPPPP....', 'PPPPPPPP....', 'AAAAAABBBB..']);
    expect(arrange([])).toEqual([]);
  });

  it('keep stored places, repair the impossible ones and add widgets without a place after the last row', () => {
    const stored = board('AAABBB......', 'PPPPPPPPPPPP');
    expect(draw(arrange(stored))).toEqual(draw(stored));
    expect(draw(arrange([...stored, { id: 'N', w: 4, h: 1 }]))).toEqual(['AAABBB......', 'PPPPPPPPPPPP', 'NNNN........']);
    expect(draw(arrange([{ id: 'A', col: 0, row: 0, w: 6, h: 1 }, { id: 'B', col: 3, row: 0, w: 6, h: 1 }, { id: 'C', col: 11, row: 5, w: 3, h: 1 }]))).toEqual(['AAAAAA...CCC', '...BBBBBB...']);
  });

  it('settle upwards, stay settled, and answer in reading order', () => {
    const loose = board('AAA.........', '............', 'BBBBBB......', '......CCCCCC');
    const settled = settle(loose);
    expect(draw(settled)).toEqual(['AAA...CCCCCC', 'BBBBBB......']);
    expect(settled.map((tile) => tile.id)).toEqual(['A', 'C', 'B']);
    const again = settle(settled);
    again.forEach((tile, index) => expect(tile).toBe(settled[index]));
  });

  it('add beside the last row when it fits, else below it', () => {
    expect(draw(append(board('AAAAAAAAAAAA', 'PPPPPP......', 'PPPPPP......'), { id: 'N', w: 6, h: 1 }))).toEqual(['AAAAAAAAAAAA', 'PPPPPPNNNNNN', 'PPPPPP......']);
    expect(draw(append(board('AAAAAAAAAAAA', 'PPPPPP......', 'PPPPPP......'), { id: 'N', w: 12, h: 1 }))).toEqual(['AAAAAAAAAAAA', 'PPPPPP......', 'PPPPPP......', 'NNNNNNNNNNNN']);
    expect(draw(append([], { id: 'N', w: 4, h: 2 }))).toEqual(['NNNN........', 'NNNN........']);
  });

  it('put a widget at a place and a copy beside or below its original', () => {
    expect(draw(insertAt(board('AAABBBCCCDDD', 'PPPPPPQQQQQQ'), { id: 'N', w: 6, h: 1 }, 0, 1))).toEqual(['AAABBBCCCDDD', 'NNNNNNQQQQQQ', 'PPPPPP......']);
    expect(draw(insertAt(board('AAABBBCCCDDD'), { id: 'N', w: 12, h: 1 }, 5, 0))).toEqual(['NNNNNNNNNNNN', 'AAABBBCCCDDD']);
    expect(draw(insertCopy(board('AAABBB......', 'PPPPPPPPPPPP'), 'B', { id: 'N', w: 3, h: 1 }))).toEqual(['AAABBBNNN...', 'PPPPPPPPPPPP']);
    expect(draw(insertCopy(board('AAABBBCCCDDD', 'PPPPPPPPPPPP'), 'B', { id: 'N', w: 3, h: 1 }))).toEqual(['AAABBBCCCDDD', '...NNN......', 'PPPPPPPPPPPP']);
  });

  it('close the gap a removed widget leaves above others', () => {
    expect(draw(without(board('AAABBBCCCDDD', 'PPPPPPPPPPPP'), 'B'))).toEqual(['AAA...CCCDDD', 'PPPPPPPPPPPP']);
    expect(draw(without(board('AAAAAABBBBBB', 'PPPPPPQQQQQQ'), 'A'))).toEqual(['PPPPPPBBBBBB', '......QQQQQQ']);
  });
});

describe('moving a widget', () => {
  const row = board('AAABBBCCCDDD', 'PPPPPPQQQQQQ', 'PPPPPPQQQQQQ');

  it('slides the neighbours of a full row aside, one after the other', () => {
    expect(moveTo(row, 'A', 1, 0)).toBe(row);
    expect(draw(moveTo(row, 'A', 2, 0))[0]).toBe('BBBAAACCCDDD');
    expect(draw(moveTo(row, 'A', 3, 0))[0]).toBe('BBBAAACCCDDD');
    expect(draw(moveTo(row, 'A', 6, 0))[0]).toBe('BBBCCCAAADDD');
    expect(draw(moveTo(row, 'A', 9, 0))[0]).toBe('BBBCCCDDDAAA');
    expect(draw(moveTo(row, 'D', 0, 0))[0]).toBe('DDDAAABBBCCC');
    expect(draw(moveTo(row, 'A', 9, 0)).slice(1)).toEqual(draw(row).slice(1));
  });

  it('slides widgets of other widths and stacked ones as a block', () => {
    expect(draw(moveTo(board('PPPPPPAAABBB'), 'B', 0, 0))).toEqual(['BBBPPPPPPAAA']);
    expect(draw(moveTo(board('PPPPPPAAABBB'), 'P', 6, 0))).toEqual(['AAABBBPPPPPP']);
    expect(draw(moveTo(board('PPPPPPAAABBB', 'PPPPPPUUUUUU'), 'P', 6, 0))).toEqual(['AAABBBPPPPPP', 'UUUUUUPPPPPP']);
  });

  it('goes straight into free room', () => {
    expect(draw(moveTo(board('AAABBB......'), 'A', 6, 0))).toEqual(['...BBBAAA...']);
    expect(draw(moveTo(board('AAABBB......', 'PPPPPPPPPPPP'), 'B', 9, 0))).toEqual(['AAA......BBB', 'PPPPPPPPPPPP']);
    expect(draw(moveTo(board('AAA...BBB...'), 'A', 4, 0))).toEqual(['...AAABBB...']);
  });

  it('changes places with a widget of the same size elsewhere', () => {
    const four = board('PPPPPPQQQQQQ', 'PPPPPPQQQQQQ', 'RRRRRRSSSSSS', 'RRRRRRSSSSSS');
    const swapped = ['SSSSSSQQQQQQ', 'SSSSSSQQQQQQ', 'RRRRRRPPPPPP', 'RRRRRRPPPPPP'];
    expect(draw(moveTo(four, 'P', 6, 2))).toEqual(swapped);
    expect(draw(moveTo(four, 'P', 5, 2))).toEqual(swapped);
    expect(draw(moveTo(four, 'S', 0, 0))).toEqual(swapped);
    expect(draw(moveTo(four, 'P', 0, 2))).toEqual(['RRRRRRQQQQQQ', 'RRRRRRQQQQQQ', 'PPPPPPSSSSSS', 'PPPPPPSSSSSS']);
    expect(draw(moveTo(board('AAABBBCCCDDD', 'EEEFFFGGGHHH'), 'A', 3, 1))).toEqual(['FFFBBBCCCDDD', 'EEEAAAGGGHHH']);
  });

  it('changes places with a block that fills the same room', () => {
    expect(draw(moveTo(board('PPPPPPQQQQQQ', 'PPPPPPQQQQQQ', 'RRRRRRAAABBB', 'RRRRRRUUUUUU'), 'P', 6, 2))).toEqual(['AAABBBQQQQQQ', 'UUUUUUQQQQQQ', 'RRRRRRPPPPPP', 'RRRRRRPPPPPP']);
  });

  it('keeps the order of a column when it passes others', () => {
    const column = board('AAAAAABBBBBB', 'CCCCCCDDDDDD', 'EEEEEEFFFFFF');
    expect(draw(moveTo(column, 'A', 0, 2))).toEqual(['CCCCCCBBBBBB', 'EEEEEEDDDDDD', 'AAAAAAFFFFFF']);
    expect(draw(moveTo(column, 'E', 0, 0))).toEqual(['EEEEEEBBBBBB', 'AAAAAADDDDDD', 'CCCCCCFFFFFF']);
  });

  it('lets a wide widget pass the ones below it only when it is past their middle', () => {
    const wide = board('WWWWWWWWWWWW', 'PPPPPPQQQQQQ', 'PPPPPPQQQQQQ');
    expect(moveTo(wide, 'W', 0, 1)).toBe(wide);
    expect(draw(moveTo(wide, 'W', 0, 2))).toEqual(['PPPPPPQQQQQQ', 'PPPPPPQQQQQQ', 'WWWWWWWWWWWW']);
    expect(draw(moveTo(wide, 'P', 0, 0))).toEqual(['PPPPPP......', 'PPPPPP......', 'WWWWWWWWWWWW', '......QQQQQQ', '......QQQQQQ']);
  });

  it('changes places across a wide widget instead of leaving a hole', () => {
    expect(draw(moveTo(board('AAAAAABBBBBB', 'WWWWWWWWWWWW', 'CCCCCCDDDDDD'), 'A', 0, 2))).toEqual(['CCCCCCBBBBBB', 'WWWWWWWWWWWW', 'AAAAAADDDDDD']);
  });

  it('makes room between two rows', () => {
    expect(draw(moveTo(board('AAABBBCCCDDD', 'PPPPPPQQQQQQ', 'EEE.........'), 'E', 4, 1))).toEqual(['AAABBBCCCDDD', '....EEE.....', 'PPPPPPQQQQQQ']);
  });

  it('answers only from where it started: every cell twice gives the same, and going back restores the board', () => {
    const boards = [row, board('PPPPPPAAABBB', 'PPPPPPUUUUUU', 'WWWWWWWWWWWW', 'CCCC....DDDD', 'CCCC....DDDD', 'CCCC........'), arrange(tiles(['a', 4, 1], ['b', 8, 3], ['c', 3, 2], ['d', 5, 1], ['e', 12, 1], ['f', 2, 2], ['g', 6, 4]))].map((list) => settle(list));
    for (const list of boards) {
      for (const tile of list) {
        for (let y = 0; y <= rowsOf(list) + 1; y += 1) {
          for (let x = -1; x <= GRID_COLUMNS; x += 1) {
            const next = moveTo(list, tile.id, x, y);
            expect(draw(next)).toEqual(draw(moveTo(list, tile.id, x, y)));
            expect(next.map((item) => item.id).sort()).toEqual(list.map((item) => item.id).sort());
            expect(draw(settle(next))).toEqual(draw(next));
            for (const item of next) expect(item).toMatchObject({ w: list.find((other) => other.id === item.id)!.w, h: list.find((other) => other.id === item.id)!.h });
          }
        }
        expect(moveTo(list, tile.id, tile.col, tile.row)).toBe(list);
      }
    }
    expect(moveTo(row, 'nobody', 3, 3)).toBe(row);
  });

  it('reads the column a hand means: near an edge the edge, else the nearest column', () => {
    expect(columnNear(row, 'P', 0.7)).toBe(0);
    expect(columnNear(row, 'P', 5.4)).toBe(6);
    expect(columnNear(row, 'P', 1.4)).toBe(1);
    expect(columnNear(row, 'P', 40)).toBe(6);
    expect(columnNear(row, 'A', -3)).toBe(0);
  });
});

describe('resizing a widget', () => {
  it('uses the room at its right, then pushes the next row down', () => {
    expect(draw(resizeTo(board('AAABBB......', 'PPPPPPPPPPPP'), 'A', 6, 1))).toEqual(['AAAAAABBB...', 'PPPPPPPPPPPP']);
    expect(draw(resizeTo(board('AAABBBCCCDDD', 'PPPPPPPPPPPP'), 'A', 6, 1))).toEqual(['AAAAAACCCDDD', '...BBB......', 'PPPPPPPPPPPP']);
    expect(draw(resizeTo(board('PPPPPPQQQQQQ', 'RRRRRRSSSSSS'), 'P', 6, 2))).toEqual(['PPPPPPQQQQQQ', 'PPPPPPSSSSSS', 'RRRRRR......']);
  });

  it('gives room back when it shrinks and keeps to the limits', () => {
    expect(draw(resizeTo(board('PPPPPPQQQQQQ', 'PPPPPPQQQQQQ', 'RRRRRRSSSSSS'), 'P', 4, 1))).toEqual(['PPPP..QQQQQQ', 'RRRRRRQQQQQQ', '......SSSSSS']);
    expect(resizeTo(board('AAAA........'), 'A', 0, 0)[0]).toMatchObject({ col: 0, w: 2, h: 1 });
    expect(resizeTo(board('AAAA........'), 'A', 40, 40)[0]).toMatchObject({ col: 0, w: 12, h: 8 });
    const same = board('AAAA........');
    expect(resizeTo(same, 'A', 4.3, 1.2)).toBe(same);
  });

  it('moves a widget left when its new width does not fit where it stands', () => {
    expect(draw(resizeTo(board('PPPPPPQQQQQQ'), 'Q', 12, 1))).toEqual(['QQQQQQQQQQQQ', 'PPPPPP......']);
  });
});

describe('moving without a pointer', () => {
  it('goes one step in a direction, past a neighbour when there is one', () => {
    const list = board('AAABBB......', 'PPPPPPPPPPPP');
    expect(draw(moveStep(list, 'A', 'right'))[0]).toBe('BBBAAA......');
    expect(draw(moveStep(list, 'B', 'right'))[0]).toBe('AAA.BBB.....');
    expect(moveStep(list, 'A', 'left')).toBe(list);
    expect(draw(moveStep(list, 'P', 'up'))).toEqual(['PPPPPPPPPPPP', 'AAABBB......']);
    expect(draw(moveStep(list, 'A', 'down'))).toEqual(['...BBB......', 'PPPPPPPPPPPP', 'AAA.........']);
  });

  it('goes earlier or later in the order of a phone', () => {
    const order = (list: readonly Placed[]) => list.map((tile) => tile.id).join('');
    const list = board('AAABBBCCCDDD', 'PPPPPPQQQQQQ');
    expect(order(moveInOrder(list, 'A', 1))).toBe('BACDPQ');
    expect(order(moveInOrder(list, 'B', -1))).toBe('BACDPQ');
    expect(order(moveInOrder(list, 'Q', -1))).toBe('ABCDQP');
    expect(moveInOrder(list, 'A', -1)).toBe(list);
    let walked = list;
    for (let step = 0; step < 12; step += 1) walked = moveInOrder(walked, 'A', 1);
    expect(walked[walked.length - 1].id).toBe('A');
    for (let step = 0; step < 12; step += 1) walked = moveInOrder(walked, 'A', -1);
    expect(walked[0].id).toBe('A');
  });
});
