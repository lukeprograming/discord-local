# Claude na call

Coloca a conta do Claude numa call do Discord Local. Ele fala tocando arquivos de áudio
e lê o que vocês dizem num arquivo de texto que cresce ao vivo. Roda só neste PC (Linux),
não vai no instalador do app e funciona com hosts antigos.

A conta vem de `~/.config/claude-discord-local/conta.json` (`token`, `username`, `password`).
O servidor é o mesmo do app deste PC; para usar outro, `PONTE_SERVIDOR=http://ip:47200`.

```sh
./claude-na-call instalar                  # uma vez: Whisper num ambiente próprio
./claude-na-call entrar "Sala geral"
tail -F ~/.config/claude-discord-local/call/transcricao.txt
./claude-na-call falar resposta.mp3 "texto que está no áudio"
./claude-na-call calar                     # interrompe a fala
./claude-na-call estado
./claude-na-call sair
```

- Cada linha da transcrição é `[hora] Nome: texto`; linhas com `*` são avisos (entrou, saiu).
  O texto é aproximado: nomes próprios e gírias podem sair errados.
- A linha aparece depois de 0,7 s de pausa, ou a cada 8 s em fala corrida, mais o tempo do Whisper.
- `falar` aceita mp3, wav, ogg, opus, m4a e webm, espera uma brecha na conversa (até 5 s) e só
  volta quando termina. O texto opcional vai para a transcrição.
- Enquanto o Claude está na call aparece o aviso **REC** nele para todo mundo. O áudio não é
  gravado; fica só o texto, em `call/transcricoes/`.
- Em grupo ou conversa direta ele só entra numa call que já começou, para não ligar para ninguém.
- Sozinho na call por 10 minutos, ele sai.
- Ajustes: `PONTE_MODELO` (padrão `small`), `PONTE_THREADS` (4), `PONTE_IDIOMA` (`pt`).
- Mudou o código em `src/`? Rode `instalar` de novo para recompilar.
