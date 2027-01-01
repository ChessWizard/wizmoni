import type { EngineFile } from '@/core/files/claude';
import { svgOf } from '@/core/files/claude';
import type { LookPlan } from '@/core/sdk/design';
import { ATTACHED } from '@/core/sdk/design';
import type { WidgetPart } from '@/core/sdk/manifest';
import { audit } from '@/services/audit/log';
import { PictureRefused, savePicture } from '@/services/pictures/store';

type Source = Pick<EngineFile, 'name' | 'kind' | 'mediaType' | 'data' | 'text'>;

export const canBePicture = (file: Pick<Source, 'kind' | 'mediaType'>): boolean => file.kind === 'image' || file.mediaType === 'image/svg+xml';

const bytesOf = (file: Source): Buffer => (file.text === null ? Buffer.from(file.data, 'base64') : Buffer.from(file.text, 'utf8'));

function drawnBy(value: string, option: string): { name: string; data: Buffer } | null {
  const drawing = svgOf(value);
  return drawing ? { name: `${option}.svg`, data: Buffer.from(drawing, 'utf8') } : null;
}

export async function keepPlanPictures(part: WidgetPart, set: LookPlan['set'], attached: readonly Source[], userId: string): Promise<LookPlan['set']> {
  const names = new Set(part.options.filter((option) => option.kind === 'picture').map((option) => option.name));
  return Promise.all(
    set.map(async (row) => {
      if (!names.has(row.name)) return row;
      const value = row.value.trim();
      const file = value.startsWith(ATTACHED) ? attached[Number(value.slice(ATTACHED.length)) - 1] : undefined;
      const found = file ? { name: file.name, data: bytesOf(file) } : drawnBy(value, row.name);
      if (!found) return row;
      try {
        const picture = await savePicture({ ...found, userId });
        await audit('pictures.added', { name: picture.name, type: picture.mediaType, by: 'claude' }, { userId });
        return { ...row, value: picture.ref };
      } catch (error) {
        if (error instanceof PictureRefused) return row;
        throw error;
      }
    }),
  );
}
