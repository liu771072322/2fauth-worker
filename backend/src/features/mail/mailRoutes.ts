import { Hono } from 'hono';
import { AppError, type EnvBindings } from '@/app/config';
import { authMiddleware } from '@/shared/middleware/auth';
import { MailRepository } from './mailRepository';
import { useImapInbox } from './imapMailbox';
import { waitForMailCode } from './mailCode';
import { decryptData } from '@/shared/utils/crypto';

type SessionUser = { id?: string | number; provider?: string; email?: string };
const mail = new Hono<{ Bindings: EnvBindings; Variables: { user: SessionUser; repository: MailRepository } }>();
const emailAddress = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

mail.use('*', authMiddleware);
mail.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    const { provider, id, email } = c.get('user');
    if (!provider || typeof id !== 'string' && typeof id !== 'number' || id === '') {
        throw new AppError('invalid_mail_identity', 403);
    }
    const memberIds = (c.env.MAIL_SHARED_GITHUB_IDS ?? '').split(',').map(value => value.trim());
    const allowedEmails = (c.env.OAUTH_ALLOWED_USERS ?? '').split(',').map(value => value.trim().toLowerCase());
    const canShare = provider === 'github' && memberIds.length === 2 && memberIds[0] !== memberIds[1]
        && memberIds.every(value => /^[1-9]\d*$/.test(value)) && memberIds.includes(String(id))
        && typeof email === 'string' && emailAddress.test(email) && allowedEmails.includes(email.toLowerCase());
    const owner = canShare ? memberIds[0] : String(id);
    c.set('repository', new MailRepository(c.env.DB, JSON.stringify([provider, owner])));
    await next();
});

mail.get('/settings', async (c) => {
    const repository = c.get('repository');
    const [mailboxes, rules] = await Promise.all([repository.listMailboxes(), repository.listRules()]);
    return c.json({ success: true, mailboxes, rules });
});

mail.post('/mailboxes/imap', async (c) => {
    const input = await c.req.json().catch(() => null);
    const { id, provider, address, appPassword } = input ?? {};
    if ((provider !== 'qq' && provider !== '163') || typeof address !== 'string'
        || address.length > 254 || !emailAddress.test(address.trim())
        || typeof appPassword !== 'string' || !appPassword.trim() || appPassword.length > 256
        || id !== undefined && (typeof id !== 'string' || !id || id.length > 100)) {
        throw new AppError('invalid_mailbox_settings', 400);
    }
    const repository = c.get('repository');
    if (id !== undefined && !await repository.hasMailbox(id, provider, address)) {
        throw new AppError('mailbox_unavailable', 404);
    }
    try {
        await useImapInbox(provider, address.trim(), appPassword.trim(), c.req.raw.signal, async () => undefined);
    } catch {
        throw new AppError('mailbox_connection_failed', 422);
    }
    const mailbox = await repository.saveMailbox(
        provider, address, { appPassword: appPassword.trim() }, c.env.ENCRYPTION_KEY, id,
    );
    if (!mailbox) throw new AppError('mailbox_unavailable', 404);
    return c.json({ success: true, mailbox }, id === undefined ? 201 : 200);
});

mail.post('/bindings/:vaultId/code', async (c) => {
    const startedAt = Date.now();
    const repository = c.get('repository');
    const [mailbox, rules] = await Promise.all([
        repository.mailboxForVault(c.req.param('vaultId')),
        repository.listRules(),
    ]);
    if (!mailbox) throw new AppError('mailbox_not_bound', 404);
    if (mailbox.provider !== 'qq' && mailbox.provider !== '163') {
        throw new AppError('mail_provider_unavailable', 422);
    }
    if (!rules.length) throw new AppError('no_mail_rules', 422);
    let stage = 'credentials';
    try {
        const { appPassword } = await decryptData(JSON.parse(mailbox.encryptedConfig), c.env.ENCRYPTION_KEY);
        const signal = c.req.raw.signal ?? new AbortController().signal;
        stage = 'connection';
        const result = await useImapInbox(mailbox.provider, mailbox.address, appPassword, signal,
            readNewMail => {
                stage = 'read';
                return waitForMailCode(readNewMail, rules, signal, startedAt);
            });
        stage = 'binding';
        const current = await repository.mailboxForVault(c.req.param('vaultId'));
        if (current?.id !== mailbox.id || current.encryptedConfig !== mailbox.encryptedConfig) {
            throw new AppError('mailbox_binding_changed', 409);
        }
        return c.json({ success: true, result: result ?? null });
    } catch (error) {
        if (error instanceof AppError) throw error;
        throw new AppError(`mailbox_query_${stage}_failed`, 502);
    }
});

mail.post('/rules', async (c) => {
    const input: unknown = await c.req.json().catch(() => null);
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw new AppError('invalid_mail_rule', 400);
    }
    const { id, name, subjectKeyword, senderAddress } = input as Record<string, unknown>;
    if (id !== undefined && (typeof id !== 'string' || !id || id.length > 100)
        || typeof name !== 'string' || !name.trim() || name.length > 100
        || typeof subjectKeyword !== 'string' || !subjectKeyword.trim() || subjectKeyword.length > 200
        || senderAddress !== undefined && (typeof senderAddress !== 'string' || senderAddress.length > 254
            || Boolean(senderAddress.trim()) && !emailAddress.test(senderAddress.trim()))) {
        throw new AppError('invalid_mail_rule', 400);
    }
    const [rule] = await c.get('repository').saveRule({ id, name, subjectKeyword, senderAddress });
    if (!rule) throw new AppError('mail_rule_not_found', 404);
    return c.json({ success: true, rule });
});

mail.delete('/rules/:id', async (c) => {
    await c.get('repository').deleteRule(c.req.param('id'));
    return c.json({ success: true });
});

mail.put('/bindings/:vaultId', async (c) => {
    const input = await c.req.json().catch(() => null);
    const mailboxId: unknown = input?.mailboxId;
    if (mailboxId !== null && (typeof mailboxId !== 'string' || !mailboxId || mailboxId.length > 100)) {
        throw new AppError('invalid_mailbox_id', 400);
    }
    const [binding] = await c.get('repository').setBinding(c.req.param('vaultId'), mailboxId);
    if (mailboxId !== null && !binding) throw new AppError('mailbox_unavailable', 409);
    return c.json({ success: true });
});

export default mail;
