import { drizzle } from 'drizzle-orm/d1';
import app from '@/app/index.js';
import * as schema from '@/shared/db/schema.js';
import { handleScheduledBackup } from '@/features/backup/backupRoutes.js';
import { migrateDatabase } from '@/shared/db/migrator.js';

export default {
    async fetch(request: Request, env: any, ctx: any) {
        // Initialize D1 driver
        const db = drizzle(env.DB, { schema });

        // 自愈性迁移逻辑：确保远程 D1 字段始终最新
        const d1Executor = {
            exec: (sql: string) => env.DB.exec(sql),
            prepare: (sql: string) => ({
                get: () => env.DB.prepare(sql).first(),
                run: (...params: any[]) => env.DB.prepare(sql).bind(...params).run()
            })
        };
        const migration = migrateDatabase(d1Executor);
        const pathname = new URL(request.url).pathname;
        if (pathname.startsWith('/api/share/') || pathname === '/api/vault' || pathname.startsWith('/api/vault/') || pathname.startsWith('/api/mail/')) {
            await migration;
        } else {
            ctx.waitUntil(migration);
        }

        // Pass specialized DB and env vars to agnostic router
        const specializedEnv = {
            ...env,
            DB: db, // Replace D1 with Drizzle ORM instance
            ASSETS: env.ASSETS // Ensure ASSETS exists
        };

        return app.fetch(request, specializedEnv, ctx);
    },

    // Scheduled Backup trigger via Cloudflare Cron
    async scheduled(event: any, env: any, ctx: any) {
        console.log(`[Cron] Scheduled event triggered at ${new Date().toISOString()}`);
        const db = drizzle(env.DB, { schema });
        const specializedEnv = {
            ...env,
            DB: db
        };
        ctx.waitUntil(handleScheduledBackup(specializedEnv));
    }
};
