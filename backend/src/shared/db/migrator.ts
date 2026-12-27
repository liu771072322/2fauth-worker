/**
 * 数据库执行器抽象接口
 */
export interface DbExecutor {
    exec(sql: string): void | Promise<void>;
    prepare(sql: string): {
        get(): any | Promise<any>;
        run(...params: any[]): any | Promise<any>;
    };
    // 兼容 D1 的事务处理
    batch?(sqls: string[]): Promise<void>;
}

/**
 * 迁移条目
 */
interface Migration {
    version: number;
    name: string;
    sql: string;
}

const MIGRATIONS: Migration[] = [
    {
        version: 1,
        name: 'add_sort_order_to_vault',
        sql: `ALTER TABLE vault ADD COLUMN sort_order INTEGER DEFAULT 0;`
    },
    {
        version: 2,
        name: 'add_category_column_to_vault',
        sql: `ALTER TABLE vault ADD COLUMN category TEXT;`
    },
    {
        version: 3,
        name: 'create_vault_category_sort_index',
        sql: `CREATE INDEX IF NOT EXISTS idx_vault_category_sort ON vault (category, sort_order);`
    },
    {
        version: 4,
        name: 'initialize_baseline_indexes',
        sql: `
            CREATE INDEX IF NOT EXISTS idx_vault_created_at ON vault(created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_vault_service_created_at ON vault(service, created_at DESC);
            CREATE UNIQUE INDEX IF NOT EXISTS vault_service_account_uq ON vault(lower(service), lower(account));
            CREATE INDEX IF NOT EXISTS idx_backup_providers_type ON backup_providers(type);
            CREATE INDEX IF NOT EXISTS idx_backup_telegram_history_provider_id ON backup_telegram_history(provider_id, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_backup_email_history_provider_id ON backup_email_history(provider_id, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_passkeys_user_id ON auth_passkeys(user_id);
            CREATE INDEX IF NOT EXISTS idx_rate_limits_expires ON rate_limits(expires_at);
        `
    },
    {
        version: 5,
        name: 'add_vault_account_password',
        sql: `ALTER TABLE vault ADD COLUMN account_password TEXT;`
    },
    {
        version: 6,
        name: 'add_vault_membership_expiry',
        sql: `ALTER TABLE vault ADD COLUMN membership_expires_at TEXT;`
    },
    {
        version: 11,
        name: 'create_mailboxes',
        sql: [
            'CREATE TABLE IF NOT EXISTS mailboxes (',
            'id TEXT PRIMARY KEY NOT NULL, owner_id TEXT NOT NULL,',
            'address TEXT NOT NULL COLLATE NOCASE, provider TEXT NOT NULL,',
            'encrypted_config TEXT NOT NULL,',
            'UNIQUE(owner_id, address));',
        ].join(' ')
    },
    {
        version: 12,
        name: 'create_mail_rules',
        sql: [
            'CREATE TABLE IF NOT EXISTS mail_rules (',
            'id TEXT PRIMARY KEY NOT NULL, owner_id TEXT NOT NULL, name TEXT NOT NULL,',
            'subject_keyword TEXT NOT NULL, sender_address TEXT);',
        ].join(' ')
    },
    {
        version: 13,
        name: 'index_mail_rules_by_owner',
        sql: 'CREATE INDEX IF NOT EXISTS mail_rules_owner_idx ON mail_rules(owner_id);'
    },
    {
        version: 14,
        name: 'create_mail_bindings',
        sql: [
            'CREATE TABLE IF NOT EXISTS mail_bindings (owner_id TEXT NOT NULL,',
            'vault_id TEXT NOT NULL REFERENCES vault(id) ON DELETE CASCADE,',
            'mailbox_id TEXT NOT NULL UNIQUE REFERENCES mailboxes(id) ON DELETE CASCADE,',
            'PRIMARY KEY(owner_id, vault_id));',
        ].join(' ')
    },
    {
        version: 15,
        name: 'create_vault_categories',
        sql: 'CREATE TABLE IF NOT EXISTS vault_categories (name TEXT PRIMARY KEY NOT NULL);'
    },
    {
        version: 16,
        name: 'register_existing_vault_categories',
        sql: "INSERT OR IGNORE INTO vault_categories (name) SELECT DISTINCT category FROM vault WHERE coalesce(category, '') <> '' AND substr(category, 1, 1) <> char(31);"
    },
    {
        version: 17,
        name: 'add_vault_encrypted_note',
        sql: 'ALTER TABLE vault ADD COLUMN encrypted_note TEXT;'
    },
    {
        version: 18, name: 'share_links',
        sql: "CREATE TABLE IF NOT EXISTS share_links (id TEXT PRIMARY KEY, name TEXT NOT NULL, config TEXT NOT NULL, password_hash TEXT, expires INTEGER NOT NULL, quota INTEGER NOT NULL, state TEXT NOT NULL, revision INTEGER NOT NULL, created INTEGER NOT NULL)"
    },
    {
        version: 19, name: 'share_visits',
        sql: "CREATE TABLE IF NOT EXISTS share_visits (session_hash TEXT PRIMARY KEY, link TEXT NOT NULL REFERENCES share_links(id) ON DELETE CASCADE, revision INTEGER NOT NULL, opened INTEGER NOT NULL, active INTEGER NOT NULL, ip TEXT, device TEXT, browser TEXT)"
    },
    {
        version: 20, name: 'share_visit_index',
        sql: "CREATE INDEX IF NOT EXISTS share_visit_index ON share_visits(link, opened)"
    },
    {
        version: 21, name: 'share_defaults',
        sql: "CREATE TABLE IF NOT EXISTS share_defaults (id INTEGER PRIMARY KEY, config TEXT NOT NULL)"
    }
];

/**
 * 统一迁移入口：支持本地与远程
 */
export async function migrateDatabase(db: DbExecutor) {
    // 1. 确保元数据表存在
    await db.exec(`CREATE TABLE IF NOT EXISTS _schema_metadata (key TEXT PRIMARY KEY, value TEXT)`);

    // 2. 获取当前版本
    const row = await db.prepare("SELECT value FROM _schema_metadata WHERE key = 'version'").get();
    const currentVersion = row ? parseInt(row.value, 10) : 0;

    const pending = MIGRATIONS.filter(m => m.version > currentVersion).sort((a, b) => a.version - b.version);

    if (pending.length === 0) return;

    console.log(`[Database] Current version: ${currentVersion}. Migrating to v${pending[pending.length - 1].version}...`);

    for (const m of pending) {
        console.log(`[Database] Applying v${m.version}: ${m.name}`);
        try {
            // 注意：SQLite 的 ALTER TABLE 不支持 IF NOT EXISTS，需捕获错误以防重复执行
            await db.exec(m.sql);
            await db.prepare("INSERT OR REPLACE INTO _schema_metadata (key, value) VALUES ('version', ?)").run(m.version.toString());
        } catch (e: any) {
            if (e.message?.includes('duplicate column name') || e.message?.includes('already exists')) {
                console.log(`[Database] Skip existing change in v${m.version}`);
                await db.prepare("INSERT OR REPLACE INTO _schema_metadata (key, value) VALUES ('version', ?)").run(m.version.toString());
                continue;
            }
            throw e;
        }
    }
}
