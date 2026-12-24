// Ponte do Claude: processo de fundo que põe a conta do Claude na call.
// Recebe comandos por um socket local (ver claude-na-call), toca áudios na call e
// escreve o que cada pessoa fala em transcricao.txt.

const { app, BrowserWindow, ipcMain, session } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const pastas = require('./pastas.cjs');

const SOZINHO_MS = 10 * 60_000;
const MAX_AUDIO = 50 * 1024 * 1024;

fs.mkdirSync(pastas.transcricoes, { recursive: true, mode: 0o700 });
fs.chmodSync(pastas.dir, 0o700);
app.setPath('userData', path.join(pastas.dir, 'electron'));
if (!app.requestSingleInstanceLock()) app.exit(0);

// Os mesmos ajustes do app (IP da VPN visível para o WebRTC), e áudio sem clique de usuário.
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('mute-audio'); // nada disso toca nas caixas deste PC
app.disableHardwareAcceleration();

let win;
let arquivo = null; // transcrição aberta
let conversa = null;
let presentes = [];
let sozinhoTimer = null;

const hora = (ms = Date.now()) => new Date(ms).toLocaleTimeString('pt-BR', { hour12: false });
const escrever = (linha) => arquivo && fs.appendFileSync(arquivo, `${linha}\n`);
const nota = (texto) => escrever(`[${hora()}] * ${texto}`);

function abrirTranscricao(nome) {
  const quando = new Date().toLocaleString('sv-SE').replace(/:/g, '-');
  const seguro = String(nome).replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'call';
  arquivo = path.join(pastas.transcricoes, `${quando} ${seguro}.txt`);
  fs.writeFileSync(arquivo, `# Call em ${nome}, ${new Date().toLocaleString('pt-BR')}\n`, { mode: 0o600 });
  fs.rmSync(pastas.atual, { force: true });
  fs.symlinkSync(arquivo, pastas.atual);
}

// ---- transcrição (processo Python com o Whisper local) ----

let py = null;
let transcritorEstado = 'parado';

function ligarTranscritor() {
  if (py) return;
  transcritorEstado = 'carregando o modelo';
  const p = spawn(path.join(pastas.venv, 'bin', 'python'), [path.join(__dirname, 'transcritor.py')], { stdio: ['pipe', 'pipe', 'inherit'] });
  py = p;
  const caiu = (motivo) => {
    if (py !== p) return;
    py = null;
    transcritorEstado = `parou (${motivo})`;
    nota(`a transcrição parou (${motivo}); veja ponte.log`);
  };
  p.on('error', (e) => caiu(e.message));
  p.on('exit', (c) => caiu(`código ${c}`));
  p.stdin.on('error', () => {});
  let resto = '';
  p.stdout.setEncoding('utf8').on('data', (d) => {
    const linhas = (resto + d).split('\n');
    resto = linhas.pop();
    for (const l of linhas) {
      const m = JSON.parse(l);
      if (m.pronto) {
        transcritorEstado = 'ouvindo';
        nota('transcrição ligada');
      } else escrever(`[${hora(m.quando * 1000)}] ${m.nome}: ${m.texto}`);
    }
  });
}

const paraTranscritor = (m) => py?.stdin.write(`${JSON.stringify(m)}\n`);

/** Termina de transcrever o que falta e fecha. */
function desligarTranscritor() {
  const p = py;
  if (!p) return Promise.resolve();
  return new Promise((fim) => {
    const t = setTimeout(() => p.kill(), 15_000);
    p.removeAllListeners('exit');
    p.on('close', () => {
      clearTimeout(t);
      if (py === p) py = null;
      transcritorEstado = 'parado';
      fim();
    });
    p.stdin.end();
  });
}

// ---- comandos para a página ----

let seq = 0;
const esperando = new Map();
let pronto;
const paginaPronta = new Promise((r) => (pronto = r));

async function pagina(cmd, arg) {
  await paginaPronta;
  return new Promise((ok, ko) => {
    const n = ++seq;
    esperando.set(n, { ok, ko });
    win.webContents.send('comando', n, cmd, arg);
  });
}

let saindo = false;
async function encerrar() {
  if (saindo) return;
  saindo = true;
  await pagina('sair').catch(() => {});
  await desligarTranscritor();
  nota('Claude saiu da call');
  fs.rmSync(pastas.socket, { force: true });
  setTimeout(() => app.exit(0), 100); // a resposta do comando sai antes
}

