// Lado "navegador" da ponte: entra na call com a mesma CallSession do app. O microfone
// é trocado por uma stream em que tocamos os áudios; a voz de cada pessoa sai em PCM.

import type { CallInfo, Conversation } from '../../../shared/protocol.ts';
import { GatewayClient, httpPost } from '../../src/gateway.ts';
import { CallSession } from '../../src/rtc.ts';

type Conta = { servidor: string; token?: string; username?: string; password?: string };
type Ponte = {
  conta(): Promise<Conta>;
  evento(e: Record<string, unknown>): void;
  pcm(id: string, nome: string, bytes: Uint8Array): void;
  onComando(cb: (cmd: string, arg: never) => Promise<unknown>): void;
};
const ponte = (window as unknown as { ponte: Ponte }).ponte;
// A CallSession consulta recursos opcionais do app por aqui.
(window as unknown as { native: object }).native = {};

let gw: GatewayClient | null = null;
let connectionId = '';
let eu = '';
let conversas: Conversation[] = [];
const calls = new Map<string, CallInfo>();
let turn: { connection_id: string; urls: string[]; username: string; credential: string }[] = [];

let alvo: string | null = null; // conversa em que devo estar
let sessao: CallSession | null = null;
let entrando = false;
let presentes = new Map<string, string>(); // conexão -> nome

// ---- boca ----

const vozCtx = new AudioContext({ sampleRate: 48000 });
let saida: MediaStreamAudioDestinationNode | null = null;
let tocando: AudioBufferSourceNode | null = null;
let fila: Promise<unknown> = Promise.resolve();
let geracao = 0; // "calar" invalida o que estava na fila

navigator.mediaDevices.getUserMedia = async () => {
  saida = vozCtx.createMediaStreamDestination();
  saida.channelCount = 1;
  return saida.stream;
};

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Espera uma brecha na conversa (no máximo 5 s) para não atropelar ninguém. */
async function esperarBrecha(): Promise<void> {
  const limite = Date.now() + 5000;
  let quieto = 0;
  while (Date.now() < limite && quieto < 600) {
    quieto = sessao?.remotes().some((r) => r.speaking) ? 0 : quieto + 100;
    await dormir(100);
  }
}

function falar(bytes: Uint8Array): Promise<{ segundos: number; interrompido: boolean }> {
  const minha = geracao;
  const vez = fila.then(async () => {
    const audio = await vozCtx.decodeAudioData(new Uint8Array(bytes).buffer).catch(() => {
      throw new Error('não consegui ler esse áudio (use mp3, wav, ogg, opus, m4a ou webm)');
    });
    if (minha === geracao) await esperarBrecha();
    if (minha !== geracao) return { segundos: 0, interrompido: true };
    if (!sessao || !saida) throw new Error('não estou na call');
    if (!sessao.remotes().some((r) => r.state === 'connected')) throw new Error('ninguém conectado na call para ouvir');
    await vozCtx.resume();
    const src = vozCtx.createBufferSource();
    src.buffer = audio;
    src.connect(saida);
    tocando = src;
    const inicio = Date.now();
    await new Promise<void>((fim) => {
      src.onended = () => fim();
      src.start();
    });
    tocando = null;
    return { segundos: Math.min(audio.duration, (Date.now() - inicio) / 1000), interrompido: minha !== geracao };
  });
  fila = vez.catch(() => {});
  return vez;
}

function calar(): void {
  geracao++;
  tocando?.stop();
}

// ---- ouvidos ----

const ouvidoCtx = new AudioContext({ sampleRate: 16000 });
const workletPronto = ouvidoCtx.audioWorklet.addModule(new URL('./captura-worklet.js', import.meta.url).href);
const escutas = new Map<string, () => void>();

function nomeDe(userId: string): string {
  for (const c of conversas) {
    const m = c.members.find((x) => x.id === userId);
    if (m) return m.display_name;
  }
  return 'Alguém';
}

