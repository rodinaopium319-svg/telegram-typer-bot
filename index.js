/**
 * تيليجرام تايبر (متعدد المستخدمين)
 * كل واحد بيربط حسابه الشخصي في تيليجرام، بيرفع سكربتاته، بيحدد كلمة سرية وسرعة،
 * والبوت بيبعت الجمل من حسابه لما يكتب الكلمة السرية.
 */
require('dotenv').config()
const http = require('http')

// حماية الرام: الاستضافة بترجع تشغله تاني لوحده
const MAX_RSS = Number(process.env.MAX_RSS_MB) || 420
setInterval(() => {
    const used = process.memoryUsage().rss / 1024 / 1024
    if (used > MAX_RSS) {
        console.log(`⚠️ الرام عالية (${Math.round(used)}MB > ${MAX_RSS}MB)، إعادة تشغيل...`)
        process.exit(1)
    }
}, 30_000)

const token = process.env.TELEGRAM_BOT_TOKEN
if (!token) {
    console.error('❌ لازم TELEGRAM_BOT_TOKEN في .env أو متغيرات الاستضافة')
    process.exit(1)
}

// سيرفر صحة صغير: بيخلي استضافة زي Render شايفة الخدمة صاحية
const port = process.env.PORT
if (port) {
    http.createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('ok ' + new Date().toISOString())
    }).listen(port, () => console.log('🩺 health on ' + port))
}

const botcfg = require('./lib/botcfg')
const { createEngine } = require('./lib/sentences')
const createAccount = require('./lib/account').create
const maxAccounts = Number(process.env.MAX_ACCOUNTS) || 5
const mgr = require('./lib/manager').create({
    botcfg, createAccount, createEngine, maxAccounts,
    adminEnv: process.env.TELEGRAM_ADMIN_ID || null,
})

const claimCode = process.env.TELEGRAM_CLAIM_CODE || require('crypto').randomBytes(4).toString('hex')

// الترتيب مهم: نرجّع الإعدادات من الداتابيز الأول، وبعدها نشغّل البوت ونتصل بالحساب
;(async () => {
    try {
        const restored = await require('./lib/mirror').restoreAll()
        if (restored) console.log(`♻️ رجعت ${restored} ملف إعدادات من الداتابيز`)
    } catch (e) { console.error('restore failed:', e && e.message) }
    if (!mgr.owner()) console.log(`🔑 أول مرة: ابعت للبوت: /start ${claimCode}`)
    require('./lib/telegram').create({ token, mgr, claimCode }).start()
    const linked = await mgr.init()
    console.log(linked ? `✅ ${linked} حساب تيليجرام متصل` : '📱 مفيش حسابات مربوطة. من البوت: /api ثم /qr أو /login')
})()

process.on('uncaughtException', e => console.error('Uncaught Exception:', e))
process.on('unhandledRejection', e => console.error('Unhandled Rejection:', e))
