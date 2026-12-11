import type { EnvBindings } from '@/app/config';

export const emailAddress = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
export type MailSessionUser = { id?: string | number; provider?: string; email?: string };

export function getMailboxOwner(env: EnvBindings, { provider, id, email }: MailSessionUser) {
    if (!provider || typeof id !== 'string' && typeof id !== 'number' || id === '') return null;
    const memberIds = (env.MAIL_SHARED_GITHUB_IDS ?? '').split(',').map(value => value.trim());
    const allowedEmails = (env.OAUTH_ALLOWED_USERS ?? '').split(',').map(value => value.trim().toLowerCase());
    const canShare = provider === 'github' && memberIds.length === 2 && memberIds[0] !== memberIds[1]
        && memberIds.every(value => /^[1-9]\d*$/.test(value)) && memberIds.includes(String(id))
        && typeof email === 'string' && emailAddress.test(email) && allowedEmails.includes(email.toLowerCase());
    return JSON.stringify([provider, canShare ? memberIds[0] : String(id)]);
}
