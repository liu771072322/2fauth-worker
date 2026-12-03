export interface MailRule {
    subjectKeyword: string;
    senderAddress?: string;
}

export interface MailMessage {
    subject: string;
    senderAddress: string;
    bodyText: string;
    receivedAt: number;
}

export interface MailCode {
    code: string;
    receivedAt: number;
}

export const RECENT_MAIL_MS = 5 * 60 * 1000;
export const MAIL_WAIT_MS = 30 * 1000;
const MAIL_POLL_INTERVAL_MS = 2_000;

const codeLabels = /临时验证码|驗證碼|验证码|登录代码|登入代碼|登录码|verification code|sign[- ]in code|login code|security code|one[- ]time (?:code|password)|\bOTP\b/gi;
const codeAfterLabel = /(?<![\p{L}\p{N}])[0-9]{6}(?![\p{L}\p{N}])/u;

export function extractMailCode(bodyText: string): string | undefined {
    const body = bodyText.normalize('NFKC');
    for (const label of body.matchAll(codeLabels)) {
        const afterLabel = body.slice(label.index + label[0].length, label.index + label[0].length + 70);
        const code = afterLabel.match(codeAfterLabel)?.[0];
        if (code) return code;
    }
}

function matchesRule(message: MailMessage, rule: MailRule): boolean {
    const keyword = rule.subjectKeyword.trim().normalize('NFKC').toLowerCase();
    const address = rule.senderAddress?.trim().toLowerCase();
    return Boolean(keyword)
        && message.subject.normalize('NFKC').toLowerCase().includes(keyword)
        && (!address || message.senderAddress.trim().toLowerCase() === address);
}

export function findLatestMailCode(
    messages: readonly MailMessage[],
    rules: readonly MailRule[],
    receivedAfter: number,
): MailCode | undefined {
    let latest: MailCode | undefined;
    for (const message of messages) {
        if (!Number.isFinite(message.receivedAt) || message.receivedAt <= receivedAfter) continue;
        if (latest && message.receivedAt <= latest.receivedAt) continue;
        if (!rules.some(rule => matchesRule(message, rule))) continue;
        const code = extractMailCode(message.bodyText);
        if (code) latest = { code, receivedAt: message.receivedAt };
    }
    return latest;
}

export async function waitForMailCode(
    readMessages: (receivedAfter: number, signal: AbortSignal) => Promise<readonly MailMessage[]>,
    rules: readonly MailRule[],
    requestSignal: AbortSignal,
    startedAt = Date.now(),
): Promise<MailCode | undefined> {
    if (!rules.length) return undefined;
    requestSignal.throwIfAborted();
    const remaining = startedAt + MAIL_WAIT_MS - Date.now();
    if (remaining <= 0) return undefined;
    const controller = new AbortController();
    const signal = controller.signal;
    const timeoutReason = new DOMException('Mailbox wait expired', 'TimeoutError');
    const abort = () => controller.abort(requestSignal.reason);
    requestSignal.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => controller.abort(timeoutReason), remaining);
    let receivedAfter = startedAt - RECENT_MAIL_MS;

    try {
        while (true) {
            signal.throwIfAborted();
            const messages = await readMessages(receivedAfter, signal);
            signal.throwIfAborted();
            const result = findLatestMailCode(messages, rules, receivedAfter);
            if (result) return result;
            receivedAfter = startedAt - 1;
            await waitBeforePolling(signal);
        }
    } catch (error) {
        requestSignal.throwIfAborted();
        if (error === timeoutReason) return undefined;
        throw error;
    } finally {
        clearTimeout(timer);
        requestSignal.removeEventListener('abort', abort);
    }
}

function waitBeforePolling(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
        function abort() {
            clearTimeout(timer);
            reject(signal.reason);
        }

        const timer = setTimeout(() => {
            signal.removeEventListener('abort', abort);
            resolve();
        }, MAIL_POLL_INTERVAL_MS);
        signal.addEventListener('abort', abort, { once: true });
    });
}
