import type { WebSocket } from 'ws';
import type {
  ClientOps,
  Conversation,
  Message,
  ServerOps,
  UserPublic,
  VoiceAttachment,
  UserStatus,
  TurnServerInfo,
  Attachment,
  FileAttachment,
  PollAttachment,
  ReminderAttachment,
} from '../../shared/protocol.ts';
import { MAX_MESSAGE_LENGTH, MAX_VOICE_BASE64, MAX_VOICE_MS, VOICE_PEAKS } from '../../shared/protocol.ts';
import type { Db } from './db.ts';
import { Calls, MediaError } from './calls.ts';
import { hashToken } from './auth.ts';
import { randomCode, ulid, ULID_RE } from './ids.ts';

const HEARTBEAT_TIMEOUT_MS = 45_000;
const HELLO_TIMEOUT_MS = 10_000;
const RING_TIMEOUT_MS = 45_000;
const MAX_FRAME_BYTES = 2 * 1024 * 1024; // cabe uma mensagem de voz

class ClientError extends Error {}

type Conn = {
  id: string;
  ws: WebSocket;
  user?: UserPublic;
  lastSeen: number;
};

type Handler<K extends keyof ClientOps> = (conn: Conn & { user: UserPublic }, d: ClientOps[K]) => unknown;

export class Gateway {
  private conns = new Map<string, Conn>();
  private byUser = new Map<string, Set<string>>();
  private calls = new Calls();
  private db: Db;

  private reapTimer: NodeJS.Timeout;

  constructor(db: Db) {
    this.db = db;
    this.reapTimer = setInterval(() => this.reapDead(), 10_000);
    this.reapTimer.unref();
  }

  private stopping = false;

  /** Encerra todas as conexões (host desligando a sessão). Depois disso não toca mais no banco. */
  shutdown(): void {
    this.stopping = true;
    clearInterval(this.reapTimer);
    for (const c of this.conns.values()) c.ws.close(1001, 'servidor desligando');
    this.conns.clear();
    this.byUser.clear();
  }

  attach(ws: WebSocket): void {
    const conn: Conn = { id: ulid(), ws, lastSeen: Date.now() };
    this.conns.set(conn.id, conn);
    const helloTimer = setTimeout(() => !conn.user && ws.close(4001, 'hello timeout'), HELLO_TIMEOUT_MS);

    ws.on('message', (raw, isBinary) => {
      if (this.stopping) return;
      conn.lastSeen = Date.now();
      if (isBinary || (raw as Buffer).length > MAX_FRAME_BYTES) return ws.close(4002, 'frame inválido');
      let env: { op?: string; d?: unknown; rid?: string };
      try {
        env = JSON.parse(raw.toString());
      } catch {
        return ws.close(4002, 'json inválido');
      }
      this.handle(conn, env).catch((e) => {
        const error = e instanceof ClientError ? e.message : 'erro interno';
        if (!(e instanceof ClientError)) console.error('[gateway]', env.op, e);
        if (env.rid) this.send(conn, 'ack', { ok: false, error }, env.rid);
      });
    });
    ws.on('close', () => {
      clearTimeout(helloTimer);
      this.detach(conn);
    });
    ws.on('error', () => ws.close());
  }

  // ---- envio ----

  private send<K extends keyof ServerOps>(conn: Conn, op: K, d: ServerOps[K], rid?: string): void {
    if (conn.ws.readyState !== conn.ws.OPEN) return;
    conn.ws.send(JSON.stringify(rid ? { op, d, rid } : { op, d }));
  }

  private sendToUser<K extends keyof ServerOps>(userId: string, op: K, d: ServerOps[K]): void {
    for (const cid of this.byUser.get(userId) ?? []) {
      const c = this.conns.get(cid);
      if (c) this.send(c, op, d);
    }
  }

