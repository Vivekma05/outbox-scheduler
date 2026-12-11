import { z } from 'zod';
import { cleanHtml, files } from './content.js';

export const scheduleInput = z.object({
  sender: z.email().transform(s => s.toLowerCase()),
  recipients: z.array(z.string().trim().pipe(z.email()).transform(s => s.toLowerCase()))
    .min(1).max(5000).transform(values => [...new Set(values)]),
  subject: z.string().trim().min(1).max(300).regex(/^[^\r\n\x00]+$/),
  body: z.string().trim().min(1).max(100_000).refine(s => !s.includes('\0')),
  html: z.string().max(300_000).refine(s => !s.includes('\0')).transform(cleanHtml).optional(),
  attachments: files.optional(),
  startAt: z.iso.datetime({ offset: true }).transform(s => new Date(s).toISOString()),
  delayMs: z.number().int().min(0).max(86_400_000),
  hourlyLimit: z.number().int().min(1).max(100_000),
}).strict();
export type Schedule = z.output<typeof scheduleInput>;
