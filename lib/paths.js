// مكان تخزين البيانات (الجلسة، الملفات، الإعدادات). بيتغير بمتغير DATA_DIR
const path = require('path')
const DATA = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, '..', 'data')
module.exports = { DATA }