  private sendToMembers<K extends keyof ServerOps>(conversationId: string, op: K, d: ServerOps[K]): void {
    for (const uid of this.db.memberIds(conversationId)) this.sendToUser(uid, op, d);
  }

  private isOnline(userId: string): boolean {
    return (this.byUser.get(userId)?.size ?? 0) > 0;
  }

  // ---- ciclo de vida ----

  private async handle(conn: Conn, env: { op?: string; d?: unknown; rid?: string }): Promise<void> {
    const d = (env.d ?? {}) as Record<string, unknown>;
    if (env.op === 'hello') return this.hello(conn, d as ClientOps['hello']);
    if (!conn.user) throw new ClientError('não autenticado');
    if (env.op === 'ping') return this.send(conn, 'pong', {});

    const handler = (this.handlers as Record<string, Handler<keyof ClientOps>>)[env.op ?? ''];
    if (!handler) throw new ClientError(`op desconhecida: ${env.op}`);
    const result = await handler(conn as Conn & { user: UserPublic }, d as never);
    if (env.rid) this.send(conn, 'ack', { ok: true, d: result ?? undefined }, env.rid);
  }

  private hello(conn: Conn, d: ClientOps['hello']): void {
    if (conn.user) return;
    const user = typeof d.token === 'string' ? this.db.userBySession(hashToken(d.token)) : undefined;
    if (!user) {
      conn.ws.close(4003, 'token inválido');
      return;
    }
    conn.user = user;
    const wasOnline = this.isOnline(user.id);
    if (!this.byUser.has(user.id)) this.byUser.set(user.id, new Set());
    this.byUser.get(user.id)!.add(conn.id);

    const friends = this.db.friendsOf(user.id);
    const presences: Record<string, 'ONLINE' | 'OFFLINE'> = {};
    const statuses: Record<string, UserStatus> = { [user.id]: this.db.status(user.id) };
    for (const id of this.db.contactIds(user.id)) {
      presences[id] = this.isOnline(id) ? 'ONLINE' : 'OFFLINE';
      statuses[id] = this.db.status(id);
    }
    const conversations = this.db.conversationsOf(user.id);
    const convIds = new Set(conversations.map((c) => c.id));

    this.send(conn, 'ready', {
      connection_id: conn.id,
      user,
      friends,
      conversations,
      presences,
      calls: this.calls.all().filter((c) => convIds.has(c.conversation_id)),
      statuses,
      sounds: this.db.sounds(),
      admin: this.db.isAdminId(user.id),
      turn: [...this.turns.values()],
    });
    // Entrega o que ficou na caixa de correio enquanto estava offline.
    for (const message of this.db.mailboxFor(user.id)) this.send(conn, 'message.created', { message });

    if (!wasOnline) this.broadcastPresence(user.id, 'ONLINE');
    console.log(`[gateway] ${user.username} conectou (${conn.id})`);
  }

  private detach(conn: Conn): void {
    // Desligando: o banco pode já estar fechado, e ninguém mais recebe presença.
    if (this.stopping) return;
    this.conns.delete(conn.id);
    if (this.turns.delete(conn.id)) this.broadcastTurns();
    if (!conn.user) return;
    const set = this.byUser.get(conn.user.id);
    set?.delete(conn.id);
    for (const convId of this.calls.callsOfConnection(conn.id)) this.leaveCall(convId, conn.id);
    if (!set?.size) {
      this.byUser.delete(conn.user.id);
      this.broadcastPresence(conn.user.id, 'OFFLINE');
    }
    console.log(`[gateway] ${conn.user.username} desconectou (${conn.id})`);
  }

  private reapDead(): void {
    const now = Date.now();
    for (const c of this.conns.values()) {
      if (now - c.lastSeen > HEARTBEAT_TIMEOUT_MS) c.ws.terminate();
    }
  }

  private broadcastPresence(userId: string, status: 'ONLINE' | 'OFFLINE'): void {
    for (const id of this.db.contactIds(userId)) this.sendToUser(id, 'presence.update', { user_id: userId, status });
  }

