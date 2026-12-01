import { addressParser, decodeWords } from 'postal-mime';
import { Buffer } from 'node:buffer';

const hosts = { 'qq.com': 'imap.qq.com', '163.com': 'imap.163.com' };
const senders = ['noreply@openai.com', 'noreply@tm.openai.com', 'otp@tm1.openai.com'];
export const recentMailMs = 10 * 60 * 1000;

export function mailboxHost(address: string) {
    const domain = /^[a-z0-9_+.%'-]{1,64}@([a-z0-9.-]+)$/.exec(address)?.[1];
    return domain && Object.hasOwn(hosts, domain) ? hosts[domain as keyof typeof hosts] : undefined;
}

export type MailboxResult = {
    status: 'received' | 'empty' | 'auth_failed' | 'unavailable';
    receivedAt: number | null;
};

type MailSocket = {
    readable: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; releaseLock(): void } };
    writable: { getWriter(): { write(chunk: Uint8Array): Promise<void>; releaseLock(): void } };
    close: () => void | Promise<void>;
};

async function openSocket(host: string, nodeRuntime: boolean): Promise<MailSocket> {
    if (nodeRuntime) {
        const [{ connect }, { Duplex }] = await Promise.all([import('node:tls'), import('node:stream')]);
        const connection = connect({ host, port: 993, servername: host, minVersion: 'TLSv1.2' });
        const streams = Duplex.toWeb(connection);
        return { ...streams, close: () => { connection.destroy(); } };
    }
    // @ts-ignore Cloudflare Workers runtime module
    const { connect } = await import('cloudflare:sockets');
    const socket = connect({ hostname: host, port: 993 }, { secureTransport: 'on', allowHalfOpen: false });
    void socket.closed.catch(() => {});
    return socket;
}

