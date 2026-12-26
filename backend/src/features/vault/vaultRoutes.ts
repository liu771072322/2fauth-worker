import { Hono } from 'hono';
import { AppError, EnvBindings } from '@/app/config';
import { authMiddleware } from '@/shared/middleware/auth';
import { rateLimit } from '@/shared/middleware/rateLimitMiddleware';
import { VaultService } from '@/features/vault/vaultService';
import { VaultRepository } from '@/shared/db/repositories/vaultRepository';
import { sanitizeInput } from '@/shared/utils/common';
import { getMailboxOwner } from '@/features/mail/mailOwner';
import { isAutomaticCategory } from '@/shared/db/vaultCategories';
// No createDb required here as DB is instantiated at the root (worker.ts/server.ts) and passed via c.env

const vault = new Hono<{ Bindings: EnvBindings, Variables: { user: any } }>();

// 在路由中使用单例/工厂
const getRepository = (c: any) => new VaultRepository(c.env.DB, getMailboxOwner(c.env, c.get('user')));
const getService = (c: any) => new VaultService(c.env, getRepository(c));

vault.use('/*', authMiddleware);

function categoryName(input: unknown) {
    const name = sanitizeInput(input, 30);
    if (typeof input !== 'string' || input.trim() !== name || !name
        || isAutomaticCategory(name)
        || ['____uncategorized____', '全部', '未分类', 'all', 'uncategorized'].includes(name.toLowerCase())) {
        throw new AppError('invalid_vault_category', 400);
    }
    return name;
}

vault.get('/categories', async (c) => {
    c.header('Cache-Control', 'private, no-store');
    const categories = await getRepository(c).getCategoryStats();
    return c.json({ success: true, categories: categories.filter(item => item.category) });
});

vault.post('/categories', async (c) => {
    const input = await c.req.json();
    const name = categoryName(input?.name);
    const repository = getRepository(c);
    if ((await repository.getCategoryStats()).some(item => item.category === name)) {
        throw new AppError('vault_category_exists', 409);
    }
    await repository.createCategory(name);
    return c.json({ success: true }, 201);
});

vault.patch('/categories', async (c) => {
    const input = await c.req.json();
    const name = categoryName(input?.name);
    const replacement = input?.replacement === null ? null : categoryName(input?.replacement);
    const repository = getRepository(c);
    const categories = await repository.getCategoryStats();
    if (replacement === name) return c.json({ success: true });
    if (replacement !== null && categories.some(item => item.category === replacement)) {
        throw new AppError('vault_category_exists', 409);
    }
    if (categories.some(item => item.category === name)) await repository.updateCategory(name, replacement);
    return c.json({ success: true });
});

vault.post('/categories/assign', async (c) => {
    const input = await c.req.json();
    const { ids, categories } = input ?? {};
    if (!Array.isArray(ids) || !ids.length || ids.length > 5000
        || ids.some(id => typeof id !== 'string' || !id || id.length > 100)
        || !Array.isArray(categories) || !categories.length || categories.length > 100) {
        throw new AppError('invalid_vault_category', 400);
    }
    const names = [...new Set<string>(categories.map(categoryName))];
    const repository = getRepository(c);
    const available = new Set((await repository.getCategoryStats()).map(item => item.category));
    if (names.some(name => !available.has(name))) throw new AppError('invalid_vault_category', 400);
    await repository.addCategories(ids, names);
    return c.json({ success: true });
});

// 获取所有账户 (分页+搜索)
vault.get('/', async (c) => {
    c.header('Cache-Control', 'private, no-store');
    // 解析查询参数
    const page = parseInt(c.req.query('page') || '1', 10);
    const limit = parseInt(c.req.query('limit') || '12', 10);
    const search = c.req.query('search') || '';
    const category = c.req.query('category') || '';

    const service = getService(c);
    const result = await service.getAccountsPaginated(page, limit, search, category, c.req.query('sortBy'));

    return c.json({
        success: true,
        vault: result.items,
        categoryStats: result.categoryStats,
        absoluteTotalCount: result.absoluteTotalCount,
        pagination: {
            page,
            limit,
            totalItems: result.totalCount,
            totalPages: result.totalPages
        }
    });
});

// 重新排序
vault.post('/reorder', async (c) => {
    const { ids } = await c.req.json();
    if (!Array.isArray(ids)) {
        return c.json({ success: false, error: 'ids must be an array' }, 400);
    }
    const service = getService(c);
    await service.reorderAccounts(ids);
    return c.json({ success: true });
});

