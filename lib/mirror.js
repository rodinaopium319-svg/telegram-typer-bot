// مرايا الإعدادات على الداتابيز: أي ملف json بيتحفظ على الديسك وبيتبعت للداتابيز كمان،
// وعند التشغيل بنرجّع الملفات من الداتابيز قبل ما البوت يقرأها.
const fs = require('fs')
const path = require('path')
const store = require('./store')
const { DATA } = require('./paths')

function keyFor(file) { return 'f:' + path.relative(DATA, file).split(path.sep).join('/') }

function save(file, obj) {
    if (!store.enabled()) return
    store.set(keyFor(file), obj).catch(() => { })
}

async function restoreAll() {
    if (!store.enabled()) return 0
    const ks = await store.keys('f:')
    let n = 0
    for (const k of ks) {
        const rel = k.slice(2)
        const file = path.join(DATA, rel)
        try {
            const v = await store.get(k)
            if (v === null || v === undefined) continue
            fs.mkdirSync(path.dirname(file), { recursive: true })
            fs.writeFileSync(file, JSON.stringify(v, null, 2), { mode: 0o600 })
            n++
        } catch (e) { console.error('restore failed', rel, e && e.message) }
    }
    return n
}

module.exports = { save, restoreAll }
