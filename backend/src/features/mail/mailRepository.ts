import { and, eq, sql } from 'drizzle-orm';
import { mailBindings, mailboxes, mailRules, vault } from '@/shared/db/schema';
import { encryptData } from '@/shared/utils/crypto';

const mailboxSummary = {
    id: mailboxes.id,
    address: mailboxes.address,
    provider: mailboxes.provider,
    vaultId: mailBindings.vaultId,
};

export class MailRepository {
    constructor(private readonly db: any, private readonly ownerId: string) {}

    async addMailbox(
        provider: 'gmail' | 'outlook' | 'qq' | '163' | 'imap',
        address: string,
        authorizedConfig: Record<string, unknown>,
        encryptionKey: string,
    ) {
        const encryptedConfig = JSON.stringify(await encryptData(authorizedConfig, encryptionKey));
        const [mailbox] = await this.db.insert(mailboxes).values({
            id: crypto.randomUUID(),
            ownerId: this.ownerId,
            provider,
            address: address.trim().toLowerCase(),
            encryptedConfig,
        }).returning({ id: mailboxes.id, address: mailboxes.address, provider: mailboxes.provider });
        return mailbox;
    }

    listMailboxes() {
        return this.db.select(mailboxSummary).from(mailboxes)
            .leftJoin(mailBindings, and(eq(mailboxes.id, mailBindings.mailboxId), eq(mailboxes.ownerId, mailBindings.ownerId)))
            .where(eq(mailboxes.ownerId, this.ownerId))
            .orderBy(mailboxes.address);
    }

    listRules() {
        return this.db.select({
            id: mailRules.id,
            name: mailRules.name,
            subjectKeyword: mailRules.subjectKeyword,
            senderAddress: mailRules.senderAddress,
        }).from(mailRules).where(eq(mailRules.ownerId, this.ownerId)).orderBy(mailRules.name);
    }

    saveRule(rule: { id?: string; name: string; subjectKeyword: string; senderAddress?: string }) {
        const values = {
            name: rule.name.trim(),
            subjectKeyword: rule.subjectKeyword.trim(),
            senderAddress: rule.senderAddress?.trim().toLowerCase() || null,
        };
        if (rule.id) {
            return this.db.update(mailRules).set(values)
                .where(and(eq(mailRules.ownerId, this.ownerId), eq(mailRules.id, rule.id)))
                .returning();
        }
        return this.db.insert(mailRules).values({
            id: crypto.randomUUID(),
            ownerId: this.ownerId,
            ...values,
        }).returning();
    }

    deleteRule(ruleId: string) {
        return this.db.delete(mailRules)
            .where(and(eq(mailRules.ownerId, this.ownerId), eq(mailRules.id, ruleId)));
    }

    async mailboxForVault(vaultId: string): Promise<typeof mailboxes.$inferSelect | undefined> {
        const [row] = await this.db.select({ mailbox: mailboxes }).from(mailBindings)
            .innerJoin(mailboxes, and(eq(mailboxes.id, mailBindings.mailboxId), eq(mailboxes.ownerId, mailBindings.ownerId)))
            .where(and(eq(mailBindings.ownerId, this.ownerId), eq(mailBindings.vaultId, vaultId)));
        return row?.mailbox;
    }

    setBinding(vaultId: string, mailboxId: string | null) {
        if (mailboxId === null) {
            return this.db.delete(mailBindings)
                .where(and(eq(mailBindings.ownerId, this.ownerId), eq(mailBindings.vaultId, vaultId)))
                .returning();
        }

        const selectedMailbox = this.db.select({
            ownerId: mailboxes.ownerId,
            vaultId: sql`${vaultId}`,
            mailboxId: mailboxes.id,
        }).from(mailboxes).where(and(
            eq(mailboxes.ownerId, this.ownerId),
            eq(mailboxes.id, mailboxId),
            sql`EXISTS (SELECT 1 FROM ${vault} WHERE ${vault.id} = ${vaultId})`,
            sql`NOT EXISTS (
                SELECT 1 FROM mail_bindings AS other
                WHERE other.mailbox_id = ${mailboxId}
                  AND (other.owner_id <> ${this.ownerId} OR other.vault_id <> ${vaultId})
            )`,
        ));
        // The mailbox uniqueness constraint also protects concurrent requests.
        return this.db.insert(mailBindings).select(selectedMailbox).onConflictDoUpdate({
            target: [mailBindings.ownerId, mailBindings.vaultId],
            set: { mailboxId },
        }).returning();
    }
}
