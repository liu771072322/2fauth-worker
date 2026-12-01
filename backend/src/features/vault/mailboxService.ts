import { and, eq, isNull, lte, or, sql } from 'drizzle-orm';
import { AppError, type EnvBindings } from '@/app/config';
import { decryptField, encryptField } from '@/shared/db/db';
import { vault, vaultMailboxes } from '@/shared/db/schema';
import { mailboxHost, probeMailbox } from './mailboxImap';

const publicFields = {
    id: vaultMailboxes.vaultId,
    address: vaultMailboxes.address,
    status: vaultMailboxes.status,
    checkedAt: vaultMailboxes.checkedAt,
    receivedAt: vaultMailboxes.receivedAt,
};

export class MailboxService {
    constructor(private readonly env: EnvBindings) {}

    async list() {
        return await this.env.DB.select(publicFields).from(vaultMailboxes)
            .innerJoin(vault, eq(vault.id, vaultMailboxes.vaultId));
    }

    private async status(id: string) {
        const [row] = await this.env.DB.select(publicFields).from(vaultMailboxes).where(eq(vaultMailboxes.vaultId, id));
        return row ?? null;
    }

    async bind(id: string, input: unknown) {
        const { address: enteredAddress, authorization: enteredAuthorization } =
            (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
        const address = typeof enteredAddress === 'string' ? enteredAddress.trim().toLowerCase() : '';
        const authorization = typeof enteredAuthorization === 'string' ? enteredAuthorization.trim() : '';
        if (!mailboxHost(address)) throw new AppError('mailbox_provider_unsupported', 400);
        if (!/^[\x21-\x7e]{1,128}$/.test(authorization)) throw new AppError('mailbox_authorization_invalid', 400);
        if (!this.env.ENCRYPTION_KEY) throw new AppError('missing_encryption_key', 500);

        const encrypted = await encryptField(authorization, this.env.ENCRYPTION_KEY);
        // Bind only while the saved account still matches the address the user confirmed.
        const changed = await this.env.DB.all(sql`
            INSERT INTO vault_mailboxes (vault_id, address, authorization, status)
            SELECT id, ${address}, ${encrypted}, 'unchecked' FROM vault
            WHERE id = ${id} AND lower(trim(account)) = ${address}
            ON CONFLICT(vault_id) DO UPDATE SET
                address = excluded.address, authorization = excluded.authorization,
                status = 'unchecked', checked_at = NULL, received_at = NULL
            RETURNING vault_id`);
        if (!changed.length) throw new AppError('mailbox_account_changed', 409);
        return await this.check(id, encrypted);
    }

    async check(id: string, expectedAuthorization?: string) {
        const checkedAt = Date.now();
        const [binding] = await this.env.DB.select({
            account: vault.account,
            address: vaultMailboxes.address,
            authorization: vaultMailboxes.authorization,
        }).from(vaultMailboxes)
            .innerJoin(vault, eq(vault.id, vaultMailboxes.vaultId))
            .where(eq(vaultMailboxes.vaultId, id));
        if (!binding) return null;
        if (!binding.authorization || binding.account.trim().toLowerCase() !== binding.address
            || (expectedAuthorization !== undefined && expectedAuthorization !== binding.authorization)) {
            return await this.status(id);
        }

        const host = mailboxHost(binding.address);
        const authorization = await decryptField(binding.authorization, this.env.ENCRYPTION_KEY);
        const result = host && typeof authorization === 'string'
            ? await probeMailbox(host, binding.address, authorization, this.env.MAILBOX_NODE_RUNTIME === true)
            : { status: 'auth_failed', receivedAt: null };
        await this.env.DB.update(vaultMailboxes)
            .set({
                ...result,
                checkedAt,
                ...(result.status === 'auth_failed' && { authorization: null }),
            })
            .where(and(
                eq(vaultMailboxes.vaultId, id),
                eq(vaultMailboxes.authorization, binding.authorization),
                or(isNull(vaultMailboxes.checkedAt), lte(vaultMailboxes.checkedAt, checkedAt)),
            )).run();
        return await this.status(id);
    }

    async unbind(id: string) {
        await this.env.DB.delete(vaultMailboxes).where(eq(vaultMailboxes.vaultId, id)).run();
    }
}
