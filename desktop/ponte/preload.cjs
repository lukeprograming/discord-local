const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ponte', {
  conta: () => ipcRenderer.invoke('conta'),
  evento: (e) => ipcRenderer.send('evento', e),
  pcm: (id, nome, bytes) => ipcRenderer.send('pcm', id, nome, bytes),
  onComando: (cb) => {
    ipcRenderer.on('comando', async (_e, n, cmd, arg) => {
      try {
        ipcRenderer.send('resposta', n, { ok: true, d: await cb(cmd, arg) });
      } catch (err) {
        ipcRenderer.send('resposta', n, { ok: false, erro: err.message });
      }
    });
    ipcRenderer.send('pronto');
  },
});
