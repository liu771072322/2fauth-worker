import { sql } from 'drizzle-orm';
import { sanitizeInput } from '@/shared/utils/common';
import { vault } from './schema';

// The marker cannot occur in legacy names because sanitizeInput strips control characters.
const marker = '\u001f';
export const automaticCategoryNames = ['已充值', '即将到期', '未充值', 'QQ 邮箱', '163 邮箱'];
export const isAutomaticCategory = (name: string) => automaticCategoryNames.includes(name);

export function readVaultCategories(category: string | null): string[] {
    const names: string[] = category?.startsWith(marker) ? JSON.parse(category.slice(1)) : category ? [category] : [];
    return names.filter(name => !isAutomaticCategory(name));
}

export function encodeVaultCategories(categories: unknown, legacyCategory: unknown): string {
    const input = Array.isArray(categories) ? categories : [legacyCategory];
    const names = [...new Set(input.map(name => sanitizeInput(name, 30)).filter(name => name && !isAutomaticCategory(name)))];
    return names.length > 1 ? marker + JSON.stringify(names) : names[0] || '';
}

export function vaultCategoryFields(category: string | null) {
    const categories = readVaultCategories(category);
    return { category: categories[0] || '', categories };
}

const rawCategoryArray = sql`CASE
    WHEN substr(${vault.category}, 1, 1) = char(31) THEN substr(${vault.category}, 2)
    WHEN coalesce(${vault.category}, '') = '' THEN '[]'
    ELSE json_array(${vault.category})
END`;

export const vaultCategoryArray = sql`(
    SELECT json_group_array(value) FROM json_each(${rawCategoryArray})
    WHERE value NOT IN (${sql.join(automaticCategoryNames.map(name => sql`${name}`), sql`, `)})
)`;

export const paidMembership = sql`coalesce(${vault.membershipExpiresAt} > strftime('%Y-%m-%d %H:%M', 'now', '+8 hours'), 0)`;

export const expiringMembership = sql`${paidMembership} AND ${vault.membershipExpiresAt} <= strftime('%Y-%m-%d %H:%M', 'now', '+8 hours', '+3 days')`;

export const boundMailProvider = (owner: string | null) => sql<string | null>`(
    SELECT mailbox.provider FROM mail_bindings AS binding
    JOIN mailboxes AS mailbox ON mailbox.id = binding.mailbox_id AND mailbox.owner_id = binding.owner_id
    WHERE binding.vault_id = vault.id AND binding.owner_id = ${owner}
)`;
