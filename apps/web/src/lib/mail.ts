import { api } from './api';

export interface Account { id: string; name: string; email: string; avatar: string | null }
export type Folder = 'scheduled' | 'sent';
export type Status = 'scheduled' | 'sending' | 'sent' | 'failed' | 'uncertain';
export const labels: Record<Status, string> = {
  scheduled: 'Scheduled', sending: 'Sending', sent: 'Sent', failed: 'Failed', uncertain: 'Needs review',
};
export interface Message {
  id: string;
  sender: string;
  recipient: string;
  subject: string;
  scheduledAt: string;
  finishedAt: string | null;
  status: Status;
  starred: boolean;
  previewUrl: string | null;
  detail: string | null;
}
export interface Row extends Message { snippet: string; attachmentCount: number }
export interface Attachment { name: string; mime: string; data: string }
export interface FullMessage extends Message { body: string; html: string | null; attachments: Attachment[] }
export interface MailPage { items: Row[]; counts: Record<Folder, number>; nextOffset: number | null }
export interface Mailboxes { senders: { email: string; label: string }[]; minDelayMs: number; hourlyLimit: number }

export function formatTime(value: string, full = false) {
  const date = new Date(value);
  const today = new Date().toDateString() === date.toDateString();
  const day = today && !full ? 'Today' : date.toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: full || date.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
  });
  return day + ', ' + date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

export function setStar(message: Message) {
  return api<{ starred: boolean }>('/mail/emails/' + message.id + '/star', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ starred: !message.starred }),
  });
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}
