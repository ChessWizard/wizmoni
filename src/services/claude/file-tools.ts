import { z } from 'zod';
import { MADE_RULES, OUTPUT_FILES_MAX } from '@/core/files/claude';
import type { FileView } from '@/core/files/model';
import type { FilePlace } from '@/core/files/places';
import { saveWritten } from '@/services/files/store';
import type { Locale } from '@/shared/i18n/config';
import type { ChatTools } from './engines';

const inputSchema = z.object({ name: z.string().trim().min(1).max(200), content: z.string().min(1) });

export function fileTools(input: { projectId: string | null; userId: string; place?: FilePlace; locale?: Locale; onFile: (file: FileView) => void }): ChatTools {
  let count = 0;
  return {
    definitions: [
      {
        name: 'create_file',
        description: `Hand over a finished file to the person: a report as .md, .pdf or .docx, slides as .pptx, a workbook as .xlsx or a table as .csv, a drawing as .svg or .png, a static HTML page, a script, a query or a configuration file. wizmoni shows it as a card with a preview and a download. Send the whole content in one call, and call it once per file. Use it when the person asks for a file or when the result is a document of its own; do not repeat the content in the answer.\n${MADE_RULES}`,
        eager_input_streaming: true,
        input_schema: {
          type: 'object' as const,
          properties: {
            name: { type: 'string', description: 'File name with an extension, such as capacity-plan.pdf, topology.svg or endpoints.xlsx.' },
            content: { type: 'string', description: 'The complete text of the file; for .pdf, .docx, .pptx, .xlsx and .png the Markdown, CSV or SVG it is made from.' },
          },
          required: ['name', 'content'],
        },
      },
    ],
    status: (_name, value) => `file.create:${inputSchema.safeParse(value).data?.name ?? ''}`,
    run: async (_name, value) => {
      const parsed = inputSchema.safeParse(value);
      if (!parsed.success) return { content: 'create_file needs a name with an extension and the content of the file.', isError: true };
      if (count >= OUTPUT_FILES_MAX) return { content: `At most ${OUTPUT_FILES_MAX} files per answer.`, isError: true };
      const saved = await saveWritten({ projectId: input.projectId, ownerId: input.userId, place: input.place ?? 'chat', file: parsed.data, ...(input.locale ? { locale: input.locale } : {}) });
      if ('error' in saved) return { content: saved.error, isError: true };
      count += 1;
      input.onFile(saved.file);
      return { content: `${saved.file.name} is shown to the person as a card under your answer.`, file: saved.file };
    },
  };
}