const comandos = {
  async entrar({ conversa: nome }) {
    const r = await pagina('entrar', nome ?? '');
    if (conversa !== r.conversa || !arquivo) {
      conversa = r.conversa;
      abrirTranscricao(conversa);
      nota('Claude entrou na call');
      if (presentes.length) nota(`na call: ${presentes.join(', ')}`);
    }
    ligarTranscritor();
    vigiarSozinho();
    return { conversa, transcricao: pastas.atual };
  },
  async falar({ arquivo: f, texto }) {
    const st = fs.statSync(f);
    if (st.size > MAX_AUDIO) throw new Error('áudio grande demais (máximo 50 MB)');
    const r = await pagina('falar', new Uint8Array(fs.readFileSync(f)));
    escrever(`[${hora()}] Claude (eu): ${texto || `(áudio ${path.basename(f)})`}${r.interrompido ? ' [interrompido]' : ''}`);
    return r;
  },
  calar: () => pagina('calar'),
  estado: async () => ({ conversa, ...(await pagina('estado')), transcricao: pastas.atual, transcritor: transcritorEstado }),
  sair: () => encerrar(),
};

function vigiarSozinho() {
  clearTimeout(sozinhoTimer);
  sozinhoTimer = null;
  if (conversa && !presentes.length) {
    sozinhoTimer = setTimeout(() => {
      nota('fiquei sozinho por 10 minutos');
      encerrar();
    }, SOZINHO_MS);
  }
}

function lerConta() {
  const conta = JSON.parse(fs.readFileSync(pastas.conta, 'utf8'));
  let servidor = process.env.PONTE_SERVIDOR || conta.servidor || conta.server_url;
  if (!servidor) {
    // Mesmo servidor que o app deste PC usa (só o endereço é aproveitado).
    const perfil = path.join(os.homedir(), '.config', 'Discord Local', 'data', 'profile.json');
    servidor = JSON.parse(fs.readFileSync(perfil, 'utf8')).server_url;
  }
  return { servidor, token: conta.token, username: conta.username, password: conta.password };
}

function abrirSocket() {
  fs.rmSync(pastas.socket, { force: true });
  net
    .createServer({ allowHalfOpen: true }, (c) => {
      let dados = '';
      c.on('error', () => {});
      c.setEncoding('utf8').on('data', (d) => (dados += d));
      c.on('end', async () => {
        let r;
        try {
          const { cmd, ...args } = JSON.parse(dados);
          if (!Object.hasOwn(comandos, cmd)) throw new Error(`comando desconhecido: ${cmd}`);
          r = { ok: true, d: await comandos[cmd](args) };
        } catch (e) {
          r = { ok: false, erro: e.message };
        }
        c.end(JSON.stringify(r));
      });
    })
    .listen(pastas.socket, () => fs.chmodSync(pastas.socket, 0o600));
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_w, p, cb) => cb(p === 'media'));
  ipcMain.handle('conta', () => lerConta());
  ipcMain.on('pronto', () => pronto());
  ipcMain.on('resposta', (_e, n, r) => {
    const p = esperando.get(n);
    esperando.delete(n);
    if (r.ok) p?.ok(r.d);
    else p?.ko(new Error(r.erro));
  });
  ipcMain.on('pcm', (_e, id, nome, bytes) => paraTranscritor({ id, nome, pcm: Buffer.from(bytes).toString('base64') }));
  ipcMain.on('evento', (_e, ev) => {
    if (ev.tipo === 'nota') nota(ev.texto);
    else if (ev.tipo === 'fim-voz') paraTranscritor({ id: ev.id, fim: true });
    else if (ev.tipo === 'encerrou') encerrar();
    else if (ev.tipo === 'erro') {
      console.error('[ponte]', ev.texto);
      nota(`erro: ${ev.texto}`);
    } else if (ev.tipo === 'presentes') {
      presentes = ev.nomes;
      vigiarSozinho();
    }
  });
  win = new BrowserWindow({
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, backgroundThrottling: false },
  });
  win.webContents.on('render-process-gone', (_e, d) => {
    console.error('[ponte] página caiu', d.reason);
    app.exit(1);
  });
  win.loadFile(path.join(__dirname, 'dist', 'index.html'));
  abrirSocket();
});

app.on('window-all-closed', () => {});
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => encerrar());
