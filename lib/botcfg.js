// إعدادات صغيرة بتتحفظ كـ json: عامة (data/bot-config.json) أو لكل أدمن في مجلده
const fs = require('fs')
const path = require('path')

function at(file) {
    const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return {} } }
    const write = o => {
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, JSON.stringify({ ...read(), ...o }, null, 2), { mode: 0o600 })
    }
    return { read, write }
}

const { DATA } = require('./paths')
const global = at(path.join(DATA, 'bot-config.json'))
module.exports = { ...global, at }