/** Liga/desliga a captura conforme as vozes que existem agora na call. */
async function atualizarEscutas(): Promise<void> {
  await workletPronto;
  const vozes = sessao?.voiceStreams() ?? [];
  const ids = new Set(vozes.map((v) => v.id));
  for (const [id, parar] of [...escutas]) {
    if (ids.has(id)) continue;
    parar();
    escutas.delete(id);
    ponte.evento({ tipo: 'fim-voz', id });
  }
  for (const v of vozes) {
    if (escutas.has(v.id)) continue;
    const src = ouvidoCtx.createMediaStreamSource(v.stream);
    const no = new AudioWorkletNode(ouvidoCtx, 'captura', { numberOfInputs: 1, numberOfOutputs: 1 });
    const nome = nomeDe(v.userId);
    no.port.onmessage = (e: MessageEvent<Int16Array>) => ponte.pcm(v.id, nome, new Uint8Array(e.data.buffer));
    src.connect(no).connect(ouvidoCtx.destination); // sai silêncio; ligado só para o nó rodar
    escutas.set(v.id, () => {
      no.port.onmessage = null;
      src.disconnect();
      no.disconnect();
    });
  }
  await ouvidoCtx.resume();
}

// ---- call ----

function anunciarPresenca(call: CallInfo | undefined): void {
  const agora = new Map((call?.participants ?? []).filter((p) => p.user_id !== eu).map((p) => [p.connection_id, nomeDe(p.user_id)]));
  for (const [id, nome] of agora) if (!presentes.has(id)) ponte.evento({ tipo: 'nota', texto: `${nome} está na call` });
  for (const [id, nome] of presentes) if (!agora.has(id)) ponte.evento({ tipo: 'nota', texto: `${nome} saiu da call` });
  presentes = agora;
  ponte.evento({ tipo: 'presentes', nomes: [...agora.values()] });
}

function fecharSessao(): void {
  calar();
  sessao?.close();
  sessao = null;
  atualizarEscutas();
}

async function abrirSessao(): Promise<void> {
  if (!alvo || !gw || entrando) return;
  entrando = true;
  const id = alvo;
  try {
    fecharSessao();
    const s = new CallSession(gw, id, connectionId);
    sessao = s;
    s.onChange = () => {
      if (sessao === s) atualizarEscutas().catch((e) => ponte.evento({ tipo: 'erro', texto: String(e) }));
    };
    await s.start({
      mic: { volume: 1, threshold: null, noise: 'off', level: false },
      playback: 'webaudio',
      volumeOf: () => 0, // não toca nada neste PC
      iceServers: () => turn.filter((t) => t.connection_id !== connectionId).map((t) => ({ urls: t.urls, username: t.username, credential: t.credential })),
    });
    await gw.request('call.join', { conversation_id: id });
    // Acende o aviso ⏺ REC para todo mundo: o que falarem vira texto.
    gw.emit('call.state', { conversation_id: id, muted: false, deafened: false, screen_sharing: false, recording: true });
    const info = calls.get(id);
    if (info) s.sync(info);
  } catch (e) {
    fecharSessao();
    throw e;
  } finally {
    entrando = false;
  }
}

/** Só sala fixa pode começar vazia: em grupo/DM abrir a call tocaria para todo mundo. */
const podeEntrar = (c: Conversation) => c.type === 'ROOM' || !!calls.get(c.id)?.participants.length;

function achar(nome: string): Conversation {
  const titulo = (c: Conversation) => c.name ?? c.members.find((m) => m.id !== eu)?.display_name ?? '';
  const n = nome.trim().toLowerCase();
  const c = n
    ? (conversas.find((x) => titulo(x).toLowerCase() === n) ?? conversas.find((x) => titulo(x).toLowerCase().includes(n)))
    : (conversas.find((x) => calls.get(x.id)?.participants.length) ?? conversas.find((x) => x.type === 'ROOM'));
  if (!c) throw new Error(`conversa não encontrada. Existem: ${conversas.map(titulo).join(', ')}`);
  return c;
}

