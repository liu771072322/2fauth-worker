import { ImapFlow } from 'imapflow';
import PostalMime from 'postal-mime';
import { convert } from 'html-to-text';
import type { MailMessage } from './mailCode';

export const imapHosts = { qq: 'imap.qq.com', '163': 'imap.163.com' } as const;
type ImapProvider = keyof typeof imapHosts;

const MAX_MESSAGE_BYTES = 1024 * 1024;

export async function useImapInbox<T>(
    provider: ImapProvider,
    address: string,
    password: string,
    signal: AbortSignal,
    action: (readNewMail: (receivedAfter: number, signal: AbortSignal) => Promise<MailMessage[]>) => Promise<T>,
): Promise<T> {
    signal.throwIfAborted();
    const client = new ImapFlow({
        host: imapHosts[provider],
        port: 993,
        secure: true,
        auth: { user: address, pass: password },
        logger: false,
        disableAutoIdle: true,
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 15_000,
    });
    client.on('error', () => { client.close(); });
    const close = () => client.close();
    signal.addEventListener('abort', close, { once: true });

    try {
        await client.connect();
        await client.mailboxOpen('INBOX', { readOnly: true });
        return await action(async (receivedAfter, querySignal) => {
            querySignal.throwIfAborted();
            querySignal.addEventListener('abort', close, { once: true });
            try {
                // IMAP SINCE is a calendar-day search. INTERNALDATE supplies the exact receive time.
                const dayBefore = new Date(receivedAfter - 24 * 60 * 60 * 1000);
                const ids = await client.search({ since: dayBefore }, { uid: true });
                if (!ids || !ids.length) return [];
                const messages: MailMessage[] = [];
                const matchingUids: number[] = [];
                for await (const item of client.fetch(ids, { internalDate: true, size: true }, { uid: true })) {
                    if (item.internalDate && new Date(item.internalDate).getTime() > receivedAfter
                        && item.size && item.size <= MAX_MESSAGE_BYTES) {
                        matchingUids.push(item.uid);
                    }
                }
                if (!matchingUids.length) return [];
                for await (const item of client.fetch(matchingUids, { internalDate: true, source: true }, { uid: true })) {
                    if (!item.source || !item.internalDate) continue;
                    const mail = await PostalMime.parse(item.source);
                    messages.push({
                        receivedAt: new Date(item.internalDate).getTime(),
                        subject: mail.subject || '',
                        senderAddress: mail.from?.address || '',
                        bodyText: mail.text || convert(mail.html || '', {
                            selectors: [{ selector: 'a', options: { ignoreHref: true } }],
                        }),
                    });
                }
                return messages;
            } catch (error) {
                querySignal.throwIfAborted();
                throw error;
            } finally {
                querySignal.removeEventListener('abort', close);
            }
        });
    } finally {
        signal.removeEventListener('abort', close);
        client.close();
    }
}
