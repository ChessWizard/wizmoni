import type { ChartSpec } from '@/core/charts/spec';
import type { Diagram } from '@/core/diagrams/mermaid';
import { documentName } from '@/core/files/exports';
import { csvOf } from '@/core/format/csv';
import { NUMBER_LOCALE } from '@/shared/i18n/config';
import type { Translator } from '@/shared/i18n/translate';
import type { DownloadChoice } from '@/shared/ui/download-menu';
import { downloadBlob, downloadText } from './download';

const SVG = 'image/svg+xml;charset=utf-8';
const CSV = 'text/csv;charset=utf-8';

/** A drawing as a picture and as an SVG; it is drawn only when someone asks for it. */
export function drawingFiles(name: string, svg: () => string | Promise<string>, t: Translator): DownloadChoice[] {
  return [
    {
      key: 'png',
      label: t('files.format.png'),
      get: async () => {
        const { svgPng } = await import('./picture');
        downloadBlob(documentName(name, 'png'), await svgPng(await svg()));
      },
    },
    { key: 'svg', label: t('files.format.svg'), get: async () => downloadText(documentName(name, 'svg'), await svg(), SVG) },
  ];
}

export function tableFile(name: string, rows: () => readonly (readonly string[])[], t: Translator): DownloadChoice {
  return { key: 'csv', label: t('files.format.csv'), get: () => downloadText(documentName(name, 'csv'), csvOf(rows()), CSV) };
}

export function chartFiles(name: string, spec: ChartSpec, rows: readonly (readonly string[])[], t: Translator): DownloadChoice[] {
  const svg = async () => {
    const [{ chartDrawing }, { drawingSvg }] = await Promise.all([import('@/core/drawing/chart'), import('@/core/drawing/shapes')]);
    return drawingSvg(chartDrawing(spec, { locale: NUMBER_LOCALE[t.locale], rest: t('rich.rest') }));
  };
  return [...drawingFiles(name, svg, t), tableFile(name, () => rows, t)];
}

export function diagramFiles(name: string, diagram: Diagram, t: Translator): DownloadChoice[] {
  return drawingFiles(
    name,
    async () => {
      const [{ diagramDrawing }, { drawingSvg }] = await Promise.all([import('@/core/drawing/diagram'), import('@/core/drawing/shapes')]);
      return drawingSvg(diagramDrawing(diagram, { locale: NUMBER_LOCALE[t.locale], rest: t('rich.rest'), otherwise: t('rich.otherwise') }));
    },
    t,
  );
}
