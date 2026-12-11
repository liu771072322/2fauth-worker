import { sql } from 'drizzle-orm';
import { sanitizeInput } from '@/shared/utils/common';
import { vault } from './schema';

// The marker cannot occur in legacy names because sanitizeInput strips control characters.
const marker = '\u001f';

export function readVaultCategories(category: string | null): string[] {
    if (category?.startsWith(marker)) return JSON.parse(category.slice(1));
    return category ? [category] : [];
}

export function encodeVaultCategories(categories: unknown, legacyCategory: unknown): string {
    if (!Array.isArray(categories)) return sanitizeInput(legacyCategory, 30);
    const names = [...new Set(categories.map(name => sanitizeInput(name, 30)).filter(Boolean))];
    return names.length > 1 ? marker + JSON.stringify(names) : names[0] || '';
}

export function vaultCategoryFields(category: string | null) {
    const categories = readVaultCategories(category);
    return { category: categories[0] || '', categories };
}

export const vaultCategoryArray = sql`CASE
    WHEN substr(${vault.category}, 1, 1) = char(31) THEN substr(${vault.category}, 2)
    WHEN coalesce(${vault.category}, '') = '' THEN '[]'
    ELSE json_array(${vault.category})
END`;
