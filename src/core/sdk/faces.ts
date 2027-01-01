import type { HeadlessPart, SdkFace } from './manifest';
import type { OwnDesign } from './setup';

const WORDS = /^const words = \{[\s\S]*?^\};$/m;
const PLAIN = /^[A-Za-z_$][\w$]*$/;

const quoted = (text: string): string => `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;

/** A finished design with its words in another language. Code that no longer has its list of words stays as it is. */
export function inLanguage(part: HeadlessPart, face: Pick<SdkFace, 'words'>, code: string, language: string): string {
  const texts = part.languages.find((item) => item.code === language)?.texts;
  if (!texts) return code;
  const rows = face.words.filter((name) => texts[name] !== undefined).map((name) => `  ${PLAIN.test(name) ? name : quoted(name)}: ${quoted(texts[name])},`);
  return rows.length ? code.replace(WORDS, () => `const words = {\n${rows.join('\n')}\n};`) : code;
}

export interface ShownDesign {
  face: SdkFace;
  language: string;
  /** Plain JavaScript, the form that runs everywhere and that is edited here. */
  code: string;
  css: string;
  /** The same as a React component; null once the code was changed. */
  react: string | null;
  isChanged: boolean;
}

/** The design as it runs now: the finished one, with what was changed about it. */
export function shownDesign(part: HeadlessPart, design: OwnDesign | null, usual: string): ShownDesign {
  const face = part.faces.find((item) => item.id === design?.face) ?? part.faces[0];
  const language = design?.language ?? usual;
  const { files } = face;
  return {
    face,
    language,
    code: design?.code ?? inLanguage(part, face, files.code, language),
    css: design?.css ?? files.css,
    react: (design?.code ?? null) === null ? inLanguage(part, face, files.react, language) : null,
    isChanged: (design?.code ?? null) !== null || (design?.css ?? null) !== null,
  };
}
