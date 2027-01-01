import { PRODUCED_FILES_MAX, PRODUCED_MAX } from '../files/produced';

const DOCUMENT = /\.?(?:pdf|docx?|xlsx?|pptx?)\b|\b(?:word|excel|powerpoint|spreadsheet|workbook|slides?|slide ?deck|presentation|sunum\w*|slayt\w*|tablo dosyas\w*|belge\w*|doküman\w*|dokuman\w*|document)\b/iu;

/** Whether a conversation has asked for an office document, so that Claude's own instructions for them are worth loading. */
export function wantsDocument(texts: readonly string[]): boolean {
  return texts.some((text) => DOCUMENT.test(text));
}

export const SANDBOX_INSTRUCTION = `You also have code_execution: a sandbox at Anthropic with Python (pandas, matplotlib, openpyxl, python-docx, python-pptx, pypdf, reportlab, Pillow) and command-line tools. It has no internet access and no connection to this project: it cannot reach wizmoni, its data or its servers, so carry over only the values you have already read. Files the person attached to this message are also in its input directory.
Use it for calculations over many values, to run code the person asks you to run, to read or change an attached file, and for files create_file cannot make: a chart with its own look, a workbook with charts or conditional formats, a filled PDF form, a merged PDF, an edited picture, an animation, a ZIP. For a plain document, slides, a table or a drawing prefer create_file; it is quicker and the person can download the result in other formats too.
To hand over a file, copy it to the top level of "$OUTPUT_DIR" and list that directory in the same command, for example: python make.py && cp report.pdf "$OUTPUT_DIR/" && ls "$OUTPUT_DIR". Copy only finished files with clear names, at most ${PRODUCED_FILES_MAX} per answer and ${Math.floor(PRODUCED_MAX / 1_000_000)} MB each. wizmoni shows them as cards under your answer, so name them without a link or a path. Look at a picture or a page before you hand it over, and never put a secret into a file.`;
