import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { sql } from 'drizzle-orm'
import { AppError, type EnvBindings } from '@/app/config'
import { authMiddleware } from '@/shared/middleware/auth'
import { rateLimit } from '@/shared/middleware/rateLimitMiddleware'
import { readVaultCategories } from '@/shared/db/vaultCategories'
import { base64UrlEncode, verifySecureJWT } from '@/shared/utils/crypto'

const routes = new Hono<{ Bindings: EnvBindings, Variables: { user: any } }>()
const idle = 300000
const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id)
const invalid = () => { throw new AppError('分享参数无效，请检查设置', 400) }
const bytes = (s: string) => new TextEncoder().encode(s)
const digest = async (s: string) => base64UrlEncode(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(s))))
async function passwordHash(password: string, salt: string) {
    const key = await crypto.subtle.importKey('raw', bytes(password), 'PBKDF2', false, ['deriveBits'])
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: bytes(salt), iterations: 100000, hash: 'SHA-256' }, key, 256)
    return base64UrlEncode(new Uint8Array(bits))
}
function preferences(p: any) {
    if (!['public','password','user'].includes(p.mode) || !Number.isSafeInteger(p.quota) || p.quota < 0) invalid()
    const fields = ['account','expiry','categories'].filter(k => Array.isArray(p.fields) && p.fields.includes(k))
    if (!fields.length) invalid()
    return { mode: p.mode, fields, quota: p.quota }
}
const counts = sql`(SELECT count(*) FROM share_visits WHERE link=share_links.id)`
routes.use('*', async (c,next) => {
    c.header('Cache-Control','private, no-store')
    const origin = c.req.header('Origin')
    if (origin && origin !== new URL(c.req.url).origin) return c.json({error:'禁止跨站请求'},403)
    if (c.req.method !== 'GET' && !c.req.header('Content-Type')?.startsWith('application/json')) return c.json({},415)
    await next()
})
routes.use('/admin/*', authMiddleware)
routes.get('/admin/list', async c => {
    const db = c.env.DB
    const cards = await db.all(sql`SELECT id,account FROM vault ORDER BY account COLLATE NOCASE`)
    const defaults = await db.get(sql`SELECT config FROM share_defaults WHERE id=1`)
    const rows = await db.all(sql`SELECT id,name,config,expires,state,revision,${counts} AS visits,
        (SELECT max(opened) FROM share_visits WHERE link=share_links.id) AS lastVisit FROM share_links ORDER BY created DESC`)
    return c.json({ cards, defaults: defaults ? JSON.parse(defaults.config) : null,
        links: rows.map(({config,...row}:any) => ({...row,...JSON.parse(config)})) })
})
routes.post('/admin/save', async c => {
    const p = await c.req.json()
    const db = c.env.DB
    const prefs = preferences(p)
    if (p.defaults) {
        await db.run(sql`INSERT OR REPLACE INTO share_defaults VALUES(1,${JSON.stringify(prefs)})`)
        return c.json({success:true})
    }
    const id = p.id || crypto.randomUUID()
    const old = p.id && validId(id) ? await db.get(sql`SELECT * FROM share_links WHERE id=${id}`) : null
    if (p.id && (!old || old.state === 'cancelled' || old.revision !== p.revision)) invalid()
    if (!Array.isArray(p.ids) || !p.ids.length || !p.ids.every((x:unknown)=>typeof x==='string')) invalid()
    const ids = [...new Set(p.ids)]
    const found = await db.get(sql`SELECT count(*) AS n FROM vault WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`)
    if (found.n !== ids.length || !Number.isSafeInteger(p.expires) || p.expires <= Date.now()) invalid()
    const name = String(p.name || '').trim().slice(0,60) || '分享-' + id.slice(0,8)
    const email = prefs.mode === 'user' ? String(p.email || '').trim().toLowerCase() : ''
    if (prefs.mode === 'user' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid()
    let hash = null
    if (prefs.mode === 'password') {
        if (!p.password && old?.password_hash) hash = old.password_hash
        else {
            if (typeof p.password !== 'string' || p.password.trim().length < 8 || p.password.length > 128) invalid()
            hash = await passwordHash(p.password,id)
        }
    }
    const config = JSON.stringify({...prefs,ids,email})
    if (old) {
        const changed = await db.get(sql`UPDATE share_links SET config=${config},name=${name},expires=${p.expires},
            quota=${prefs.quota},password_hash=${hash},revision=revision+1 WHERE id=${id} AND revision=${old.revision} RETURNING id`)
        if (!changed) invalid()
    } else {
        await db.run(sql`INSERT INTO share_links VALUES(${id},${name},${config},${hash},${p.expires},${prefs.quota},'active',1,${Date.now()})`)
    }
    return c.json({id})
})
routes.post('/admin/action',async c=>{
    const {id,action,revision} = await c.req.json()
    if (!validId(id)) invalid()
    const db=c.env.DB
    if (action==='logs') return c.json({logs: await db.all(sql`SELECT opened,ip,device,browser FROM share_visits WHERE link=${id} ORDER BY opened DESC`)})
    if (!['paused','active','cancelled','delete'].includes(action)) invalid()
    const result = await db.get(action==='delete'
        ? sql`DELETE FROM share_links WHERE id=${id} AND revision=${revision} RETURNING id`
        : sql`UPDATE share_links SET state=${action}, revision=revision+1 WHERE id=${id} AND revision=${revision} AND state!='cancelled' RETURNING id`)
    if (!result) invalid()
    return c.json({success:true})
})

function client(ua: string) {
    const device = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' :
        /Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '其他'
    const browser = /Edg/.test(ua) ? 'Edge' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : '其他'
    return {device,browser}
}
routes.use('/open', rateLimit({windowMs:60000,max:16}))
routes.post('/:operation',async c=>{
    const op = c.req.param('operation')
    const {id,password} = await c.req.json()
    if (!['open','check','touch'].includes(op) || !validId(id)) return c.json({error:'无效链接'},400)
    const db=c.env.DB
    const now=Date.now()
    const unavailable=()=>c.json({error:'分享已暂停、到期或取消'},410)
    const link=await db.get(sql`SELECT *,${counts} AS visits FROM share_links WHERE id=${id}`)
    if (!link || link.state!=='active' || link.expires<=now) return unavailable()
    const {mode,email,ids,fields}=JSON.parse(link.config)
    const cookie='share_'+id
    const token=getCookie(c,cookie)
    const key=token ? await digest(token) : ''
    if (mode==='user') {
        const auth=getCookie(c,'auth_token')
        const user=auth && (await verifySecureJWT(auth,c.env.JWT_SECRET))?.userInfo
        if (!user || user.email?.toLowerCase()!==email) return c.json({mode,error:'请使用指定的授权账号登录后再访问'},403)
    }
    const session=await db.get(sql`SELECT active FROM share_visits WHERE link=${id} AND session_hash=${key}
        AND revision=${link.revision} AND active>${now-idle}`)
    let active=session?.active
    if (!session) {
        if (link.quota && link.visits>=link.quota) return c.json({error:'访问次数已用完'},410)
        if (op!=='open') return c.json({mode})
        if (mode==='password' && (typeof password!=='string' || password.length>128 || await passwordHash(password,id)!==link.password_hash))
            return c.json({mode,error:'访问密码错误'},403)
        const secret=crypto.randomUUID()
        const {device,browser}=client(c.req.header('User-Agent') || '')
        // Admission and quota check share a single SQLite statement, even on concurrent opens.
        const inserted=await db.get(sql`INSERT INTO share_visits
            SELECT ${await digest(secret)},id,revision,${now},${now},${c.req.header('CF-Connecting-IP')||'未知'},${device},${browser}
            FROM share_links WHERE id=${id} AND revision=${link.revision} AND state='active' AND expires>${Date.now()}
            AND (quota=0 OR quota>${counts}) RETURNING opened`)
        if (!inserted) return c.json({error:'分享已变更或次数已用完'},410)
        setCookie(c,cookie,secret,{httpOnly:true,secure:true,sameSite:'Strict',path:'/api/share',maxAge:Math.ceil((link.expires-now)/1000)})
        active=now
    } else if(op==='touch') {
        await db.run(sql`UPDATE share_visits SET active=max(active,${now}) WHERE session_hash=${key}`)
        active=now
    }
    const current=await db.get(sql`SELECT ${counts} AS visits FROM share_links WHERE id=${id} AND revision=${link.revision} AND state='active' AND expires>${Date.now()}`)
    if(!current) return unavailable()
    // Explicit projection. Never use the vault export or decrypted account records.
    const rows=await db.all(sql`SELECT vault.account,vault.membership_expires_at,vault.category FROM vault JOIN json_each(${JSON.stringify(ids)}) AS chosen
        ON vault.id=chosen.value ORDER BY chosen.key`)
    return c.json({expires:link.expires,quota:link.quota,visits:current.visits,lockAt:active+idle,now:Date.now(),
        cards:rows.map((r:any)=>({
            ...(fields.includes('account') && {account:r.account.split(':').pop()}),
            ...(fields.includes('expiry') && {expiry:r.membership_expires_at}),
            ...(fields.includes('categories') && {categories:readVaultCategories(r.category)})
        }))})
})
export default routes
