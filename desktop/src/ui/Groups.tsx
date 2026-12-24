// Criar grupo e adicionar gente num grupo que já existe.

import { useState } from 'react';
import type { Conversation, UserPublic } from '../../../shared/protocol.ts';
import { app, useApp } from '../app.ts';
import { Avatar } from './common.tsx';

function FriendPicker({ people, picked, onChange }: { people: UserPublic[]; picked: Set<string>; onChange: (p: Set<string>) => void }) {
  return people.map((u) => (
    <label key={u.id} className="check">
      <input
        type="checkbox"
        checked={picked.has(u.id)}
        onChange={(e) => {
          const next = new Set(picked);
          if (e.target.checked) next.add(u.id);
          else next.delete(u.id);
          onChange(next);
        }}
      />
      <Avatar user={u} size={24} /> {u.display_name}
    </label>
  ));
}

const useFriends = () =>
  useApp((s) => s.friends)
    .filter((f) => f.status === 'ACCEPTED')
    .map((f) => f.user);

export function CreateGroup({ onClose }: { onClose: () => void }) {
  const friends = useFriends();
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    try {
      await app.createGroup(name.trim(), [...picked]);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h3>Novo grupo</h3>
        <label>
          Nome
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={64} />
        </label>
        <h4>Membros</h4>
        <FriendPicker people={friends} picked={picked} onChange={setPicked} />
        {!friends.length && <p className="muted small">Adicione amigos primeiro.</p>}
        {error && <div className="error">{error}</div>}
        <div className="modal-actions">
          <button type="button" onClick={onClose}>Cancelar</button>
          <button className="primary" disabled={!name.trim() || !picked.size}>Criar</button>
        </div>
      </form>
    </div>
  );
}

export function AddToGroup({ conversation, onClose }: { conversation: Conversation; onClose: () => void }) {
  const inside = new Set(conversation.members.map((m) => m.id));
  const friends = useFriends().filter((u) => !inside.has(u.id));
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await app.addToGroup(conversation.id, [...picked]);
      app.toast(picked.size > 1 ? 'Pessoas adicionadas ao grupo.' : 'Pessoa adicionada ao grupo.');
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal small-modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h3>Adicionar em "{app.conversationTitle(conversation)}"</h3>
        <p className="muted small">Quem entrar vê só as mensagens daqui pra frente.</p>
        <FriendPicker people={friends} picked={picked} onChange={setPicked} />
        {!friends.length && <p className="muted small">Todos os seus amigos já estão no grupo. Para chamar outra pessoa, adicione como amigo primeiro.</p>}
        {error && <div className="error">{error}</div>}
        <div className="modal-actions">
          <button type="button" onClick={onClose}>Cancelar</button>
          <button className="primary" disabled={!picked.size || busy}>Adicionar</button>
        </div>
      </form>
    </div>
  );
}
