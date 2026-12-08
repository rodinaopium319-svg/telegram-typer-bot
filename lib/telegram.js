// التحكم من بوت تيليجرام: رفع ملفات txt، كلمة سرية، سرعة، ربط حساب تيليجرام
const { parseSentences, MIN_SPEED, MAX_LINES, MAX_TOTAL_LINES } = require('./sentences')
const botcfg = require('./botcfg')

const API = process.env.TELEGRAM_API || 'https://api.telegram.org'
const MAX_FILE = 5_000_000

const HELP = `تيليجرام أوتو تايبر
بيبعت جمل جملة جملة من حسابك في تيليجرام لما تكتب الكلمة السرية في أي شات.
ابعت ملف txt (جملة في كل سطر) وهيتضاف كملف جمل.
حد الملف: 20,000 سطر و5 ميجا. حد الحساب كله: 200,000 سطر.

ربط الحساب:
/api 1234567 abcdef...  (للمالك بس، ولو api_id/api_hash متظبطين على السيرفر مش هتحتاجه)
/login +201012345678  يطلب كود تسجيل الدخول
/qr  لو الكود مجاش أو اتلغى: لينك دخول تفتحه من موبايلك (أضمن من الكود)
/resend  لو الكود مجاش: طريقة إرسال تانية (SMS مثلا)
/code 1x2x3x4x5  اكتب الكود وبين كل رقم حرف (لو كتبته عادي تيليجرام بيلغيه)
/password كلمة_السر  لو عندك تحقق بخطوتين
/unlink  إلغاء الربط

/status الحالة
/files قايمة الملفات
/delete 2 امسح ملف رقم 2
/secret كلمة غيّر الكلمة السرية
/speed 1500 السرعة بالمللي ثانية (من 10 مللي ثانية وطالع، وتيليجرام ممكن يعمل FloodWait لو سريع أوي)
/suffix نص إضافة في آخر كل جملة (/suffix - لمسحها)
/repeat on أو off إعادة الملف من الأول
/owner @username أو رقم الحساب: حد تاني يقدر يشغّل الكلمة (/owner - لمسحه)
/stop وقف كل الشاتات

للمالك بس: /invite كود دعوة أدمن جديد، /addadmin رقم، /removeadmin رقم، /admins`

const TYPES = {
    App: 'جوه تطبيق تيليجرام في شات "Telegram" الرسمي (أو إشعار على أجهزتك المسجلة)',
    Sms: 'برسالة SMS على الرقم',
    Call: 'بمكالمة صوتية تقرأ الكود',
    FlashCall: 'بمكالمة سريعة (آخر أرقام رقم المتصل هو الكود)',
    MissedCall: 'بمكالمة فايتة (آخر أرقام رقم المتصل هو الكود)',
    EmailCode: 'على الإيميل المربوط بحسابك',
    SetUpEmailRequired: null,
}
function deliveryText(d) {
    d = d || {}
    if (d.type === 'SetUpEmailRequired') {
        return 'تيليجرام مش هيبعت كود عادي لحسابك: بيطلب تربط إيميل للدخول الأول (من إعدادات تيليجرام في موبايلك). اربطه وبعدها جرب /login تاني.'
    }
    const how = TYPES[d.type] || d.type || 'بطريقة غير معروفة'
    let t = `تيليجرام قال إنه بعت الكود ${how}.`
    if (d.length) t += ` (${d.length} أرقام)`
    t += '\nاكتبه هنا كده: /code 1x2x3x4x5 (حرف بين كل رقمين، لو كتبته عادي تيليجرام هيلغيه).'
    if (d.next) t += `\nلو مجاش خلال دقيقة: /resend (هيجرب ${TYPES[d.next] ? TYPES[d.next] : d.next}).`
    return t
}

function digits(s) { return String(s || '').replace(/[^0-9]/g, '') }