  /** Alguém se cadastrou: as salas fixas ganharam membro (todo mundo recebe a lista nova). */
  refreshRooms(): void {
    for (const id of this.db.roomIds()) {
      const conv = this.db.conversation(id);
      if (conv) this.upsertConversation(conv);
    }
  }

  /** Soundboard mudou: avisa todo mundo conectado. */
  broadcastSounds(): void {
    const sounds = this.db.sounds();
    for (const c of this.conns.values()) if (c.user) this.send(c, 'sounds.sync', { sounds });
  }

  private lastSound = new Map<string, number>(); // conexão -> último som (anti-spam)
  /** Retransmissores TURN anunciados pelos PCs conectados (conexão -> info). */
  private turns = new Map<string, TurnServerInfo>();

  private broadcastTurns(): void {
    const servers = [...this.turns.values()];
    for (const c of this.conns.values()) if (c.user) this.send(c, 'turn.list', { servers });
  }
  /** O servidor HTTP apaga o arquivo do som. */
  onSoundDeleted?: (id: string) => void;

  private syncFriends(...userIds: string[]): void {
    for (const uid of userIds) this.sendToUser(uid, 'friends.sync', { friends: this.db.friendsOf(uid) });
  }

  private upsertConversation(conv: Conversation): void {
    this.sendToMembers(conv.id, 'conversation.upsert', { conversation: conv });
  }

  /** Conta para `to` a presença e o status de `about`. */
  private introduce(to: string, about: string): void {
    this.sendToUser(to, 'presence.update', { user_id: about, status: this.isOnline(about) ? 'ONLINE' : 'OFFLINE' });
    this.sendToUser(to, 'status.update', { user_id: about, status: this.db.status(about) });
  }

  // ---- calls ----

  private leaveCall(conversationId: string, connectionId: string): void {
    const r = this.calls.leave(conversationId, connectionId);
    if (!r) return;
    if (r.ended) this.sendToMembers(conversationId, 'call.ended', { conversation_id: conversationId, duration_s: r.duration_s });
    else this.sendToMembers(conversationId, 'call.update', { call: this.calls.info(conversationId)! });
  }

  /** Resposta / edição / apagar / reação: confere que o alvo é dessa conversa (e do autor, quando precisa). */
  private messageExtras(d: ClientOps['message.send'], conversationId: string, userId: string): Partial<Message> {
    const target = (id: unknown, mine: boolean) => {
      if (typeof id !== 'string' || !ULID_RE.test(id)) throw new ClientError('mensagem alvo inválida');
      const t = this.db.existingMessage(id);
      if (!t || t.conversation_id !== conversationId) throw new ClientError('mensagem alvo não encontrada');
      if (mine && t.sender_id !== userId) throw new ClientError('só quem mandou pode mudar a mensagem');
      return id;
    };
    const kinds = [d.edit_of, d.delete_of, d.reaction, d.vote].filter((x) => x !== undefined).length;
    if (kinds > 1) throw new ClientError('mensagem com mudanças demais');
    if (d.attachment && kinds) throw new ClientError('mudança não leva anexo');
    const out: Partial<Message> = {};
    if (d.reply_to !== undefined) out.reply_to = target(d.reply_to, false);
    if (d.edit_of !== undefined) out.edit_of = target(d.edit_of, true);
    if (d.delete_of !== undefined) out.delete_of = target(d.delete_of, true);
    if (d.reaction !== undefined) {
      const r = d.reaction;
      if (!r || typeof r.emoji !== 'string' || !r.emoji || r.emoji.length > 16) throw new ClientError('reação inválida');
      out.reaction = { target: target(r.target, false), emoji: r.emoji, on: !!r.on };
    }
    if (d.vote !== undefined) {
      const v = d.vote;
      const opts = Array.isArray(v?.options) ? v.options : null;
      if (!opts || opts.length > 10 || !opts.every((n) => Number.isInteger(n) && n >= 0 && n < 10)) throw new ClientError('voto inválido');
      out.vote = { target: target(v.target, false), options: [...new Set(opts)] };
    }
    return out;
  }

