// Junta a voz (mono, 16 kHz) em blocos de 100 ms para a transcrição.
class Captura extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Int16Array(1600);
    this.n = 0;
  }
  process(inputs) {
    const chans = inputs[0];
    const len = chans[0]?.length ?? 128;
    for (let i = 0; i < len; i++) {
      let v = 0;
      for (const c of chans) v += c[i] / chans.length;
      this.buf[this.n++] = Math.max(-1, Math.min(1, v)) * 32767;
      if (this.n === this.buf.length) {
        this.port.postMessage(this.buf.slice());
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('captura', Captura);