// 添加新账户
vault.post('/', async (c) => {
    const user = c.get('user');
    const data = await c.req.json();
    const service = getService(c);
    const item = await service.createAccount(user.username, data);
    return c.json({ success: true, item });
});

// 更新账户
vault.put('/:id', async (c) => {
    const id = c.req.param('id');
    const data = await c.req.json();
    const service = getService(c);
    const item = await service.updateAccount(id, data);
    return c.json({ success: true, item });
});

vault.post('/:id/password', async (c) => {
    c.header('Cache-Control', 'no-store');
    const accountPassword = await getService(c).getAccountPassword(c.req.param('id'));
    return c.json({ success: true, accountPassword });
});

vault.get('/:id/note', async (c) => {
    c.header('Cache-Control', 'private, no-store');
    const note = await getService(c).getAccountNote(c.req.param('id'));
    return c.json({ success: true, note });
});

function requireDeletionConfirmation(confirmation: unknown) {
    if (confirmation !== '确认删除') throw new AppError('vault_deletion_confirmation_required', 400);
}

// 删除账户
vault.delete('/:id', async (c) => {
    const input = await c.req.json().catch(() => null);
    requireDeletionConfirmation(input?.confirmation);
    const id = c.req.param('id');
    const service = getService(c);
    await service.deleteAccount(id);
    return c.json({ success: true, message: 'Deleted successfully' });
});

// 批量删除账户
vault.post('/batch-delete', async (c) => {
    const { ids, confirmation } = await c.req.json().catch(() => null) ?? {};
    requireDeletionConfirmation(confirmation);
    if (!Array.isArray(ids) || ids.length === 0) {
        return c.json({ success: false, error: 'ids must be a non-empty array' }, 400);
    }
    const service = getService(c);
    const result = await service.batchDeleteAccounts(ids);
    return c.json({ success: true, count: result.count });
});

// 导出账户
vault.post('/export', rateLimit({
    windowMs: 60 * 1000, 
    max: 5,
}), async (c) => {
    const service = getService(c);
    const { type, password } = await c.req.json();

    const result = await service.exportAccounts(type, password);
    if (result.isText) {
        return c.text(result.data as string);
    }
    return c.json(result.data);
});

// 导入账户
vault.post('/import', rateLimit({
    windowMs: 60 * 1000,
    max: 5,
}), async (c) => {
    const user = c.get('user');
    const service = getService(c);
    const { content, type, password } = await c.req.json();

    const result = await service.importAccounts(user.username, type, content, password);
    return c.json({ success: true, ...result });
});

// 从 otpauth:// URI 添加账户 (扫码流程使用)
vault.post('/add-from-uri', async (c) => {
    const user = c.get('user');
    const { uri, category, categories, note } = await c.req.json();

    if (!uri || typeof uri !== 'string') {
        return c.json({ success: false, error: 'URI is required' }, 400);
    }

    // 宽松解析：兼容实际扫码场景（不严格限制 secret 长度和 period 范围）
    let parsed: { issuer: string; account: string; secret: string; algorithm: string; digits: number; period: number } | null = null;
    try {
        const url = new URL(uri);
        if (url.protocol === 'otpauth:' && (url.hostname === 'totp' || url.hostname === 'hotp')) {
            const label = decodeURIComponent(url.pathname.substring(1));
            const [issuerFromLabel, accountPart] = label.includes(':') ? label.split(':', 2) : ['', label];
            const params = url.searchParams;
            const secret = params.get('secret');
            if (secret) {
                parsed = {
                    issuer: params.get('issuer') || issuerFromLabel || 'Unknown',
                    account: accountPart?.trim() || label.trim(),
                    secret: secret.replace(/\s/g, '').toUpperCase(),
                    algorithm: (params.get('algorithm') || 'SHA1').toUpperCase(),
                    digits: parseInt(params.get('digits') || '6', 10),
                    period: parseInt(params.get('period') || '30', 10),
                };
            }
        }
    } catch { /* invalid URL */ }

    if (!parsed) {
        return c.json({ success: false, error: '无效的 otpauth:// URI 格式' }, 400);
    }

    const service = getService(c);
    const item = await service.createAccount(user.username, {
        service: parsed.issuer,
        account: parsed.account,
        secret: parsed.secret,
        algorithm: parsed.algorithm,
        digits: parsed.digits,
        period: parsed.period,
        category: category || '手机扫码',
        categories,
        note,
    });

    return c.json({ success: true, item });
});


// 弃用的迁移接口
vault.post('/migrate-crypto', async (c) => {
    return c.json({ success: true, message: '不再支持旧版盐值迁移逻辑，所有数据默认已使用新版逻辑', migrated: 0, remaining: 0 });
});

export default vault;
