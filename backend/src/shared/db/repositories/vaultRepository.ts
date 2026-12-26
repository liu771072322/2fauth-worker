import { and, asc, desc, eq, inArray, like, or, sql } from 'drizzle-orm';
import { vault, vaultCategories, vaultReadColumns, type VaultItem, type NewVaultItem } from '@/shared/db/schema';
import { automaticCategoryNames, boundMailProvider, isAutomaticCategory, expiringMembership, paidMembership, vaultCategoryArray } from '@/shared/db/vaultCategories';

type VaultRecord = Omit<VaultItem, 'accountPassword' | 'encryptedNote'>;

const categoryMatches = (name: string) =>
    sql`EXISTS (SELECT 1 FROM json_each(${vaultCategoryArray}) WHERE value = ${name})`;

function vaultFilters(search: string, category: string, mailboxOwner: string | null) {
    const term = `%${search}%`;
    const filters = {
        '____UNCATEGORIZED____': sql`json_array_length(${vaultCategoryArray}) = 0`,
        'QQ 邮箱': sql`${boundMailProvider(mailboxOwner)} = 'qq'`,
        '163 邮箱': sql`${boundMailProvider(mailboxOwner)} = '163'`,
        '已充值': paidMembership,
        '即将到期': expiringMembership,
        '未充值': sql`NOT (${paidMembership})`,
    } as const;
    return and(
        search ? or(like(vault.service, term), like(vault.account, term),
            sql`EXISTS (SELECT 1 FROM json_each(${vaultCategoryArray}) WHERE value LIKE ${term})`) : undefined,
        Object.hasOwn(filters, category) ? filters[category as keyof typeof filters]
            : category ? categoryMatches(category) : undefined
    );
}

const encodeCategoryQuery = (query: ReturnType<typeof sql>) => sql`(
    SELECT CASE count(*) WHEN 0 THEN '' WHEN 1 THEN min(name)
        ELSE char(31) || json_group_array(name) END FROM (${query})
)`;

export class VaultRepository {
    private db: any;

    constructor(dbClient: any, private readonly mailboxOwner: string | null = null) {
        this.db = dbClient;
    }

    /**
     * 获取所有的 vault items (2FA accounts)
     */
    async findAll(): Promise<(VaultRecord & Pick<VaultItem, 'encryptedNote'>)[]> {
        return await this.db
            .select({ ...vaultReadColumns, encryptedNote: vault.encryptedNote })
            .from(vault)
            .orderBy(desc(vault.createdAt));
    }

    /**
     * 获取当前最大排序值
     */
    async getMaxSortOrder(): Promise<number> {
        const result = await this.db
            .select({ maxSort: sql<number>`max(${vault.sortOrder})` })
            .from(vault);
        return result[0]?.maxSort || 0;
    }

    /**
     * 分页查询
     */
    async findPaginated(page: number, limit: number, search: string = '', category: string = '', sortBy = 'manual'):
        Promise<(VaultRecord & { hasAccountPassword: boolean; mailboxProvider: string | null })[]> {
        const expiryMissing = sql`nullif(${vault.membershipExpiresAt}, '') IS NULL`
        const email = sql`${vault.account} COLLATE NOCASE`
        const order = new Map([
            ['expiryAsc', [expiryMissing, asc(vault.membershipExpiresAt)]],
            ['expiryDesc', [expiryMissing, desc(vault.membershipExpiresAt)]],
            ['newest', [desc(vault.createdAt)]],
            ['oldest', [asc(vault.createdAt)]],
            ['emailAsc', [asc(email)]],
            ['emailDesc', [desc(email)]],
        ]).get(sortBy) ?? [desc(vault.sortOrder)]
        return await this.db.select({
            ...vaultReadColumns,
            hasAccountPassword: sql<boolean>`${vault.accountPassword} IS NOT NULL`.mapWith(Boolean),
            mailboxProvider: boundMailProvider(this.mailboxOwner),
        }).from(vault).where(vaultFilters(search, category, this.mailboxOwner))
            .limit(limit)
            .offset((page - 1) * limit)
            .orderBy(...order, desc(vault.createdAt), asc(vault.id));
    }

    /**
     * 获取分类统计
     */
    async getCategoryStats(): Promise<{ category: string, count: number, automatic?: boolean }[]> {
        const manual: { category: string, count: number }[] = await this.db.all(sql`
            SELECT category, sum(count) AS count FROM (
                SELECT coalesce(labels.value, '') AS category, count(*) AS count
                FROM ${vault} LEFT JOIN json_each(${vaultCategoryArray}) AS labels ON true
                GROUP BY labels.value
                UNION ALL
                SELECT name AS category, 0 AS count FROM ${vaultCategories}
                UNION ALL SELECT '', 0
            ) GROUP BY category ORDER BY category COLLATE NOCASE
        `);
        const [automatic] = await this.db.select({
            qq: sql<number>`count(CASE WHEN ${boundMailProvider(this.mailboxOwner)} = 'qq' THEN 1 END)`,
            netease: sql<number>`count(CASE WHEN ${boundMailProvider(this.mailboxOwner)} = '163' THEN 1 END)`,
            paid: sql<number>`count(CASE WHEN ${paidMembership} THEN 1 END)`,
            expiring: sql<number>`count(CASE WHEN ${expiringMembership} THEN 1 END)`,
            unpaid: sql<number>`count(CASE WHEN NOT (${paidMembership}) THEN 1 END)`,
        }).from(vault);
        const counts = [automatic.paid, automatic.expiring, automatic.unpaid, automatic.qq, automatic.netease];
        return [
            ...automaticCategoryNames.map((category, index) => ({ category, count: counts[index], automatic: true })),
            ...manual.filter(item => !isAutomaticCategory(item.category)),
        ];
    }

