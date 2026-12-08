// محرك الجمل لحساب تيليجرام: يبعت الجمل جملة جملة لما المالك يكتب الكلمة السرية
// ملفات متعددة: كل شات يتاخد له ملف مختلف
const fs = require('fs');
const path = require('path');
const mirror = require('./mirror');

const DEFAULTS = {
    files: [],            // [{ name, sentences: [] }]
    secret: 'شر',
    speedMs: 1000,
    repeat: false,
    deleteSecret: true,
    suffix: '',
    bindings: {},         // chatId -> اسم الملف اللي الشات ده بيمشي عليه
};
const MIN_SPEED = 10; // ممكن تنزل لحد 10 مللي ثانية، بس تيليجرام ممكن يعمل FLOOD_WAIT لو بعت بسرعة زيادة
const MAX_SPEED = 600000;
const MAX_LINES = 20000;        // أقصى عدد سطور في الملف الواحد
const MAX_TOTAL_LINES = 200000; // أقصى مجموع سطور لكل حساب (حماية الرام على استضافة مجانية)

function parseSentences(input) {
    const arr = Array.isArray(input) ? input : String(input || '').split(/\r?\n/);
    return arr.map(s => String(s).replace(/\s+$/g, '')).filter(s => s.trim().length > 0).slice(0, MAX_LINES);
}


