import sanitizeHtml from 'sanitize-html';
import { z } from 'zod';

export function cleanHtml(html: string) {
  return sanitizeHtml(html, {
    allowedTags: ['p','br','strong','em','u','s','mark','blockquote','ul','ol','li','h1','h2','h3','a','code','pre','hr'],
    allowedAttributes: { a: ['href','rel','target'], p: ['style'], h1: ['style'], h2: ['style'], h3: ['style'] },
    allowedStyles: { '*': { 'text-align': [/^(left|center|right|justify)$/] } },
    allowedSchemes: ['https', 'http', 'mailto'],
    allowProtocolRelative: false,
    transformTags: {
      a: sanitizeHtml.simpleTransform('a', { target: '_blank', rel: 'noopener noreferrer' }),
    },
  });
}

const signatures = {
  'image/png': '89504e470d0a1a0a',
  'image/jpeg': 'ffd8ff',
  'application/pdf': '255044462d',
};
export const files = z.array(z.object({
  name: z.string().trim().min(1).max(180).regex(/^[^\\/\x00-\x1f]+$/),
  mime: z.enum(['image/png', 'image/jpeg', 'application/pdf']),
  data: z.base64().min(4).max(4 * 1024 * 1024),
}).refine(file => Buffer.from(file.data.slice(0,16), 'base64').toString('hex').startsWith(signatures[file.mime])))
  .max(5).refine(items => items.reduce((n, f) => n + Buffer.byteLength(f.data, 'base64'), 0) <= 3 * 1024 * 1024);
export type Attachment = z.infer<typeof files>[number];
