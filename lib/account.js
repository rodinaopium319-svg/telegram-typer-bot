// حساب تيليجرام الشخصي (جلسة مستخدم عبر MTProto بمكتبة teleproto، فورك GramJS).
// الجلسة بتتحفظ في data/<admin>/account.json وفي الداتابيز (لو فيه DATABASE_URL) عشان تفضل بعد أي إعادة تشغيل.
const fs = require('fs')
const path = require('path')
const { DATA } = require('./paths')
const store = require('./store')
const mirror = require('./mirror')

const SHARED = path.join(DATA, 'shared-api.json')
const QR_MAX_MS = 5 * 60 * 1000

function jread(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return {} } }
function jwrite(f, o) {
    try {
        const merged = { ...jread(f), ...o }
        fs.mkdirSync(path.dirname(f), { recursive: true })
        fs.writeFileSync(f, JSON.stringify(merged, null, 2), { mode: 0o600 })
        mirror.save(f, merged)   // نفس الملف بيتحفظ في الداتابيز كمان (api_id/api_hash مثلا)
    } catch (e) { console.error('account write failed:', e.message) }
}

// وصف طريقة إرسال الكود اللي تيليجرام اختارها (بدون أي كود أو رقم في اللوج)
function describe(r) {
    const name = x => x ? String(x.className || '').replace(/^auth\.(SentCodeType|CodeType)/, '') : ''
    const d = { type: name(r.type), next: name(r.nextType), timeout: r.timeout || 0, length: r.type && r.type.length || 0 }
    console.log('sendCode: type=' + d.type + ' next=' + (d.next || '-') + ' timeout=' + d.timeout)
    return d
}