function quote(value: string) {
    if (!/^[\x20-\x7e]+$/.test(value)) throw new Error('Invalid IMAP argument');
    return '"' + value.replace(/[\\"]/g, '\\$&') + '"';
}

function isLoginMail(rawHeaders: string, address: string) {
    const headers = rawHeaders.replace(/\r\n[ \t]+/g, ' ').split('\r\n');
    const fields = (name: string) => headers
        .filter(line => line.toLowerCase().startsWith(name + ':'))
        .map(line => line.slice(name.length + 1).trim());
    const from = fields('from');
    const to = fields('to');
    const subject = fields('subject');
    if (from.length !== 1 || to.length !== 1 || subject.length !== 1) return false;
    const [sender, ...otherSenders] = addressParser(from[0], { flatten: true });
    if (otherSenders.length || !senders.includes(sender?.address?.toLowerCase() || '')) return false;
    if (!addressParser(to[0], { flatten: true }).some(recipient => recipient.address?.toLowerCase() === address)) return false;

    const title = decodeWords(subject[0]);
    const explicitLogin = /(?:\b(?:log[ -]?in|sign[ -]?in)\b|登录|登入)/i.test(title);
    const shortChatGptTitle = /(?:\bChatGPT(?:\s+(?:verification|one[ -]time))?\s+(?:code|OTP)\b|ChatGPT\s*(?:验证码|驗證碼))/i.test(title)
        && sender.address?.toLowerCase() !== 'noreply@openai.com';
    return (explicitLogin || shortChatGptTitle)
        && /(?:\b(?:code|otp|verification)\b|验证码|驗證碼|验证|驗證|(?:登录|登入)\s*(?:代码|代碼))/i.test(title)
        && !/(?:reset|change|sign[ -]?up|注册|重置|修改)/i.test(title);
}

type ResponsePart = { line: string; literal: string | null };

async function checkInbox(socket: MailSocket, address: string, authorization: string, now: number): Promise<MailboxResult> {
    const reader = socket.readable.getReader();
    const writer = socket.writable.getWriter();
    let buffered = Buffer.alloc(0);
    let bytesRead = 0;
    let counter = 0;

    async function refill() {
        const { value, done } = await reader.read();
        if (done || !value) throw new Error('IMAP connection closed');
        bytesRead += value.byteLength;
        if (bytesRead > 512 * 1024) throw new Error('IMAP response too large');
        buffered = Buffer.concat([buffered, value]);
    }

    async function readLine() {
        let end = buffered.indexOf('\r\n');
        while (end < 0) {
            await refill();
            end = buffered.indexOf('\r\n');
        }
        const line = buffered.subarray(0, end).toString('utf8');
        buffered = buffered.subarray(end + 2);
        return line;
    }

    async function command(request: string) {
        const tag = `A${++counter}`;
        await writer.write(Buffer.from(`${tag} ${request}\r\n`));
        const parts: ResponsePart[] = [];
        while (true) {
            const line = await readLine();
            if (line.startsWith(tag + ' ')) {
                const status = line.split(' ')[1]?.toUpperCase();
                return { status, parts, line };
            }
            if (/^\* BYE\b/i.test(line) || line.startsWith('+')) throw new Error('IMAP connection ended');
            const size = /\{(\d+)\}$/.exec(line);
            if (!size) {
                parts.push({ line, literal: null });
                continue;
            }
            const length = Number(size[1]);
            if (length > 8192) throw new Error('IMAP literal too large');
            while (buffered.length < length) await refill();
            const literal = buffered.subarray(0, length).toString('utf8');
            buffered = buffered.subarray(length);
            const continuation = await readLine();
            parts.push({ line: line + ' ' + continuation, literal });
        }
    }

    try {
        if (!/^\* OK\b/i.test(await readLine())) throw new Error('IMAP greeting failed');
        const login = await command(`LOGIN ${quote(address)} ${quote(authorization)}`);
        if (login.status === 'NO') return { status: 'auth_failed', receivedAt: null };
        if (login.status !== 'OK') throw new Error('IMAP login failed');

        const capabilities = await command('CAPABILITY');
        if (capabilities.parts.some(({ line }) => /^\* CAPABILITY\s/i.test(line) && /\bID\b/i.test(line))) {
            await command('ID ("name" "2FAuth Worker")');
        }
        const inbox = await command('EXAMINE INBOX');
        if (inbox.status !== 'OK') {
            if (/unsafe login|authenticationfailed|authorizationfailed/i.test(inbox.line)) {
                return { status: 'auth_failed', receivedAt: null };
            }
            throw new Error('IMAP inbox unavailable');
        }

        const cutoff = now - recentMailMs;
        // SINCE uses the server's calendar date. Fetch INTERNALDATE to apply the actual time window.
        const [day, month, year] = new Date(cutoff - 86400000).toUTCString().slice(5).split(' ');
        const search = await command(`UID SEARCH SINCE ${day}-${month}-${year} OR FROM "${senders[0]}" OR FROM "${senders[1]}" FROM "${senders[2]}"`);
        const result = search.parts.find(({ line }) => /^\* SEARCH(?:\s|$)/i.test(line));
        if (search.status !== 'OK' || !result) throw new Error('IMAP search failed');
        const uids = result.line.slice(8).trim().split(/\s+/).filter(uid => /^[1-9]\d{0,9}$/.test(uid));
        if (!uids.length) return { status: 'empty', receivedAt: null };

        uids.sort((a, b) => Number(b) - Number(a));
        const fetched = await command(`UID FETCH ${uids.slice(0, 24).join(',')} (UID INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT)]<0.8192>)`);
        if (fetched.status !== 'OK') throw new Error('IMAP header fetch failed');
        let receivedAt: number | null = null;
        for (const { line, literal } of fetched.parts) {
            if (!literal || !/^\* \d+ FETCH\b/i.test(line) || !/BODY\[HEADER\.FIELDS \(FROM TO SUBJECT\)\]/i.test(line)) continue;
            // Ignore truncated header blocks.
            if (!literal.endsWith('\r\n\r\n') || !isLoginMail(literal, address)) continue;
            const date = /\bINTERNALDATE "([^"]+)"/i.exec(line)?.[1];
            const timestamp = date ? Date.parse(date.replace(/^(\s*\d{1,2})-([a-z]{3})-/i, '$1 $2 ')) : NaN;
            if (timestamp >= cutoff && timestamp <= now + 30_000 && timestamp > (receivedAt ?? 0)) receivedAt = timestamp;
        }
        if (receivedAt !== null) return { status: 'received', receivedAt };
        return { status: uids.length > 24 ? 'unavailable' : 'empty', receivedAt: null };
    } finally {
        reader.releaseLock();
        writer.releaseLock();
    }
}

export async function probeMailbox(
    host: string,
    address: string,
    authorization: string,
    nodeRuntime = false,
    connect = openSocket,
): Promise<MailboxResult> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let socket: MailSocket | undefined;
    let timedOut = false;
    const close = (connection: MailSocket) => void Promise.resolve().then(() => connection.close()).catch(() => {});
    const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            timedOut = true;
            reject(new Error('IMAP deadline exceeded'));
        }, 9000);
    });
    try {
        return await Promise.race([deadline, (async () => {
            const connection = await connect(host, nodeRuntime);
            if (timedOut) {
                close(connection);
                throw new Error('IMAP deadline exceeded');
            }
            socket = connection;
            return await checkInbox(socket, address, authorization, Date.now());
        })()]);
    } catch {
        return { status: 'unavailable', receivedAt: null };
    } finally {
        clearTimeout(timer);
        if (socket) close(socket);
    }
}