  private attachmentOf(a: unknown, userId: string, conversationId: string, resend = false): Attachment {
    const kind = (a as { kind?: string } | null)?.kind;
    if (kind === 'poll') {
      const p = a as Partial<PollAttachment>;
      const question = typeof p.question === 'string' ? p.question.trim().slice(0, 200) : '';
      const options = Array.isArray(p.options) ? p.options.map((o) => (typeof o === 'string' ? o.trim().slice(0, 100) : '')).filter(Boolean) : [];
      if (!question || options.length < 2 || options.length > 10) throw new ClientError('enquete precisa de pergunta e 2 a 10 opções');
      return { kind: 'poll', question, options, multi: !!p.multi };
    }
    if (kind === 'reminder') {
      const r = a as Partial<ReminderAttachment>;
      const text = typeof r.text === 'string' ? r.text.trim().slice(0, 300) : '';
      if (!text || typeof r.at !== 'number' || !Number.isFinite(r.at)) throw new ClientError('lembrete inválido');
      return { kind: 'reminder', at: Math.round(r.at), text };
    }
    if (kind !== 'file') return voiceAttachment(a);
    const f = this.db.file(String((a as FileAttachment).id));
    if (!f || f.uploader_id !== userId || f.conversation_id !== conversationId) throw new ClientError('arquivo não encontrado');
    if (f.attached && !resend) throw new ClientError('arquivo já enviado');
    return { kind: 'file', id: f.id, name: f.name, size: f.size, mime: f.mime };
  }

  private requireMember(conversationId: unknown, userId: string): string {
    if (typeof conversationId !== 'string' || !this.db.isMember(conversationId, userId)) {
      throw new ClientError('conversa não encontrada');
    }
    return conversationId;
  }

  // ---- comandos ----