function create({ dir, onMessage }) {
    const FILE = path.join(dir, 'account.json')
    const KEY = 'acct:' + path.basename(dir)
    let cache = jread(FILE)
    const lib = () => {
        const main = require('teleproto')
        let sessions = {}, events = {}
        try { sessions = require('teleproto/sessions') } catch { sessions = main.sessions || {} }
        try { events = require('teleproto/events') } catch { events = main.events || {} }
        return { ...main, ...sessions, ...events }
    }
    let client = null
    let me = null
    let pending = null // { client, phone, phoneCodeHash } أو { client, mode:'qr' }
    let qrCtl = null   // { client, ctl }
    const peers = new Map()

    const read = () => cache
    const write = o => { cache = { ...cache, ...o }; jwrite(FILE, o); store.set(KEY, cache).catch(() => { }) }

    // api_id و api_hash: من متغيرات البيئة (الأساسي)، أو اللي حد حطه بنفسه بـ /api، أو المشترك
    // TELEGRAM_API_CREDS يقبل الاتنين في متغير واحد بالشكل: api_id:api_hash
    const envCreds = () => {
        const pair = String(process.env.TELEGRAM_API_CREDS || '').trim()
        if (pair.includes(':')) {
            const i = pair.indexOf(':')
            return { apiId: Number(pair.slice(0, i).trim()) || 0, apiHash: pair.slice(i + 1).trim() }
        }
        return {
            apiId: Number(process.env.API_ID || process.env.TELEGRAM_API_ID || 0) || 0,
            apiHash: process.env.API_HASH || process.env.TELEGRAM_API_HASH || '',
        }
    }

    const creds = () => {
        const f = read()
        const sh = jread(SHARED)
        const e = envCreds()
        return {
            apiId: Number(f.apiId || e.apiId || sh.apiId) || 0,
            apiHash: f.apiHash || e.apiHash || sh.apiHash || '',
        }
    }

    async function makeClient(session) {
        const { TelegramClient, StringSession } = lib()
        const { apiId, apiHash } = creds()
        const c = new TelegramClient(new StringSession(session || ''), apiId, apiHash, { connectionRetries: 5, autoReconnect: true })
        try { c.setLogLevel('error') } catch { }
        await c.connect()
        return c
    }

    function attach(c) {
        const { NewMessage } = lib()
        c.addEventHandler(async ev => {
            try {
                const m = ev.message
                if (!m || !m.message) return
                let peerName = ''
                try {
                    const s = m.sender
                    peerName = s ? (s.firstName || s.title || s.username || '') : ''
                } catch { }
                await onMessage({
                    chatId: String(ev.chatId), id: m.id, out: !!m.out, text: m.message, peerName,
                    senderId: m.senderId != null ? String(m.senderId) : '',
                    rememberPeer: async () => { try { peers.set(String(ev.chatId), await m.getInputChat()) } catch { } },
                })
            } catch (e) { console.error('account message error:', e && e.message) }
        }, new NewMessage({}))
    }

    async function finish(c) {
        me = await c.getMe()
        write({ session: c.session.save() })
        attach(c)
        client = c
        pending = null
        return me
    }

    return {
        hasCreds: () => { const k = creds(); return !!(k.apiId && k.apiHash) },
        // shared=true: المالك بيحط api_id/api_hash لكل الأدمنز
        setCreds: (apiId, apiHash, shared) => (shared ? jwrite(SHARED, { apiId: Number(apiId), apiHash: String(apiHash) }) : write({ apiId: Number(apiId), apiHash: String(apiHash) })),
        hasSession: () => !!read().session,
        isLinked: () => !!(client && me),
        me: () => me,
        hasPending: () => !!pending,
        hasQr: () => !!qrCtl,

        // عند التشغيل: نجيب الجلسة من الداتابيز الأول، وبعدها نتصل
        async init() {
            try {
                const remote = await store.get(KEY)
                if (remote && remote.session && !cache.session) { cache = { ...cache, ...remote }; jwrite(FILE, cache) }
                else if (remote && remote.session) cache = { ...cache, ...remote }
            } catch (e) { console.error('session load failed:', e.message) }
            const f = read()
            if (!f.session || !this.hasCreds()) return false
            try {
                const c = await makeClient(f.session)
                if (!(await c.checkAuthorization())) { try { await c.disconnect() } catch { } write({ session: '' }); return false }
                await finish(c)
                return true
            } catch (e) { console.error('account init failed:', e && (e.errorMessage || e.message)); return false }
        },

        async sendCode(phone) {
            const k = creds()
            if (client) throw new Error('already linked')
            if (pending && pending.client) { try { await pending.client.disconnect() } catch { } }
            const { Api } = lib()
            const c = await makeClient('')
            let r
            for (let i = 0; i < 2; i++) {
                try {
                    r = await c.invoke(new Api.auth.SendCode({ phoneNumber: phone, apiId: k.apiId, apiHash: k.apiHash, settings: new Api.CodeSettings({}) }))
                    break
                } catch (e) { if (e && e.errorMessage === 'AUTH_RESTART' && i === 0) continue; throw e }
            }
            if (r.className === 'auth.SentCodeSuccess') throw new Error('logged in right after sending the code')
            if (r.className !== 'auth.SentCode') throw new Error('Telegram answered: ' + r.className)
            pending = { client: c, phone, phoneCodeHash: r.phoneCodeHash }
            return describe(r)
        },

        // يطلب من تيليجرام طريقة تانية لإرسال الكود (غالبا SMS)
        async resend() {
            if (!pending) throw new Error('no pending login')
            const { Api } = lib()
            const r = await pending.client.invoke(new Api.auth.ResendCode({ phoneNumber: pending.phone, phoneCodeHash: pending.phoneCodeHash }))
            if (r.className !== 'auth.SentCode') throw new Error('Telegram answered: ' + r.className)
            pending.phoneCodeHash = r.phoneCodeHash
            return describe(r)
        },

        // returns 'ok' | 'password'
        async submitCode(code) {
            if (!pending) throw new Error('no pending login')
            const { Api } = lib()
            try {
                await pending.client.invoke(new Api.auth.SignIn({ phoneNumber: pending.phone, phoneCodeHash: pending.phoneCodeHash, phoneCode: code }))
            } catch (e) {
                if (e && e.errorMessage === 'SESSION_PASSWORD_NEEDED') return 'password'
                throw e
            }
            await finish(pending.client)
            return 'ok'
        },

        async submitPassword(pw) {
            if (!pending) throw new Error('no pending login')
            const k = creds()
            await pending.client.signInWithPassword({ apiId: k.apiId, apiHash: k.apiHash }, { password: async () => pw, onError: async e => { throw e } })
            await finish(pending.client)
            return 'ok'
        },

        // دخول بكود لينك (QR): أسرع وأضمن من كود الرسالة، خصوصا من سيرفرات الاستضافة
        // onUrl بتتنادى بلينك جديد كل شوية لحد ما تدخل
        async startQr(onUrl) {
            if (client) throw new Error('already linked')
            if (qrCtl) throw new Error('qr already running')
            const k = creds()
            if (!k.apiId || !k.apiHash) throw new Error('no api credentials')
            const c = await makeClient('')
            const ctl = new AbortController()
            qrCtl = { client: c, ctl }
            let pwNeeded = false
            const timer = setTimeout(() => { try { ctl.abort() } catch { } }, QR_MAX_MS)
            try {
                await c.signInUserWithQrCode({ apiId: k.apiId, apiHash: k.apiHash }, {
                    onError: async (err) => {
                        console.error('qr error:', err && (err.errorMessage || err.message))
                        return false // false = نكمل
                    },
                    qrCode: async (code) => {
                        const url = 'tg://login?token=' + Buffer.from(code.token).toString('base64url')
                        try { await onUrl(url) } catch (e) { console.error('qr send:', e.message) }
                    },
                    password: async () => { pwNeeded = true; throw new Error('SESSION_PASSWORD_NEEDED') },
                    abortSignal: ctl.signal,
                })
                await finish(c)
                return 'ok'
            } catch (e) {
                const em = (e && (e.errorMessage || e.message)) || ''
                if (pwNeeded || /SESSION_PASSWORD_NEEDED/.test(em)) {
                    pending = { client: c, mode: 'qr' }
                    return 'password'
                }
                if ((e && e.name === 'AbortError') || /abort/i.test(em)) return 'cancelled'
                try { await c.disconnect() } catch { }
                throw e
            } finally {
                clearTimeout(timer)
                qrCtl = null
            }
        },

        cancelQr() {
            if (!qrCtl) return false
            try { qrCtl.ctl.abort() } catch { }
            try { qrCtl.client.disconnect() } catch { }
            return true
        },

        async resolveUser(ref) {
            if (!client) throw new Error('not linked')
            const e = await client.getEntity(/^-?\d+$/.test(ref) ? Number(ref) : ref)
            return String(e.id)
        },
        async send(chatId, text) { return client.sendMessage(peers.get(String(chatId)) || chatId, { message: text }) },
        async del(chatId, msgId) { return client.deleteMessages(peers.get(String(chatId)) || chatId, [msgId], { revoke: true }) },

        async unlink() {
            try { if (client) { const { Api } = lib(); await client.invoke(new Api.auth.LogOut()) } } catch { }
            try { if (client) await client.disconnect() } catch { }
            if (pending && pending.client) { try { await pending.client.disconnect() } catch { } }
            this.cancelQr()
            client = null; me = null; pending = null; peers.clear()
            write({ session: '' })
        },
    }
}

module.exports = { create }
