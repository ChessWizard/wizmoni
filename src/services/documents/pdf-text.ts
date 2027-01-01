export const REGULAR = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, 0,
  556, 0, 222, 556, 333, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0, 0, 222, 222, 333, 333, 350, 556, 1000, 333, 1000, 500, 333, 944, 0, 500, 667, 278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333,
  400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611, 667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 778, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 278, 667, 611,
  556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278, 556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 278, 500, 500,
];

export const BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584, 0,
  556, 0, 278, 556, 500, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0, 0, 278, 278, 500, 500, 350, 556, 1000, 333, 1000, 556, 333, 944, 0, 500, 667, 278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333,
  400, 584, 333, 333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611, 722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 778, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 278, 667, 611,
  556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278, 611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 278, 556, 556,
];

const SPECIAL: Record<string, number> = {
  '€': 128,
  '‚': 130,
  ƒ: 131,
  '„': 132,
  '…': 133,
  '†': 134,
  '‡': 135,
  ˆ: 136,
  '‰': 137,
  Š: 138,
  '‹': 139,
  Œ: 140,
  Ž: 142,
  '‘': 145,
  '’': 146,
  '“': 147,
  '”': 148,
  '•': 149,
  '–': 150,
  '—': 151,
  '˜': 152,
  '™': 153,
  š: 154,
  '›': 155,
  œ: 156,
  ž: 158,
  Ÿ: 159,
  Ğ: 208,
  İ: 221,
  Ş: 222,
  ğ: 240,
  ı: 253,
  ş: 254,
};
const TAKEN = new Set([208, 221, 222, 240, 253, 254]);
const FALLBACK: Record<string, string> = { Ð: 'D', Ý: 'Y', Þ: 'Th', ð: 'd', ý: 'y', þ: 'th', '−': '-', '‐': '-', '‑': '-', '→': '->', '←': '<-', '≥': '>=', '≤': '<=', '≈': '~', '✓': 'v', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ' };
export const ELLIPSIS = String.fromCharCode(133);

function encodeChar(char: string): string {
  const special = SPECIAL[char];
  if (special !== undefined) return String.fromCharCode(special);
  const code = char.codePointAt(0) ?? 63;
  if (code >= 32 && code <= 126) return char;
  if (code >= 161 && code <= 255 && !TAKEN.has(code)) return char;
  const fallback = FALLBACK[char];
  if (fallback !== undefined) return fallback;
  if (code < 32 || (code >= 127 && code < 160)) return code === 9 || code === 10 || code === 13 ? ' ' : '';
  const base = char.normalize('NFKD').replace(/[̀-ͯ]/g, '');
  if (base !== char) return [...base].map(encodeChar).join('');
  if (/\p{Extended_Pictographic}|\p{M}|[​-‏⁠︀-️]/u.test(char)) return '';
  return '?';
}

export function pdfText(text: string): string {
  let out = '';
  for (const char of text.normalize('NFC')) out += encodeChar(char);
  return out;
}

const SYMBOL: Record<string, readonly [number, number]> = {
  α: [97, 631], β: [98, 549], γ: [103, 411], δ: [100, 494], ε: [101, 439], ζ: [122, 494], η: [104, 603], θ: [113, 521], ι: [105, 329], κ: [107, 549],
  λ: [108, 549], μ: [109, 576], ν: [110, 521], ξ: [120, 493], ο: [111, 549], π: [112, 549], ρ: [114, 549], σ: [115, 603], ς: [86, 439], τ: [116, 439],
  υ: [117, 576], φ: [102, 521], χ: [99, 549], ψ: [121, 686], ω: [119, 686], Α: [65, 722], Β: [66, 667], Γ: [71, 603], Δ: [68, 612], Ε: [69, 611],
  Ζ: [90, 611], Η: [72, 722], Θ: [81, 741], Ι: [73, 333], Κ: [75, 722], Λ: [76, 686], Μ: [77, 889], Ν: [78, 722], Ξ: [88, 645], Ο: [79, 722],
  Π: [80, 768], Ρ: [82, 556], Σ: [83, 592], Τ: [84, 611], Υ: [85, 690], Φ: [70, 763], Χ: [67, 722], Ψ: [89, 795], Ω: [87, 768], '≤': [163, 549],
  '≥': [179, 549], '∞': [165, 713], '≠': [185, 549], '≡': [186, 549], '≈': [187, 549], '↔': [171, 1042], '←': [172, 987], '↑': [173, 603], '→': [174, 987], '↓': [175, 603],
  '⇔': [219, 1042], '⇐': [220, 987], '⇑': [221, 603], '⇒': [222, 987], '⇓': [223, 603], '∑': [229, 713], '∏': [213, 823], '√': [214, 549], '∫': [242, 274], '∂': [182, 494],
  '∈': [206, 713], '∉': [207, 713], '∪': [200, 768], '∩': [199, 768], '∅': [198, 823], '⊃': [201, 713], '⊇': [202, 713], '⊄': [203, 713], '⊂': [204, 713], '⊆': [205, 713],
  '∀': [34, 713], '∃': [36, 549], '∧': [217, 603], '∨': [218, 603], '∇': [209, 713], '∠': [208, 768], '∝': [181, 713], '⊥': [94, 658], '∴': [92, 863], '−': [45, 549],
  '⋅': [215, 250], '′': [162, 247], '″': [178, 411], '♣': [167, 753], '♦': [168, 753], '♥': [169, 753], '♠': [170, 753], '⊕': [197, 768], '⊗': [196, 768],
};

const DINGBAT: Record<string, readonly [number, number]> = {
  '✓': [51, 755], '✔': [52, 846], '✕': [53, 762], '✖': [54, 761], '✗': [55, 571], '✘': [56, 677], '★': [72, 816], '●': [108, 791],
  '■': [110, 761], '▲': [115, 892], '▼': [116, 892], '◆': [117, 788], '❖': [118, 784], '➔': [212, 894], '➜': [220, 927], '☎': [37, 719],
  '✉': [41, 690], '✏': [47, 933], '❍': [109, 873], '✚': [58, 760], '❏': [111, 762], '➤': [228, 917], '✱': [81, 744], '❤': [164, 910],
};

const ALIAS: Record<string, string> = {
  '✅': '✔', '☑': '✔', '❌': '✘', '❎': '✘', '☐': '❏', '□': '❏', '▪': '■', '◼': '■', '⬛': '■', '▶': '➤', '►': '➤', '▸': '➤',
  '○': '❍', '◦': '❍', '⬤': '●', '🔴': '●', '🟢': '●', '🟡': '●', '🟠': '●', '🔵': '●', '⭐': '★', '➡': '→', '⬅': '←', '⬆': '↑',
  '⬇': '↓', '⟶': '→', '⟵': '←', '⟹': '⇒', '➝': '→', '➞': '→',
};

const ARMS: readonly (readonly [string, string])[] = [
  ['lr', '─━═╌╍┄┅┈┉╴╶╸╺'],
  ['ud', '│┃║╎╏┆┇┊┋╵╷╹╻'],
  ['rd', '┌┍┎┏╒╓╔╭'],
  ['ld', '┐┑┒┓╕╖╗╮'],
  ['ru', '└┕┖┗╘╙╚╰'],
  ['lu', '┘┙┚┛╛╜╝╯'],
  ['udr', '├┝┞┟┠┡┢┣╞╟╠'],
  ['udl', '┤┥┦┧┨┩┪┫╡╢╣'],
  ['lrd', '┬┭┮┯┰┱┲┳╤╥╦'],
  ['lru', '┴┵┶┷┸┹┺┻╧╨╩'],
  ['lrud', '┼┽┾┿╀╁╂╃╄╅╆╇╈╉╊╋╪╫╬'],
];

export const BOX_ARMS: Record<string, string> = Object.fromEntries(ARMS.flatMap(([arms, chars]) => [...chars].map((char) => [char, arms])));

export const BOX_FILL: Record<string, readonly [number, number, number, number, number]> = {
  '█': [0, 0, 1, 1, 1], '▓': [0, 0, 1, 1, 0.7], '▒': [0, 0, 1, 1, 0.45], '░': [0, 0, 1, 1, 0.2], '▀': [0, 0, 1, 0.5, 1],
  '▄': [0, 0.5, 1, 0.5, 1], '▌': [0, 0, 0.5, 1, 1], '▐': [0.5, 0, 0.5, 1, 1], '▉': [0, 0, 0.875, 1, 1], '▊': [0, 0, 0.75, 1, 1],
  '▋': [0, 0, 0.625, 1, 1], '▍': [0, 0, 0.375, 1, 1], '▎': [0, 0, 0.25, 1, 1], '▏': [0, 0, 0.125, 1, 1], '▁': [0, 0.875, 1, 0.125, 1],
  '▂': [0, 0.75, 1, 0.25, 1], '▃': [0, 0.625, 1, 0.375, 1], '▅': [0, 0.375, 1, 0.625, 1], '▆': [0, 0.25, 1, 0.75, 1], '▇': [0, 0.125, 1, 0.875, 1],
};

export type Face = 'regular' | 'bold' | 'italic' | 'boldItalic' | 'mono' | 'monoBold';
export type PdfFont = 'F1' | 'F2' | 'F3' | 'F4' | 'F5' | 'F6' | 'F7' | 'F8' | 'BX';

export interface PdfRun {
  font: PdfFont;
  codes: string;
  width: number;
}

const FACE_FONT: Record<Face, PdfFont> = { regular: 'F1', bold: 'F2', italic: 'F3', boldItalic: 'F4', mono: 'F5', monoBold: 'F6' };
const MONO_WIDTH = 600;

function codesWidth(codes: string, face: Face): number {
  if (face === 'mono' || face === 'monoBold') return codes.length * MONO_WIDTH;
  const table = face === 'bold' || face === 'boldItalic' ? BOLD : REGULAR;
  let total = 0;
  for (let index = 0; index < codes.length; index += 1) total += table[codes.charCodeAt(index) - 32] || 556;
  return total;
}

/** The text as runs of the eight standard PDF fonts, with letters and signs the text fonts lack taken from Symbol and ZapfDingbats and box drawing left to the canvas. */
export function pdfRuns(text: string, face: Face): PdfRun[] {
  const runs: PdfRun[] = [];
  const push = (font: PdfFont, codes: string, width: number) => {
    const last = runs[runs.length - 1];
    if (last?.font === font) {
      last.codes += codes;
      last.width += width;
    } else runs.push({ font, codes, width });
  };
  for (const char of text.normalize('NFC')) {
    if (BOX_ARMS[char] || BOX_FILL[char]) {
      push('BX', char, MONO_WIDTH);
      continue;
    }
    const wanted = ALIAS[char] ?? char;
    const base = SPECIAL[wanted] === undefined && wanted > '\u017f' ? wanted.normalize('NFD').replace(/\p{M}/gu, '') || wanted : wanted;
    const symbol = SYMBOL[base];
    const dingbat = symbol ? undefined : DINGBAT[base];
    if (symbol) push('F7', String.fromCharCode(symbol[0]), symbol[1]);
    else if (dingbat) push('F8', String.fromCharCode(dingbat[0]), dingbat[1]);
    else {
      const codes = encodeChar(char);
      if (codes) push(FACE_FONT[face], codes, codesWidth(codes, face));
    }
  }
  return runs;
}

export const runsWidth = (runs: readonly PdfRun[], size: number): number => (runs.reduce((sum, run) => sum + run.width, 0) * size) / 1000;

export const textSize = (text: string, face: Face, size: number): number => runsWidth(pdfRuns(text, face), size);

/** How many letters of a text the PDF fonts cannot draw: scripts other than Latin and Greek. */
export function lettersLost(text: string): number {
  let lost = 0;
  for (const char of text) {
    if (char <= '\u024f' || !/\p{L}/u.test(char)) continue;
    const base = char.normalize('NFD').replace(/\p{M}/gu, '');
    if (!SYMBOL[base] && !SYMBOL[char] && encodeChar(char).includes('?')) lost += 1;
  }
  return lost;
}