    async createCategory(name: string) {
        await this.db.insert(vaultCategories).values({ name }).onConflictDoNothing().run();
    }

    async updateCategory(name: string, replacement: string | null) {
        const updatedCategories = encodeCategoryQuery(sql`
            SELECT DISTINCT CASE WHEN value = ${name} THEN ${replacement} ELSE value END AS name
            FROM json_each(${vaultCategoryArray}) WHERE value <> ${name} OR ${replacement} IS NOT NULL
        `);
        const statements = (db: any) => [
            ...(replacement === null ? [] : [db.insert(vaultCategories).values({ name: replacement })]),
            db.update(vault).set({ category: updatedCategories }).where(categoryMatches(name)),
            db.delete(vaultCategories).where(eq(vaultCategories.name, name)),
        ];
        if (typeof this.db.batch === 'function') await this.db.batch(statements(this.db));
        else this.db.transaction((tx: any) => statements(tx).forEach(statement => statement.run()));
    }

    async addCategories(ids: string[], names: string[]) {
        const updatedCategories = encodeCategoryQuery(sql`
            SELECT value AS name FROM json_each(${vaultCategoryArray})
            UNION SELECT value FROM json_each(${JSON.stringify(names)})
        `);
        await this.db.update(vault).set({ category: updatedCategories })
            .where(sql`${vault.id} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`).run();
    }

    /**
     * 批量更新排序
     */
    async updateSortOrders(updates: { id: string, sortOrder: number }[]): Promise<void> {
        for (const update of updates) {
            await this.db
                .update(vault)
                .set({ sortOrder: update.sortOrder })
                .where(eq(vault.id, update.id))
                .run();
        }
    }

    /**
     * 获取满足条件的总记录数，用于分页计算
     */
    async count(search: string, category: string = ''): Promise<number> {
        const result = await this.db
            .select({ count: sql<number>`count(*)` })
            .from(vault).where(vaultFilters(search, category, this.mailboxOwner));
        return result[0]?.count || 0;
    }

    /**
     * 根据 ID 获取单个 item
     */
    async findById(id: string): Promise<VaultRecord | undefined> {
        const result = await this.db
            .select(vaultReadColumns)
            .from(vault)
            .where(eq(vault.id, id))
            .limit(1);

        return result[0];
    }

    async findAccountPassword(id: string): Promise<{ accountPassword: string | null } | undefined> {
        const result = await this.db
            .select({ accountPassword: vault.accountPassword })
            .from(vault)
            .where(eq(vault.id, id))
            .limit(1);
        return result[0];
    }

    async findAccountNote(id: string): Promise<{ encryptedNote: string | null } | undefined> {
        const [row] = await this.db.select({ encryptedNote: vault.encryptedNote })
            .from(vault).where(eq(vault.id, id)).limit(1);
        return row;
    }

    /**
     * 根据 service/account 查找记录 (大小写不敏感，自动 trim)
     */
    async findByServiceAccount(service: string, account: string): Promise<VaultRecord | undefined> {
        const normalizedService = service.trim().toLowerCase();
        const normalizedAccount = account.trim().toLowerCase();
        const result = await this.db
            .select(vaultReadColumns)
            .from(vault)
            .where(
                and(
                    sql`lower(${vault.service}) = ${normalizedService}`,
                    sql`lower(${vault.account}) = ${normalizedAccount}`
                )
            )
            .limit(1);
        return result[0];
    }

    /**
     * 创建一个新 item
     */
    async create(item: NewVaultItem): Promise<VaultRecord> {
        const result = await this.db.insert(vault).values(item).returning(vaultReadColumns);
        return result[0];
    }

    /**
     * 批量创建
     */
    async batchCreate(items: NewVaultItem[]): Promise<void> {
        if (!items || items.length === 0) return;

        const BATCH_SIZE = 50;
        for (let i = 0; i < items.length; i += BATCH_SIZE) {
            const chunk = items.slice(i, i + BATCH_SIZE);
            await this.db.insert(vault).values(chunk).run();
        }
    }

    /**
     * 更新一个 item
     */
    async update(id: string, data: Partial<NewVaultItem>): Promise<VaultRecord | undefined> {
        const existing = await this.findById(id);
        if (!existing) return undefined;

        const result = await this.db
            .update(vault)
            .set({ ...data, updatedAt: Date.now() })
            .where(eq(vault.id, id))
            .returning(vaultReadColumns);

        return result[0];
    }

    /**
     * 删除单个 item
     */
    async delete(id: string): Promise<boolean> {
        const existing = await this.findById(id);
        if (!existing) return false;

        await this.db.delete(vault).where(eq(vault.id, id)).run();
        return true;
    }

    /**
     * 批量删除
     */
    async batchDelete(ids: string[]): Promise<number> {
        if (!ids || ids.length === 0) return 0;

        let deletedCount = 0;
        const BATCH_SIZE = 50;
        for (let i = 0; i < ids.length; i += BATCH_SIZE) {
            const chunk = ids.slice(i, i + BATCH_SIZE);
            await this.db.delete(vault).where(inArray(vault.id, chunk)).run();
            deletedCount += chunk.length;
        }
        return deletedCount;
    }
}