  private handlers: { [K in keyof ClientOps]?: Handler<K> } = {
    'invite.create': (conn, d) => {
      // Convite de uso múltiplo (vai embutido no instalador exportado): só o admin/host.
      const multi = !!d?.multi_use;
      if (multi && !this.db.isAdmin(conn.user.id)) throw new ClientError('só o host pode criar esse convite');
      const code = randomCode(multi ? 16 : 8);
      this.db.createInvite(code, conn.user.id, multi ? null : 1);
      return { code };
    },

    'friend.request': (conn, d) => {
      const target = typeof d.username === 'string' ? this.db.userByUsername(d.username.trim()) : undefined;
      if (!target) throw new ClientError('usuário não encontrado');
      if (target.id === conn.user.id) throw new ClientError('não dá pra adicionar você mesmo');
      const existing = this.db.friendship(conn.user.id, target.id);
      if (existing?.status === 'ACCEPTED') throw new ClientError('vocês já são amigos');
      if (existing && existing.requested_by !== conn.user.id) {
        // O outro já tinha pedido: aceitar direto.
        return this.handlers['friend.accept']!(conn, { user_id: target.id });
      }
      if (!existing) this.db.requestFriend(conn.user.id, target.id);
      this.syncFriends(conn.user.id, target.id);
    },

    'friend.accept': (conn, d) => {
      const f = typeof d.user_id === 'string' ? this.db.friendship(conn.user.id, d.user_id) : undefined;
      if (!f || f.status !== 'PENDING' || f.requested_by === conn.user.id) throw new ClientError('pedido não encontrado');
      const conv = this.db.tx(() => {
        this.db.acceptFriend(conn.user.id, d.user_id);
        return this.db.ensureDirect(conn.user.id, d.user_id);
      });
      this.syncFriends(conn.user.id, d.user_id);
      this.upsertConversation(conv);
      // Presença mútua agora que são amigos.
      this.sendToUser(conn.user.id, 'presence.update', {
        user_id: d.user_id,
        status: this.isOnline(d.user_id) ? 'ONLINE' : 'OFFLINE',
      });
      this.sendToUser(d.user_id, 'presence.update', { user_id: conn.user.id, status: 'ONLINE' });
    },

    'friend.remove': (conn, d) => {
      if (typeof d.user_id !== 'string' || !this.db.friendship(conn.user.id, d.user_id)) {
        throw new ClientError('amizade não encontrada');
      }
      // A conversa DIRECT e o histórico local continuam; só some da lista de amigos.
      this.db.removeFriend(conn.user.id, d.user_id);
      this.syncFriends(conn.user.id, d.user_id);
    },

    'group.create': (conn, d) => {
      const name = typeof d.name === 'string' ? d.name.trim() : '';
      if (!name || name.length > 64) throw new ClientError('nome do grupo inválido');
      const friends = new Set(this.db.acceptedFriendIds(conn.user.id));
      const members = Array.isArray(d.member_ids) ? d.member_ids.filter((id) => friends.has(id)) : [];
      if (!members.length) throw new ClientError('escolha pelo menos um amigo');
      const conversation = this.db.tx(() => this.db.createGroup(conn.user.id, name, members));
      this.upsertConversation(conversation);
      return { conversation };
    },

    'group.add': (conn, d) => {
      const conversationId = this.requireMember(d.conversation_id, conn.user.id);
      if (this.db.conversation(conversationId)?.type !== 'GROUP') throw new ClientError('só dá pra adicionar gente em grupos');
      const before = this.db.memberIds(conversationId);
      const friends = new Set(this.db.acceptedFriendIds(conn.user.id));
      const added = Array.isArray(d.member_ids)
        ? [...new Set(d.member_ids)].filter((id) => friends.has(id) && !before.includes(id))
        : [];
      if (!added.length) throw new ClientError('escolha pelo menos um amigo que ainda não está no grupo');
      const conversation = this.db.tx(() => this.db.addMembers(conversationId, added));
      this.upsertConversation(conversation);
      // Quem entrou pode não conhecer os outros ainda: presença e status dos dois lados.
      for (const id of added) {
        for (const other of conversation.members) {
          if (other.id === id) continue;
          this.introduce(id, other.id);
          this.introduce(other.id, id);
        }
      }
      // Call rolando: quem acabou de entrar já vê e pode participar.
      const call = this.calls.info(conversationId);
      if (call) for (const id of added) this.sendToUser(id, 'call.update', { call });
      return { conversation };
    },

    'message.send': (conn, d) => {
      const conversationId = this.requireMember(d.conversation_id, conn.user.id);
      if (typeof d.id !== 'string' || !ULID_RE.test(d.id)) throw new ClientError('id de mensagem inválido');
      const content = typeof d.content === 'string' ? d.content.trim() : '';
      if (!content || content.length > MAX_MESSAGE_LENGTH) throw new ClientError('mensagem vazia ou longa demais');

      // Reenvio (ack anterior se perdeu): devolve o carimbo original sem duplicar.
      const prev = this.db.existingMessage(d.id);
      // No reenvio o arquivo já está ligado a esta mensagem.
      const attachment = d.attachment === undefined ? undefined : this.attachmentOf(d.attachment, conn.user.id, conversationId, !!prev);
      if (prev) {
        if (prev.sender_id !== conn.user.id) throw new ClientError('id de mensagem em uso');
        return {
          message: {
            id: d.id,
            conversation_id: prev.conversation_id,
            sender_id: prev.sender_id,
            content,
            created_at: prev.created_at,
            ...(attachment && { attachment }),
            ...this.messageExtras(d, prev.conversation_id, conn.user.id),
          },
        };
      }

      const extra = this.messageExtras(d, conversationId, conn.user.id);
      const message: Message = {
        id: d.id,
        conversation_id: conversationId,
        sender_id: conn.user.id,
        content,
        created_at: Date.now(),
        ...(attachment && { attachment }),
        ...extra,
      };
      const recipients = this.db.memberIds(conversationId).filter((u) => u !== conn.user.id);
      this.db.tx(() => {
        this.db.storeMessage(message, recipients);
        if (attachment?.kind === 'file') this.db.attachFile(attachment.id, recipients);
      });
      for (const uid of recipients) this.sendToUser(uid, 'message.created', { message });
      return { message };
    },

    'mailbox.ack': (conn, d) => {
      if (!Array.isArray(d.ids)) throw new ClientError('ids inválidos');
      this.db.tx(() => this.db.ackMailbox(conn.user.id, d.ids.filter((x) => typeof x === 'string').slice(0, 1000)));
    },

    typing: (conn, d) => {
      const conversationId = this.requireMember(d.conversation_id, conn.user.id);
      for (const uid of this.db.memberIds(conversationId)) {
        if (uid !== conn.user.id) this.sendToUser(uid, 'typing', { conversation_id: conversationId, user_id: conn.user.id });
      }
    },

    'call.join': (conn, d) => {
      const conversationId = this.requireMember(d.conversation_id, conn.user.id);
      const { created, replaced } = this.calls.join(conversationId, conn.user.id, conn.id);
      for (const old of replaced) {
        const c = this.conns.get(old);
        if (c) this.send(c, 'call.ended', { conversation_id: conversationId, duration_s: 0 });
      }
      // Sala fixa: entrar na voz não toca pra ninguém.
      if (created && this.db.conversation(conversationId)?.type !== 'ROOM') {
        for (const uid of this.db.memberIds(conversationId)) {
          if (uid !== conn.user.id) this.sendToUser(uid, 'call.ringing', { conversation_id: conversationId, from_user_id: conn.user.id });
        }
        this.calls.setRingTimer(conversationId, RING_TIMEOUT_MS, () => {
          const duration_s = this.calls.end(conversationId);
          this.sendToMembers(conversationId, 'call.ended', { conversation_id: conversationId, duration_s });
        });
      }
      this.sendToMembers(conversationId, 'call.update', { call: this.calls.info(conversationId)! });
    },

    'call.leave': (conn, d) => {
      const conversationId = this.requireMember(d.conversation_id, conn.user.id);
      this.leaveCall(conversationId, conn.id);
    },

    'call.state': (conn, d) => {
      const conversationId = this.requireMember(d.conversation_id, conn.user.id);
      if (!this.calls.setState(conversationId, conn.id, d)) throw new ClientError('você não está nessa call');
      this.sendToMembers(conversationId, 'call.update', { call: this.calls.info(conversationId)! });
    },

    'status.set': (conn, d) => {
      const st = d?.status;
      const availability = st?.availability === 'idle' || st?.availability === 'dnd' ? st.availability : 'online';
      const status: UserStatus = {
        availability,
        text: typeof st?.text === 'string' ? st.text.trim().slice(0, 80) : '',
        emoji: typeof st?.emoji === 'string' ? st.emoji.trim().slice(0, 16) : '',
      };
      this.db.setStatus(conn.user.id, status);
      for (const id of [conn.user.id, ...this.db.contactIds(conn.user.id)]) {
        this.sendToUser(id, 'status.update', { user_id: conn.user.id, status });
      }
    },

    'call.activity': (conn, d) => {
      const conversationId = this.requireMember(d.conversation_id, conn.user.id);
      if (!this.calls.inCall(conversationId, conn.id)) throw new ClientError('entre na call para jogar');
      if (d.activity !== 'velha' && d.activity !== 'quadro') throw new ClientError('atividade desconhecida');
      const event = d.event && typeof d.event === 'object' ? d.event : null;
      if (!event || JSON.stringify(event).length > 16_000) throw new ClientError('evento inválido');
      this.calls.activity(conversationId, d.activity, conn.user.id, event);
      this.sendToMembers(conversationId, 'call.activity', { conversation_id: conversationId, activity: d.activity, event, user_id: conn.user.id });
    },

    'call.activity.log': (conn, d) => {
      const conversationId = this.requireMember(d.conversation_id, conn.user.id);
      return { events: this.calls.activityLog(conversationId, String(d.activity)) };
    },

    // Pasta compartilhada: o host só repassa entre quem divide alguma conversa.
    'share.request': (conn, d) => {
      const to = String(d.to_user_id);
      if (!this.db.contactIds(conn.user.id).includes(to)) throw new ClientError('pessoa não encontrada');
      if (!this.isOnline(to)) throw new ClientError('essa pessoa está offline (a pasta fica no PC dela)');
      if (typeof d.req_id !== 'string' || d.req_id.length > 64) throw new ClientError('pedido inválido');
      this.sendToUser(to, 'share.request', { from_user_id: conn.user.id, req_id: d.req_id, req: d.req });
    },

    'share.response': (conn, d) => {
      const to = String(d.to_user_id);
      if (!this.db.contactIds(conn.user.id).includes(to)) throw new ClientError('pessoa não encontrada');
      if (JSON.stringify(d.res ?? null).length > 512_000) throw new ClientError('resposta grande demais');
      this.sendToUser(to, 'share.response', { from_user_id: conn.user.id, req_id: String(d.req_id), res: d.res });
    },

    'turn.announce': (conn, d) => {
      const urls = Array.isArray(d.urls) ? d.urls.filter((u) => typeof u === 'string' && /^turns?:[\w.:\[\]-]+(\?transport=(udp|tcp))?$/.test(u)).slice(0, 12) : [];
      if (!urls.length || typeof d.username !== 'string' || typeof d.credential !== 'string') throw new ClientError('retransmissor inválido');
      this.turns.set(conn.id, { connection_id: conn.id, user_id: conn.user.id, urls, username: d.username.slice(0, 64), credential: d.credential.slice(0, 128) });
      this.broadcastTurns();
    },

    'invite.list': (conn) => {
      if (!this.db.isAdminId(conn.user.id)) throw new ClientError('só o host vê os convites');
      return { invites: this.db.listInvites() };
    },

    'invite.revoke': (conn, d) => {
      if (!this.db.isAdminId(conn.user.id)) throw new ClientError('só o host revoga convites');
      if (typeof d.code !== 'string' || !this.db.revokeInvite(d.code)) throw new ClientError('convite não encontrado');
    },

    'room.create': (conn, d) => {
      if (!this.db.isAdminId(conn.user.id)) throw new ClientError('só o host cria salas');
      const name = typeof d.name === 'string' ? d.name.trim().slice(0, 64) : '';
      if (!name) throw new ClientError('nome da sala vazio');
      const conversation = this.db.tx(() => this.db.createRoom(name));
      this.upsertConversation(conversation);
      return { conversation };
    },

    'room.rename': (conn, d) => {
      if (!this.db.isAdminId(conn.user.id)) throw new ClientError('só o host renomeia salas');
      const conv = this.db.conversation(String(d.conversation_id));
      const name = typeof d.name === 'string' ? d.name.trim().slice(0, 64) : '';
      if (!conv || conv.type !== 'ROOM' || !name) throw new ClientError('sala inválida');
      this.upsertConversation(this.db.renameRoom(conv.id, name)!);
    },

    'room.delete': (conn, d) => {
      if (!this.db.isAdminId(conn.user.id)) throw new ClientError('só o host apaga salas');
      const conv = this.db.conversation(String(d.conversation_id));
      if (!conv || conv.type !== 'ROOM') throw new ClientError('sala inválida');
      if (this.db.roomIds().length <= 1) throw new ClientError('precisa ficar pelo menos uma sala');
      const duration_s = this.calls.end(conv.id);
      const members = this.db.tx(() => this.db.deleteRoom(conv.id));
      for (const uid of members) {
        if (duration_s) this.sendToUser(uid, 'call.ended', { conversation_id: conv.id, duration_s });
        this.sendToUser(uid, 'conversation.removed', { conversation_id: conv.id });
      }
    },

    'sound.delete': (conn, d) => {
      const snd = this.db.sound(String(d.id));
      if (!snd) throw new ClientError('som não encontrado');
      if (snd.uploader_id !== conn.user.id && !this.db.isAdminId(conn.user.id)) throw new ClientError('só quem enviou (ou o host) apaga o som');
      this.db.deleteSound(snd.id);
      this.onSoundDeleted?.(snd.id);
      this.broadcastSounds();
    },

    'call.sound': (conn, d) => {
      const conversationId = this.requireMember(d.conversation_id, conn.user.id);
      if (!this.calls.inCall(conversationId, conn.id)) throw new ClientError('entre na call para tocar sons');
      if (!this.db.sound(String(d.sound_id))) throw new ClientError('som não encontrado');
      const now = Date.now();
      if (now - (this.lastSound.get(conn.id) ?? 0) < 1500) throw new ClientError('calma, um som de cada vez');
      this.lastSound.set(conn.id, now);
      this.sendToMembers(conversationId, 'call.sound', { conversation_id: conversationId, sound_id: String(d.sound_id), user_id: conn.user.id });
    },

    'call.media': (conn, d) => {
      const conversationId = this.requireMember(d.conversation_id, conn.user.id);
      if (!this.calls.inCall(conversationId, conn.id)) throw new ClientError('entre na call para controlar o bot');
      let changed: boolean;
      try {
        changed = this.calls.media(conversationId, conn.user.id, d.action);
      } catch (e) {
        if (e instanceof MediaError) throw new ClientError(e.message);
        throw e;
      }
      if (changed) this.sendToMembers(conversationId, 'call.update', { call: this.calls.info(conversationId)! });
    },

    'rtc.signal': (conn, d) => {
      const conversationId = this.requireMember(d.conversation_id, conn.user.id);
      if (!this.calls.inCall(conversationId, conn.id) || !this.calls.inCall(conversationId, d.to_connection_id)) {
        throw new ClientError('peer fora da call');
      }
      const target = this.conns.get(d.to_connection_id);
      if (target) {
        this.send(target, 'rtc.signal', {
          conversation_id: conversationId,
          from_connection_id: conn.id,
          from_user_id: conn.user.id,
          signal: d.signal,
        });
      }
    },
  };
}

/** Valida o anexo de voz e devolve só os campos conhecidos. */
function voiceAttachment(a: unknown): VoiceAttachment {
  const v = a as Partial<VoiceAttachment> | null;
  const ok =
    !!v &&
    v.kind === 'voice' &&
    typeof v.mime === 'string' && v.mime.startsWith('audio/') && v.mime.length <= 64 &&
    typeof v.data === 'string' && v.data.length > 0 && v.data.length <= MAX_VOICE_BASE64 && /^[A-Za-z0-9+/]+=*$/.test(v.data) &&
    typeof v.duration_ms === 'number' && v.duration_ms > 0 && v.duration_ms <= MAX_VOICE_MS + 5000 &&
    Array.isArray(v.peaks) && v.peaks.length <= VOICE_PEAKS && v.peaks.every((x: unknown) => typeof x === 'number' && x >= 0 && x <= 1);
  if (!ok) throw new ClientError('mensagem de voz inválida');
  return { kind: 'voice', mime: v.mime!, data: v.data!, duration_ms: Math.round(v.duration_ms!), peaks: v.peaks! };
}