let conectado: Promise<void> | null = null;
function conectar(): Promise<void> {
  conectado ??= (async () => {
    const conta = await ponte.conta();
    let tentouSenha = false;
    const login = async () => {
      tentouSenha = true;
      const r = await httpPost<{ token: string }>(conta.servidor, '/auth/login', {
        username: conta.username,
        password: conta.password,
        device_name: 'ponte de voz',
      });
      return r.token;
    };
    const token = conta.token ?? (await login());
    await new Promise<void>((ok, ko) => {
      const abrir = (t: string) => {
        gw = new GatewayClient(conta.servidor, t);
        gw.onAuthFailed = () => {
          if (tentouSenha || !conta.password) return ko(new Error('a conta não foi aceita pelo servidor'));
          login().then(abrir, ko);
        };
        gw.on('ready', (d) => {
          connectionId = d.connection_id;
          eu = d.user.id;
          conversas = d.conversations;
          turn = d.turn ?? [];
          calls.clear();
          for (const c of d.calls) calls.set(c.conversation_id, c);
          ok();
          // Reconectou (o host reiniciou, a rede caiu): volta para a call.
          const c = conversas.find((x) => x.id === alvo);
          if (c) {
            fecharSessao();
            if (podeEntrar(c)) abrirSessao().catch((e) => ponte.evento({ tipo: 'erro', texto: e.message }));
          }
        });
        gw.on('conversation.upsert', ({ conversation }) => {
          conversas = [...conversas.filter((c) => c.id !== conversation.id), conversation];
        });
        gw.on('turn.list', ({ servers }) => (turn = servers));
        gw.on('call.update', ({ call }) => {
          calls.set(call.conversation_id, call);
          if (call.conversation_id !== alvo) return;
          anunciarPresenca(call);
          if (sessao) sessao.sync(call);
          else if (!entrando) abrirSessao().catch((e) => ponte.evento({ tipo: 'erro', texto: e.message }));
        });
        gw.on('call.ended', ({ conversation_id }) => {
          calls.delete(conversation_id);
          if (conversation_id !== alvo) return;
          alvo = null;
          fecharSessao();
          anunciarPresenca(undefined);
          ponte.evento({ tipo: 'encerrou' });
        });
        gw.on('rtc.signal', (d) => {
          if (sessao?.conversationId === d.conversation_id) sessao.handleSignal(d.from_connection_id, d.from_user_id, d.signal);
        });
        gw.connect();
      };
      abrir(token);
      setTimeout(() => ko(new Error(`não consegui falar com o servidor ${conta.servidor}`)), 12_000);
    });
  })();
  conectado.catch(() => {
    gw?.close();
    conectado = null;
  });
  return conectado;
}

ponte.onComando(async (cmd, arg) => {
  if (cmd === 'entrar') {
    await conectar();
    const c = achar(arg as string);
    if (sessao && alvo === c.id) return { conversa: c.name };
    if (!podeEntrar(c)) throw new Error('ninguém está em call nessa conversa (entrar agora ligaria para todo mundo)');
    if (alvo && alvo !== c.id) {
      gw!.emit('call.leave', { conversation_id: alvo });
      presentes = new Map();
    }
    alvo = c.id;
    try {
      await abrirSessao();
    } catch (e) {
      alvo = null;
      throw e;
    }
    return { conversa: c.name ?? c.members.find((m) => m.id !== eu)?.display_name };
  }
  if (cmd === 'falar') return falar(arg as Uint8Array);
  if (cmd === 'calar') return calar();
  if (cmd === 'sair') {
    if (alvo) gw?.emit('call.leave', { conversation_id: alvo });
    alvo = null;
    fecharSessao();
    await dormir(200); // deixa o aviso de saída ir embora
    return;
  }
  if (cmd === 'estado') {
    return {
      servidor: gw?.status ?? 'offline',
      na_call: !!sessao,
      falando: !!tocando,
      pessoas: (sessao?.remotes() ?? []).map((r) => ({ nome: nomeDe(r.userId), conexao: r.state, falando: r.speaking })),
    };
  }
  throw new Error(`comando desconhecido: ${cmd}`);
});