// محرك لكل أدمن: كل واحد له ملفاته وإعداداته في مجلده
function createEngine(dir) {
    const FILE = path.join(dir, 'sentences.json');
    let cfg = load();
    const runs = new Map(); // chatId -> { file, idx, running, token }
    let lastPick = -1;

    function load() {
        let o = {};
        try { o = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { }
        const c = { ...DEFAULTS, ...o };
        // ترحيل من النسخة القديمة (قايمة جمل واحدة)
        if (!Array.isArray(o.files) && Array.isArray(o.sentences) && o.sentences.length) {
            c.files = [{ name: 'ملف 1', sentences: parseSentences(o.sentences) }];
        }
        delete c.sentences;
        return c;
    }

    function save() {
        fs.mkdirSync(path.dirname(FILE), { recursive: true });
        fs.writeFileSync(FILE, JSON.stringify(cfg, null, 2));
        mirror.save(FILE, cfg);
    }

    function busyCount(i) {
        let n = 0;
        for (const r of runs.values()) if (r.file === i) n++;
        return n;
    }

    function getConfig() {
        return {
            ...cfg,
            files: cfg.files.map((f, i) => ({ ...f, busy: busyCount(i) })),
            running: [...runs.entries()].filter(([, r]) => r.running).map(([id]) => id),
        };
    }

    function update(patch) {
        if (patch.files !== undefined && Array.isArray(patch.files)) {
            const files = patch.files.slice(0, 50).map((f, i) => ({
                name: String(f.name || ('ملف ' + (i + 1))).slice(0, 60),
                sentences: parseSentences(f.sentences !== undefined ? f.sentences : f.text),
            }));
            // لو محتوى الملفات اتغير بس نلغي ربط الشاتات بيها
            if (JSON.stringify(files) !== JSON.stringify(cfg.files)) {
                stopAll(); runs.clear(); lastPick = -1;
                cfg.files = files;
            }
        }
        if (patch.secret !== undefined) {
            const s = String(patch.secret).trim();
            if (s) cfg.secret = s;
        }
        if (patch.speedMs !== undefined) {
            const n = Math.round(Number(patch.speedMs));
            if (Number.isFinite(n)) cfg.speedMs = Math.min(MAX_SPEED, Math.max(MIN_SPEED, n));
        }
        if (patch.repeat !== undefined) cfg.repeat = !!patch.repeat;
        if (patch.suffix !== undefined) cfg.suffix = String(patch.suffix).trim().slice(0, 200);
        if (patch.deleteSecret !== undefined) cfg.deleteSecret = !!patch.deleteSecret;
        // شيل ربط أي شات بملف مش موجود خلاص
        const names = new Set(cfg.files.map(f => f.name));
        for (const k of Object.keys(cfg.bindings || {})) if (!names.has(cfg.bindings[k])) delete cfg.bindings[k];
        save();
        return getConfig();
    }

    // /stop: وقف كامل - بيوقف كل الشاتات ويرجّع كل الملفات من الأول
    function stopAll() {
        for (const r of runs.values()) { r.running = false; r.token++; }
        runs.clear();
        lastPick = -1;
    }

    // أول ملف فاضي (مش مستخدم في شات تاني) وفيه جمل. لو كلهم مستخدمين: الدور بالتناوب.
    function pickFile() {
        const usable = cfg.files.map((f, i) => i).filter(i => cfg.files[i].sentences.length);
        if (!usable.length) return -1;
        const free = usable.filter(i => busyCount(i) === 0);
        if (free.length) { lastPick = free[0]; return free[0]; }
        const next = usable.find(i => i > lastPick) ?? usable[0];
        lastPick = next;
        return next;
    }

    // {الاسم} أو {name} بيتغيروا لاسم اللي بنكلمه في الشات
    function fill(text, name) {
        if (!name) return text;
        return String(text).replace(/\{الاسم\}|\{name\}/g, name);
    }

    async function loop(sock, chatId, run, token) {
        while (run.running && run.token === token) {
            const list = (cfg.files[run.file] || {}).sentences || [];
            if (!list.length) { run.running = false; runs.delete(chatId); break; }
            if (run.idx >= list.length) {
                if (cfg.repeat) run.idx = 0;
                else { run.running = false; runs.delete(chatId); break; } // خلص: الملف يتحرر
            }
            const base = fill(list[run.idx], run.name);
            const suffix = cfg.suffix ? fill(cfg.suffix, run.name) : '';
            const text = suffix ? base + ' ' + suffix : base;
            try {
                await sock.send(chatId, text);
                run.idx++;
            } catch (e) {
                const wait = Number(e && e.seconds) || 0; // FloodWaitError
                console.error('sentences: send failed', e && (e.errorMessage || e.message) || e);
                await new Promise(r => setTimeout(r, wait ? (wait + 1) * 1000 : 5000));
                continue;
            }
            await new Promise(r => setTimeout(r, cfg.speedMs));
        }
    }

    // returns true if the message was the secret word (and was consumed)
    // sock = { send(chatId, text), del(chatId, msgId) }، message = { id, out }
    async function handle(sock, message, rawText, chatId, isAllowed, peerName, notify) {
        if (!isAllowed || !rawText) return false;
        const text = String(rawText).trim();
        const key = String(chatId);
        const say = t => (typeof notify === 'function' ? notify(t) : sock.send(chatId, t));

        // /ربط 2 داخل أي شات: الشات ده يمشي على ملف معين (من غير رقم: يعرض الحالة، /ربط - يلغي)
        const bm = text.match(/^\/(?:ربط|bind)(?:\s+(\S+))?$/i);
        if (bm) {
            if (cfg.deleteSecret && message.out) { try { await sock.del(chatId, message.id); } catch { } }
            const arg = (bm[1] || '').trim();
            const list = cfg.files.map((f, i) => `${i + 1}. ${f.name} (${f.sentences.length} جملة)`).join('\n') || 'مفيش ملفات مرفوعة.';
            const who = peerName || key;
            if (!arg) {
                const cur = cfg.bindings[key];
                await say(`📌 ربط الشات "${who}": ${cur ? 'الملف "' + cur + '"' : 'مفيش ربط (بياخد ملف بالتناوب)'}\n\nملفاتك:\n${list}\n\nللربط: /ربط رقم الملف — للإلغاء: /ربط -`);
                return true;
            }
            if (arg === '-' || arg === '0') {
                delete cfg.bindings[key];
                save();
                await say(`✅ اتلغى ربط الشات "${who}".`);
                return true;
            }
            const n = parseInt(arg, 10);
            if (!(n >= 1 && n <= cfg.files.length)) { await say(`رقم الملف مش موجود.\nملفاتك:\n${list}`); return true; }
            cfg.bindings[key] = cfg.files[n - 1].name;
            save();
            const r0 = runs.get(chatId);
            if (r0 && r0.file !== n - 1) { r0.running = false; r0.token++; runs.delete(chatId); }
            await say(`✅ الشات "${who}" اتربط بالملف "${cfg.files[n - 1].name}". اكتب الكلمة السرية هناك وهيمشي عليه من الأول.`);
            return true;
        }

        if (text !== cfg.secret) return false;

        if (cfg.deleteSecret && message.out) {
            try { await sock.del(chatId, message.id); } catch { }
        }

        let run = runs.get(chatId);
        const boundName = cfg.bindings[key];
        const boundIdx = boundName ? cfg.files.findIndex(f => f.name === boundName) : -1;
        // لو الشات مربوط بملف غير اللي شغال عليه، نبدأ من أول الملف المربوط
        if (run && boundIdx >= 0 && run.file !== boundIdx) { run.running = false; run.token++; runs.delete(chatId); run = null; }

        if (run && run.running) {            // نفس الكلمة: وقفة مؤقتة (بيسيب مكانه)
            run.running = false; run.token++;
            return true;
        }
        if (!run) {                          // شات جديد: الملف المربوط، أو ملف مختلف بالتناوب
            const f = (boundIdx >= 0 && cfg.files[boundIdx] && cfg.files[boundIdx].sentences.length) ? boundIdx : pickFile();
            if (f < 0) return true;
            run = { file: f, idx: 0, running: false, token: 0, name: peerName || '' };
            runs.set(chatId, run);
        }
        if (peerName) run.name = peerName;   // اسم الشات الحالي للـ {الاسم}
        run.running = true; run.token++;     // نفس الشات يكمل من مكانه في نفس الملف
        loop(sock, chatId, run, run.token).catch(e => console.error('sentences loop', e));
        return true;
    }



    return { handle, getConfig, update, stopAll, MIN_SPEED, getBinding: chatId => cfg.bindings[String(chatId)] || null };
}

module.exports = { createEngine, parseSentences, MIN_SPEED, MAX_LINES, MAX_TOTAL_LINES };