function create({ token, mgr, claimCode }) {
    let offset = 0
    let stopped = false
    const call = async (method, params = {}) => {
        const r = await fetch(`${API}/bot${token}/${method}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(params),
        })
        const j = await r.json().catch(() => ({}))
        if (!j.ok) throw new Error(`telegram ${method}: ${j.description || r.status}`)
        return j.result
    }
    const send = (chat, text) => call('sendMessage', { chat_id: chat, text, disable_web_page_preview: true }).catch(e => console.error(e.message))


    // أول ما حد يربط حسابه والبوت لسه من غير مالك: صاحب الحساب يبقى المالك
    function bindOwner(ctx) {
        try {
            if (mgr.owner()) return
            const me = ctx.account.me()
            if (me && me.id) { botcfg.write({ telegramAdmin: String(me.id) }); console.log('owner bound to', me.id) }
        } catch { }
    }

    // منيو مزخرف + كيبورد أزرار (شكل بس، كل زرار بينفذ نفس الأمر الموجود)
    function cardLines(from) {
        const tz = process.env.BOT_TZ || 'Africa/Cairo'
        const d = new Date()
        const time = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(d)
        const date = new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric' }).format(d)
        const name = [from.first_name, from.last_name].filter(Boolean).join(' ') || '-'
        return [
            '<b>❖ بطاقة المستخدم ❖</b>',
            `🆔 الايدي: <code>${from.id}</code>`,
            `👤 الاسم: ${name}`,
            `🕐 الوقت: ${time}`,
            `📅 التاريخ: ${date}`,
            '🛠️ المطور: <b>AbDo iL PoLiCe</b>',
        ].join('\n')
    }

    function menuText(ctx, from) {
        const st = ctx.engine.getConfig()
        return [
            '👑 <b>BoT AbDo iL PoLiCe</b> 👑',
            '━━━━━━━━━━━━━━━━',
            '⚡ تيليجرام تايبر — حسابك يبعت سكربتاتك لوحده',
            '',
            '• 🗂️ ارفع ملف txt (جملة في كل سطر)',
            '• 🔑 الكلمة السرية تشغّل وتوقف',
            `• ⚡ السرعة الحالية: ${st.speedMs} مللي ثانية`,
            `• 🔐 كلمتك السرية: ${st.secret}`,
            '• 📱 تربط حسابك بكود لينك آمن (/qr)',
            '• 👥 تدعي أصحابك، كل واحد بحسابه وملفاته',
            '',
            cardLines(from),
        ].join('\n')
    }

    // دليل كامل: كل الأوامر في مكان واحد، بنفس ستايل المنيو
    function guideText(ctx) {
        const st = ctx.engine.getConfig()
        return [
            '📜 <b>دليل كل الأوامر</b> 📜',
            '━━━━━━━━━━━━━━━━',
            '<b>📱 ربط الحساب</b>',
            '/api api_id api_hash — بيانات my.telegram.org (الرسالة بتتمسح لوحدها)',
            '/login +201012345678 — يطلب كود الدخول',
            '/qr — لينك دخول تفتحه من موبايلك (أضمن من الكود)',
            '/resend — طريقة إرسال تانية للكود (SMS مثلا)',
            '/code 1x2x3x4x5 — الكود وبين كل رقم حرف',
            '/password كلمة_السر — لو عندك تحقق بخطوتين',
            '/unlink — إلغاء ربط الحساب',
            '━━━━━━━━━━━━━━━━',
            '<b>🗂️ السكربتات</b>',
            'ابعت ملف txt (جملة في كل سطر) — بيتضاف كملف سكربت (حد الملف 20,000 سطر)',
            '/files — قايمة ملفاتك',
            '/delete 2 — امسح ملف رقم 2',
            '/مسح_الكل أو /deleteall — مسح كل الملفات (بيسأل تأكيد الأول)',
            '━━━━━━━━━━━━━━━━',
            '<b>⚙️ التحكم</b>',
            `/secret كلمة — الكلمة السرية (الحالية: ${st.secret})`,
            '🔑 الكلمة السرية: أول مرة تشغّل، تاني مرة توقف مؤقت وتحتفظ بمكانها، تالت مرة تكمل من نفس السطر',
            `/speed 1500 — السرعة بالمللي ثانية (من 10 وطالع، الحالية ${st.speedMs})`,
            '/suffix نص — إضافة في آخر كل جملة، و{الاسم} بيتحول لاسم اللي بتتكلمه (/suffix - لمسحها)',
            '📣 المنشن: اكتبه جوه السطر نفسه بشكل @username حقيقي، أو خليه يتزود على كل سطر بـ /suffix @username 🔥 يا {الاسم} (/suffix - بيمسحها)',
            '/repeat on أو off — إعادة الملف من الأول',
            '/owner @username أو رقم — حد تاني يقدر يشغّل الكلمة',
            '/ربط رقم الملف — داخل أي شات: تخلي الشات ده يمشي على الملف ده (من غير رقم: الحالة، /ربط - يلغي الربط)',
            '/stop — وقف كامل: يوقف كل الشاتات ويرجّع كل الملفات من الأول',
            '━━━━━━━━━━━━━━━━',
            '<b>👑 للمالك بس</b>',
            '/invite — كود دعوة أدمن جديد (24 ساعة)',
            '/addadmin رقم — تضيف أدمن',
            '/removeadmin رقم — تشيل أدمن',
            '/admins — قايمة الأدمنز',
            '━━━━━━━━━━━━━━━━',
            '/start أو /help — المنيو المزخرف',
        ].join('\n')
    }

    function sendGuide(ctx, chat) {
        return call('sendMessage', { chat_id: chat, text: guideText(ctx), parse_mode: 'HTML', disable_web_page_preview: true })
            .catch(e => console.error('guide send:', e.message))
    }

    // مسح كل الملفات: سؤال تأكيد بأزرار، مفيش مسح غير بعد ما يدوس أيوه
    function askWipe(ctx, chat) {
        const st = ctx.engine.getConfig()
        if (!st.files.length) return send(chat, 'مفيش ملفات أصلاً.')
        return call('sendMessage', {
            chat_id: chat,
            text: `⚠️ متأكد؟ هتمسح كل ملفاتك (${st.files.length} ملف). مفيش رجوع بعد كده.`,
            reply_markup: { inline_keyboard: [[{ text: '✅ أيوه امسح الكل', callback_data: 'c:wipeok' }], [{ text: '❌ إلغاء', callback_data: 'c:wipecancel' }]] },
        }).catch(e => console.error('wipe ask:', e.message))
    }

    const MENU_KEYS = { inline_keyboard: [
        [{ text: '📱 ربط الحساب', callback_data: 'c:qr' }, { text: '🗂️ ملفاتي', callback_data: 'c:files' }],
        [{ text: '⚡ السرعة', callback_data: 'c:speed' }, { text: '🔑 الكلمة السرية', callback_data: 'c:secret' }],
        [{ text: '📊 الحالة', callback_data: 'c:status' }, { text: '👥 دعوة صاحبك', callback_data: 'c:invite' }],
        [{ text: '🗑️ إلغاء الربط', callback_data: 'c:unlink' }, { text: '🛑 وقف الكل', callback_data: 'c:stop' }],
    ] }

    async function sendMenu(ctx, chat, from) {
        return call('sendMessage', { chat_id: chat, text: menuText(ctx, from), parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: MENU_KEYS })
            .catch(e => console.error('menu send:', e.message))
    }

    function status(ctx) {
        const { account } = ctx
        const st = ctx.engine.getConfig()
        const me = account.me()
        const lines = [
            account.isLinked() ? `✅ مربوط بحساب ${me.username ? '@' + me.username : (me.firstName || me.id)}`
                : (account.hasPending() ? '⏳ مستني الكود (/code) أو كلمة سر التحقق (/password)'
                    : (account.hasCreds() ? '📱 الحساب مش مربوط. استخدم /login +رقمك' : '📱 الحساب مش مربوط. ابدأ بـ /api')),
            `الكلمة السرية: ${st.secret}`,
            `السرعة: ${st.speedMs} مللي ثانية`,
            `الإضافة: ${st.suffix || 'مفيش'}`,
            `الإعادة: ${st.repeat ? 'شغالة' : 'مقفولة'}`,
            `المالك الإضافي: ${ctx.cfg.read().ownerId || 'مفيش (حسابك انت بس)'}`,
            `ملفات الجمل: ${st.files.length}`,
            `شغال في ${st.running.length} شات`,
        ]
        return lines.join('\n')
    }

    function filesText(ctx) {
        const st = ctx.engine.getConfig()
        if (!st.files.length) return 'مفيش ملفات. ابعت ملف txt.'
        return st.files.map((f, i) => `${i + 1}. ${f.name} (${f.sentences.length} جملة${f.busy ? '، مستخدم في ' + f.busy + ' شات' : ''})`).join('\n')
    }

    async function onDocument(ctx, chat, doc) {
        const name = String(doc.file_name || 'ملف')
        if (!/\.txt$/i.test(name) && doc.mime_type !== 'text/plain') return send(chat, 'ابعت ملف بصيغة txt بس.')
        if (doc.file_size && doc.file_size > MAX_FILE) return send(chat, 'الملف كبير (الحد 5 ميجا).')
        const f = await call('getFile', { file_id: doc.file_id })
        const r = await fetch(`${API}/file/bot${token}/${f.file_path}`)
        if (!r.ok) return send(chat, 'معرفتش أنزل الملف، جرب تاني.')
        const text = (await r.text()).replace(/^\uFEFF/, '')
        const rawCount = text.split(/\r?\n/).filter(l => l.trim()).length
        const list = parseSentences(text)
        if (!list.length) return send(chat, 'الملف فاضي.')
        const title = name.replace(/\.txt$/i, '').slice(0, 60)
        const st = ctx.engine.getConfig()
        const files = st.files.map(x => ({ name: x.name, sentences: x.sentences }))
        const at = files.findIndex(x => x.name === title)
        if (at >= 0) files[at] = { name: title, sentences: list }
        else files.push({ name: title, sentences: list })
        if (files.length > 50) return send(chat, 'الحد الأقصى 50 ملف.')
        const total = files.reduce((n, f) => n + f.sentences.length, 0)
        if (total > MAX_TOTAL_LINES) return send(chat, `الملف مش هيتضاف: مجموع سطور حسابك هيبقى ${total}، والحد ${MAX_TOTAL_LINES} سطر للحساب كله. امسح ملف قديم الأول بـ /delete.`)
        ctx.engine.update({ files })
        const note = rawCount > MAX_LINES ? `\n(الملف فيه ${rawCount} سطر، والحد ${MAX_LINES} سطر للملف الواحد، فاتاخد أول ${MAX_LINES}.)` : ''
        return send(chat, `${at >= 0 ? 'اتحدّث' : 'اتضاف'} الملف "${title}" (${list.length} جملة).${note}\n${filesText(ctx)}`)
    }

    async function onCommand(ctx, chat, text, msg) {
        const { account } = ctx
        const isOwner = String(msg.from.id) === mgr.owner()
        const m = text.match(/^\/([^\s@]+)(?:@\S+)?\s*([\s\S]*)$/)
        const cmd = m[1].toLowerCase()
        const arg = m[2].trim()
        switch (cmd) {
            case 'start': case 'help': case 'اوامر': return sendMenu(ctx, chat, msg.from)
            case 'دليل': case 'all': case 'guide': return sendGuide(ctx, chat)
            case 'مسح_الكل': case 'مسح_كل': case 'deleteall': return askWipe(ctx, chat)
            case 'status': return send(chat, status(ctx))
            case 'files': return send(chat, filesText(ctx))
            case 'api': {
                const m2 = arg.match(/^(\d{3,10})\s+([0-9a-fA-F]{32})$/)
                if (msg && msg.message_id) call('deleteMessage', { chat_id: chat, message_id: msg.message_id }).catch(() => { })
                if (!m2) return send(chat, 'اكتب: /api api_id api_hash (الـ hash 32 حرف). الرسالة بتتمسح بعد ما أقراها.')
                // قيم المثال اللي في الشرح مش قيم حقيقية
                if (m2[1] === '12345678' || m2[2].toLowerCase() === '0123456789abcdef0123456789abcdef') {
                    return send(chat, '⚠️ دي قيم المثال مش قيمك. هات api_id و api_hash من my.telegram.org (API development tools) وابعتهم تاني.')
                }
                account.setCreds(m2[1], m2[2], isOwner)
                await send(chat, (isOwner ? 'اتحفظ للكل ✅ ' : 'اتحفظ ليك ✅ ') + '(مسحت رسالتك).')
                // لو فيه جلسة محفوظة في الداتابيز: نتصل بيها على طول من غير كود جديد
                if (account.hasSession()) {
                    await send(chat, '⏳ بحاول أرجع أربط حسابك بالجلسة المحفوظة...')
                    const ok = await account.init()
                    const uname = ok && account.me() && account.me().username
                    return send(chat, ok
                        ? `✅ الحساب رجع متصل من غير كود جديد${uname ? ' (@' + uname + ')' : ''}. اكتب الكلمة السرية في أي شات وهيبعت.`
                        : 'الجلسة موجودة بس مش اتصلت. جرب /qr أو /login +رقمك.')
                }
                return send(chat, 'كمل بـ /login +201012345678 أو /qr')
            }
            case 'login': {
                const phone = '+' + digits(arg)
                if (phone.length < 9) return send(chat, 'اكتب الرقم بكود الدولة، مثال: /login +201012345678')
                if (!account.hasCreds()) return send(chat, 'api_id و api_hash مش متظبطين على السيرفر. لازم يتحددوا في إعدادات الاستضافة.')
                if (account.isLinked()) return send(chat, 'الحساب مربوط بالفعل. استخدم /unlink لو عايز تغيره.')
                if (!mgr.canLink(ctx.id)) return send(chat, `وصلنا الحد الأقصى (${mgr.maxAccounts} حسابات مربوطة). لازم حد يفصل حسابه الأول.`)
                try {
                    return send(chat, deliveryText(await account.sendCode(phone)))
                } catch (e) { return send(chat, 'فشل طلب الكود: ' + (e.errorMessage || e.message) + '\nجرب /qr بدل الكود.') }
            }
            case 'resend': {
                if (!account.hasPending()) return send(chat, 'ابدأ بـ /login +رقمك الأول.')
                try { return send(chat, deliveryText(await account.resend())) }
                catch (e) { return send(chat, 'مقدرتش أطلب طريقة تانية: ' + (e.errorMessage || e.message)) }
            }
            case 'qr': {
                if (!account.hasCreds()) return send(chat, 'api_id و api_hash مش متظبطين على السيرفر. لازم يتحددوا في إعدادات الاستضافة.')
                if (account.isLinked()) return send(chat, 'الحساب مربوط بالفعل. استخدم /unlink لو عايز تغيره.')
                if (!mgr.canLink(ctx.id)) return send(chat, `وصلنا الحد الأقصى (${mgr.maxAccounts} حسابات مربوطة).`)
                let mid = 0
                const onUrl = async (url) => {
                    const text = 'افتح اللينك ده من موبايلك (دوس عليه) وهيسألك توافق على الدخول، اضغط موافق 👇\n' + url +
                        '\n\nاللينك بيتجدد كل نص دقيقة تقريبا. لو خلص من غير ما توافق، ابعت /qr تاني.'
                    try {
                        if (!mid) { const r = await call('sendMessage', { chat_id: chat, text, disable_web_page_preview: true }); mid = (r && r.message_id) || 0 }
                        else await call('editMessageText', { chat_id: chat, message_id: mid, text, disable_web_page_preview: true })
                    } catch (e) { console.error('qr send:', e.message) }
                }
                ;(async () => {
                    try {
                        const r = await account.startQr(onUrl)
                        if (r === 'ok') { bindOwner(ctx); return send(chat, `اتربط ✅ ${account.me() && account.me().username ? '@' + account.me().username : ''}\nاكتب الكلمة السرية في أي شات من حسابك.`) }
                        if (r === 'password') return send(chat, 'الحساب عليه تحقق بخطوتين. ابعت: /password كلمة_السر (هتتمسح الرسالة).')
                        if (r === 'cancelled') return send(chat, 'اللينك خلص وقته أو اتلغى. ابعت /qr تاني.')
                    } catch (e) { send(chat, 'فشل: ' + (e.errorMessage || e.message)) }
                })()
                return send(chat, '⏳ بجهز لينك الدخول... استنى ثانية.')
            }
            case 'qrcancel': {
                return send(chat, account.cancelQr() ? 'اتلغى لينك الدخول.' : 'مفيش لينك دخول شغال.')
            }
            case 'code': {
                if (msg && msg.message_id) call('deleteMessage', { chat_id: chat, message_id: msg.message_id }).catch(() => { })
                const code = digits(arg)
                if (code.length < 5) return send(chat, 'اكتب الكود وبين كل رقم حرف، مثال: /code 1x2x3x4x5')
                if (!account.hasPending()) return send(chat, 'ابدأ بـ /login +رقمك الأول.')
                try {
                    const r = await account.submitCode(code)
                    if (r === 'password') return send(chat, 'حسابك عليه تحقق بخطوتين. ابعت: /password كلمة_السر (هتتمسح الرسالة).')
                    bindOwner(ctx)
                    return send(chat, `اتربط ✅ ${account.me().username ? '@' + account.me().username : ''}\nاكتب الكلمة السرية في أي شات من حسابك.`)
                } catch (e) {
                    const em = e.errorMessage || e.message
                    if (/PHONE_CODE_(EXPIRED|INVALID)/.test(em)) return send(chat, 'الكود غلط أو اتلغى (تيليجرام بيلغي الكود لو اتكتب عادي). اطلب كود جديد بـ /login واكتبه بحرف بين كل رقم.')
                    return send(chat, 'فشل: ' + em)
                }
            }
            case 'password': {
                if (msg && msg.message_id) call('deleteMessage', { chat_id: chat, message_id: msg.message_id }).catch(() => { })
                if (!arg) return send(chat, 'اكتب: /password كلمة_السر')
                if (!account.hasPending()) return send(chat, 'ابدأ بـ /login +رقمك الأول.')
                try {
                    await account.submitPassword(arg)
                    return send(chat, 'اتربط ✅ ومسحت رسالة كلمة السر.')
                } catch (e) { return send(chat, 'فشل: ' + (e.errorMessage || e.message)) }
            }
            case 'unlink': {
                ctx.engine.stopAll()
                await account.unlink()
                return send(chat, 'اتلغى الربط وخرجت الجلسة. تقدر تربط حساب جديد بـ /login.')
            }
            case 'delete': {
                const n = parseInt(arg, 10)
                const st = ctx.engine.getConfig()
                if (!(n >= 1 && n <= st.files.length)) return send(chat, 'اكتب رقم الملف من /files، مثال: /delete 2')
                const files = st.files.filter((_, i) => i !== n - 1).map(x => ({ name: x.name, sentences: x.sentences }))
                ctx.engine.update({ files })
                return send(chat, 'اتمسح.\n' + filesText(ctx))
            }
            case 'secret': {
                if (!arg) return send(chat, 'اكتب الكلمة، مثال: /secret شر')
                ctx.engine.update({ secret: arg })
                return send(chat, `الكلمة السرية بقت: ${arg}`)
            }
            case 'speed': {
                const n = Number(arg)
                if (!Number.isFinite(n)) return send(chat, 'اكتب رقم بالمللي ثانية، مثال: /speed 1500')
                const st = ctx.engine.update({ speedMs: n })
                return send(chat, `السرعة: ${st.speedMs} مللي ثانية` + (st.speedMs !== Math.round(n) ? ` (الحد الأدنى ${MIN_SPEED})` : ''))
            }
            case 'suffix': {
                if (!arg) return send(chat, 'اكتب النص، مثال: /suffix @201012345678 أو /suffix - لمسحه')
                const val = arg === '-' ? '' : arg
                ctx.engine.update({ suffix: val })
                return send(chat, val ? `الإضافة: ${val}` : 'اتمسحت الإضافة.')
            }
            case 'repeat': {
                const on = /^(on|1|شغال|اه|نعم)$/i.test(arg)
                const off = /^(off|0|لا|مقفول)$/i.test(arg)
                if (!on && !off) return send(chat, 'اكتب /repeat on أو /repeat off')
                ctx.engine.update({ repeat: on })
                return send(chat, on ? 'الإعادة شغالة.' : 'الإعادة مقفولة.')
            }
            case 'owner': {
                if (arg === '-' || !arg) { ctx.cfg.write({ ownerId: '' }); return send(chat, 'اتمسح المالك الإضافي (حسابك انت بس).') }
                if (!account.isLinked()) return send(chat, 'اربط الحساب الأول.')
                try {
                    const id = await account.resolveUser(arg.replace(/^@/, ''))
                    ctx.cfg.write({ ownerId: id })
                    return send(chat, `المالك الإضافي: ${id}`)
                } catch (e) { return send(chat, 'معرفتش الحساب ده: ' + (e.errorMessage || e.message)) }
            }
            case 'invite': {
                if (!isOwner) return send(chat, 'الأمر ده للمالك بس.')
                return send(chat, `كود الدعوة (مرة واحدة، 24 ساعة): ${mgr.makeInvite()}\nالشخص يبعت للبوت: /start الكود`)
            }
            case 'addadmin': {
                if (!isOwner) return send(chat, 'الأمر ده للمالك بس.')
                const id = digits(arg)
                if (!id) return send(chat, 'اكتب رقم حساب تيليجرام، مثال: /addadmin 123456789')
                return send(chat, mgr.addAdmin(id) ? `اتضاف أدمن: ${id}` : 'هو أدمن بالفعل.')
            }
            case 'removeadmin': {
                if (!isOwner) return send(chat, 'الأمر ده للمالك بس.')
                const id = digits(arg)
                return send(chat, (id && await mgr.removeAdmin(id)) ? `اتشال ${id} وفصلت حسابه ومسحت ملفاته.` : 'مش لاقي الأدمن ده (المالك مينفعش يتشال).')
            }
            case 'admins': {
                if (!isOwner) return send(chat, 'الأمر ده للمالك بس.')
                const lines = mgr.admins().map(id => {
                    const c = mgr.ctx(id)
                    return `${id}${id === mgr.owner() ? ' (المالك)' : ''}: ${c.account.isLinked() ? 'مربوط' : 'مش مربوط'}`
                })
                return send(chat, lines.join('\n') + `\nالحسابات المربوطة: ${mgr.usedSlots('-')} من ${mgr.maxAccounts}`)
            }
            case 'stop': ctx.engine.stopAll(); return send(chat, 'اتوقفت كل الشاتات.')
            default: return send(chat, 'أمر مش معروف. اكتب /help')
        }
    }

    async function onUpdate(u) {
        if (u.callback_query) return onCallback(u.callback_query)
        const msg = u.message
        if (!msg || !msg.from || msg.chat.type !== 'private') return
        const chat = msg.chat.id
        const text = (msg.text || '').trim()
        const uid = String(msg.from.id)
        const m = text.match(/^\/start\s+(\S+)/)
        if (!mgr.owner()) {
            // أول مرة: لازم كود الاستلام
            if (m && claimCode && m[1] === claimCode) {
                botcfg.write({ telegramAdmin: uid })
                return sendMenu(mgr.ctx(uid), chat, msg.from)
            }
            return send(chat, claimCode ? 'ابعت /start وبعده كود الاستلام.' : 'البوت لسه مش متفعل.')
        }
        if (!mgr.isAdmin(uid)) {
            // كود دعوة من المالك، غير كده نتجاهل أي حد
            if (m && mgr.consumeInvite(m[1], uid)) return sendMenu(mgr.ctx(uid), chat, msg.from)
            return
        }
        const ctx = mgr.ctx(uid)
        if (msg.document) return onDocument(ctx, chat, msg.document)
        if (text.startsWith('/')) return onCommand(ctx, chat, text, msg)
    }

    // أزرار المنيو: بتجاوب وبعدها بتنفذ نفس الأمر
    async function onCallback(cq) {
        const chat = cq.message && cq.message.chat && cq.message.chat.id
        const uid = String(cq.from && cq.from.id)
        if (!chat || !mgr.isAdmin(uid)) { return call('answerCallbackQuery', { callback_query_id: cq.id, text: 'مش مسموح' }).catch(() => { }) }
        const ctx = mgr.ctx(uid)
        const key = String(cq.data || '').replace(/^c:/, '')
        call('answerCallbackQuery', { callback_query_id: cq.id }).catch(() => { })
        if (key === 'wipecancel') return send(chat, 'تمام، مفيش حاجة اتمسحت.')
        if (key === 'wipeok') {
            const n = ctx.engine.getConfig().files.length
            ctx.engine.update({ files: [] })
            return send(chat, `اتمسح ${n} ملف. ارفع ملفاتك من أول وجديد.`)
        }
        const map = { qr: 'qr', files: 'files', status: 'status', invite: 'invite', unlink: 'unlink', stop: 'stop', speed: 'speed', secret: 'secret' }
        const cmd = map[key]
        if (!cmd) return
        const fake = { from: cq.from, message_id: cq.message.message_id, chat: { id: chat, type: 'private' } }
        if (cmd === 'speed') return send(chat, 'ابعت: /speed 1500 (الرقم بالمللي ثانية، من 10 وطالع. السرعة العالية أوي بتخلي تيليجرام يعمل FloodWait ويوقف الإرسال شوية)')
        if (cmd === 'secret') return send(chat, 'ابعت: /secret كلمتك السرية')
        return onCommand(ctx, chat, '/' + cmd, fake)
    }

    async function loop() {
        try { await call('deleteWebhook', { drop_pending_updates: false }) } catch (e) { console.error(e.message) }
        while (!stopped) {
            try {
                const ups = await call('getUpdates', { offset, timeout: 30, allowed_updates: ['message', 'callback_query'] })
                for (const u of ups) {
                    offset = u.update_id + 1
                    try { await onUpdate(u) } catch (e) { console.error('telegram update error:', e.message); }
                }
            } catch (e) {
                console.error(e.message)
                await new Promise(r => setTimeout(r, 5000))
            }
        }
    }
    return { start: () => { loop() }, stop: () => { stopped = true }, onUpdate }
}

module.exports = { create }
