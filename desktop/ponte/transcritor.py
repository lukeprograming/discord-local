"""Transcreve a voz de cada pessoa da call, frase por frase, com o Whisper local.

stdin:  uma linha JSON por bloco: {"id", "nome", "pcm": base64 int16 mono 16 kHz} ou {"id", "fim": true}
stdout: {"pronto": true} e depois {"quando": epoch, "nome", "texto"} a cada frase
"""
import base64
import json
import os
import queue
import re
import sys
import threading
import time

import numpy as np
from faster_whisper import WhisperModel

TAXA = 16000
BLOCO = TAXA // 10
VOZ = 0.006  # RMS acima disso conta como fala
PAUSA = 7  # blocos (0,7 s) de silêncio que encerram a frase
MAXIMO = 80  # blocos (8 s): fala corrida é cortada para o texto não atrasar
ANTES = 3  # blocos guardados antes de a fala começar
# O Whisper inventa estas frases em cima de ruído (vêm das legendas do treino).
INVENTADAS = re.compile(r"amara\.org|legendas? (pela|por)|inscreva-se|obrigado por assistir", re.I)


class Pessoa:
    def __init__(self):
        self.blocos = []
        self.falando = False
        self.quieto = 0
        self.inicio = 0.0
        self.nome = ""
        self.visto = time.time()


def emitir(m):
    print(json.dumps(m, ensure_ascii=False), flush=True)


def rms(b):
    return float(np.sqrt(np.mean(b * b))) if len(b) else 0.0


frases = queue.Queue()
pessoas = {}
trava = threading.Lock()


def fechar(p, corte=None):
    """Manda a frase para transcrever; `corte` deixa o resto para a próxima."""
    corte = corte or len(p.blocos)
    frases.put((p.inicio, p.nome, np.concatenate(p.blocos[:corte])))
    p.blocos = p.blocos[corte:]
    p.inicio += corte / 10
    if not p.blocos:
        p.falando = False
    p.quieto = 0


def receber(p, bloco):
    p.visto = time.time()
    fala = rms(bloco) > VOZ
    p.blocos.append(bloco)
    if not p.falando:
        p.blocos = p.blocos[-(ANTES + 1):]
        if fala:
            p.falando = True
            p.quieto = 0
            p.inicio = time.time() - len(p.blocos) / 10
        return
    p.quieto = 0 if fala else p.quieto + 1
    if p.quieto >= PAUSA:
        fechar(p)
    elif len(p.blocos) >= MAXIMO:
        # Corta no ponto mais baixo dos últimos 3 s, para não partir uma palavra.
        niveis = [rms(b) for b in p.blocos[-30:]]
        fechar(p, len(p.blocos) - 30 + int(np.argmin(niveis)) + 1)


def ler():
    for linha in sys.stdin:
        m = json.loads(linha)
        with trava:
            if m.get("fim"):
                p = pessoas.pop(m["id"], None)
                if p and p.falando:
                    fechar(p)
                continue
            p = pessoas.setdefault(m["id"], Pessoa())
            p.nome = m["nome"]
            receber(p, np.frombuffer(base64.b64decode(m["pcm"]), np.int16).astype(np.float32) / 32768)
    with trava:
        for p in pessoas.values():
            if p.falando:
                fechar(p)
    frases.put(None)


def vigiar():
    """A pessoa parou de mandar áudio no meio da frase (rede caiu): fecha assim mesmo."""
    while True:
        time.sleep(0.5)
        with trava:
            for p in pessoas.values():
                if p.falando and time.time() - p.visto > 1.5:
                    fechar(p)


threading.Thread(target=ler, daemon=True).start()
threading.Thread(target=vigiar, daemon=True).start()

modelo = WhisperModel(
    os.environ.get("PONTE_MODELO", "small"),
    device="cpu",
    compute_type="int8",
    cpu_threads=int(os.environ.get("PONTE_THREADS", "4")),
)
emitir({"pronto": True})

while (f := frases.get()) is not None:
    quando, nome, audio = f
    try:
        partes, _ = modelo.transcribe(
            audio,
            language=os.environ.get("PONTE_IDIOMA", "pt"),
            beam_size=3,
            vad_filter=True,
            hotwords="Claude",  # senão sai "Cloud"
            condition_on_previous_text=False,
        )
        texto = " ".join(s.text.strip() for s in partes if not (s.no_speech_prob > 0.6 and s.avg_logprob < -0.8)).strip()
    except Exception as e:  # uma frase ruim não derruba as próximas
        print("[transcritor]", e, file=sys.stderr, flush=True)
        continue
    if texto and not INVENTADAS.search(texto):
        emitir({"quando": quando, "nome": nome, "texto": texto})
