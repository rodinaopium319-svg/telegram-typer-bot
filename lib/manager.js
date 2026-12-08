// أدمنز متعددين: كل واحد له مجلد (جلسة + ملفات + إعدادات) وحساب تيليجرام وماتور جمل مستقل
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const DATA = require('./paths').DATA
const ADMINS = path.join(DATA, 'admins')

function create({ botcfg, createAccount, createEngine, maxAccounts, adminEnv }) {
    const ctxs = new Map()
    const gcfg = () => botcfg.read()

    const owner = () => String(adminEnv || gcfg().telegramAdmin || '') || null
    const adminList = () => (gcfg().admins || []).map(String)
    const isAdmin = id => { id = String(id); return id === owner() || adminList().includes(id) }

    function ctx(id) {
        id = String(id)
        if (ctxs.has(id)) return ctxs.get(id)
        const dir = path.join(ADMINS, id)
        fs.mkdirSync(dir, { recursive: true })
        const c = { id, dir, cfg: botcfg.at(path.join(dir, 'bot-config.json')), engine: createEngine(dir) }
        c.account = createAccount({
            dir,
            async onMessage(m) {
                if (!m.text) return
                const ownerId = c.cfg.read().ownerId
                const allowed = m.out || (ownerId && m.senderId === String(ownerId))
                if (!allowed || m.text.trim() !== c.engine.getConfig().secret) return
                await m.rememberPeer()
                await c.engine.handle(c.account, { id: m.id, out: m.out }, m.text, m.chatId, true, m.peerName)
            },
        })
        ctxs.set(id, c)
        return c
    }

    // نقل بيانات النسخة القديمة (أدمن واحد) لمجلد المالك
    function migrate() {
        const o = owner()
        if (!o) return
        const dst = path.join(ADMINS, o)
        for (const [from, to] of [['account.json', 'account.json'], ['sentences.json', 'sentences.json']]) {
            const src = path.join(DATA, from)
            if (fs.existsSync(src) && !fs.existsSync(path.join(dst, to))) {
                fs.mkdirSync(dst, { recursive: true })
                fs.renameSync(src, path.join(dst, to))
            }
        }
    }

    // عدد الحسابات المربوطة أو اللي بتتربط (بدون حساب الأدمن نفسه)
    function usedSlots(exceptId) {
        let n = 0
        for (const [id, c] of ctxs) if (id !== String(exceptId) && (c.account.isLinked() || c.account.hasPending())) n++
        return n
    }

    return {
        owner, isAdmin, ctx, migrate, usedSlots, maxAccounts,
        canLink: id => usedSlots(id) < maxAccounts,
        admins: () => [owner(), ...adminList().filter(a => a !== owner())].filter(Boolean),
        addAdmin(id) {
            id = String(id)
            if (isAdmin(id)) return false
            botcfg.write({ admins: [...adminList(), id] })
            return true
        },
        async removeAdmin(id) {
            id = String(id)
            if (id === owner() || !adminList().includes(id)) return false
            const c = ctx(id)
            c.engine.stopAll()
            await c.account.unlink()
            ctxs.delete(id)
            botcfg.write({ admins: adminList().filter(a => a !== id) })
            try { fs.rmSync(path.join(ADMINS, id), { recursive: true, force: true }) } catch { }
            return true
        },
        makeInvite() {
            const code = 'INV-' + crypto.randomBytes(4).toString('hex').toUpperCase()
            const invites = { ...(gcfg().invites || {}) }
            for (const k of Object.keys(invites)) if (invites[k] < Date.now()) delete invites[k]
            invites[code] = Date.now() + 24 * 3600 * 1000
            botcfg.write({ invites })
            return code
        },
        consumeInvite(code, id) {
            const invites = { ...(gcfg().invites || {}) }
            const exp = invites[code]
            if (!exp || exp < Date.now()) return false
            delete invites[code]
            botcfg.write({ invites, admins: [...adminList(), String(id)].filter((v, i, a) => a.indexOf(v) === i && v !== owner()) })
            return true
        },
        // عند التشغيل: كل أدمن عنده جلسة محفوظة يرجع يتصل
        async init() {
            migrate()
            const ids = new Set([owner(), ...adminList()].filter(Boolean))
            let ok = 0
            for (const id of ids) {
                const c = ctx(id)
                if (c.account.hasSession() && ok < maxAccounts) {
                    if (await c.account.init()) { ok++; console.log('✅ حساب متصل للأدمن', id) }
                }
            }
            return ok
        },
    }
}

module.exports = { create }
