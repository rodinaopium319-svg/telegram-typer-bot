// تخزين دائم للجلسات: Postgres لو فيه DATABASE_URL، وإلا ملفات على الديسك.
// على استضافة بديسك مؤقت (زي Render المجاني) الداتابيز هي اللي بتخلي الجلسة تفضل بعد أي إعادة تشغيل.
const fs = require('fs')
const path = require('path')
const { DATA } = require('./paths')

let pool = null
let ready = false

function enabled() { return !!process.env.DATABASE_URL }

function init() {
    if (!enabled() || pool) return
    try {
        const { Pool } = require('pg')
        pool = new Pool({
            connectionString: process.env.DATABASE_URL,
            ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL) ? undefined : { rejectUnauthorized: false },
            max: 2,
            idleTimeoutMillis: 10_000,
        })
        pool.on('error', e => console.error('store pool error:', e.message))
    } catch (e) { console.error('store init failed:', e.message) }
}

async function ensure() {
    init()
    if (!pool || ready) return
    await pool.query('CREATE TABLE IF NOT EXISTS typer_state (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())')
    ready = true
}

function fileFor(key) { return path.join(DATA, 'store', key.replace(/[^a-zA-Z0-9_.-]/g, '_') + '.json') }

async function get(key) {
    if (enabled()) {
        try {
            await ensure()
            const r = await pool.query('SELECT value FROM typer_state WHERE key = $1', [key])
            if (r.rows.length) return r.rows[0].value
        } catch (e) { console.error('store get failed:', e.message) }
    }
    try { return JSON.parse(fs.readFileSync(fileFor(key), 'utf8')) } catch { return null }
}

async function set(key, value) {
    // نسخة محلية دايما (بتشتغل كاش وبتغطي لو الداتابيز وقعت)
    try {
        const f = fileFor(key)
        fs.mkdirSync(path.dirname(f), { recursive: true })
        fs.writeFileSync(f, JSON.stringify(value), { mode: 0o600 })
    } catch (e) { console.error('store file write failed:', e.message) }
    if (!enabled()) return
    try {
        await ensure()
        await pool.query(
            'INSERT INTO typer_state (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = now()',
            [key, JSON.stringify(value)],
        )
    } catch (e) { console.error('store set failed:', e.message) }
}

async function keys(prefix = '') {
    if (!enabled()) return []
    try {
        await ensure()
        const r = await pool.query('SELECT key FROM typer_state WHERE key LIKE $1', [prefix + '%'])
        return r.rows.map(x => x.key)
    } catch (e) { console.error('store keys failed:', e.message); return [] }
}

module.exports = { get, set, keys, enabled }
