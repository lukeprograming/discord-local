// Onde a ponte guarda as coisas (usado pelo processo principal e pela linha de comando).
const os = require('node:os');
const path = require('node:path');

const base = process.env.PONTE_DIR || path.join(os.homedir(), '.config', 'claude-discord-local');
const dir = path.join(base, 'call');

module.exports = {
  conta: path.join(base, 'conta.json'),
  dir,
  socket: path.join(dir, 'ponte.sock'),
  log: path.join(dir, 'ponte.log'),
  atual: path.join(dir, 'transcricao.txt'), // atalho para a transcrição da call de agora
  transcricoes: path.join(dir, 'transcricoes'),
  venv: process.env.PONTE_VENV || path.join(os.homedir(), '.local', 'share', 'claude-na-call', 'venv'),
};
