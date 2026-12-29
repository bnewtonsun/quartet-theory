/** Gives the page the same way to talk to its window as WebView2 does on Windows, so app/src/desktop.ts and starting.html need not know which one it is. */
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.executeInMainWorld({
  func: (send, hear, read, write) => {
    const listeners = [];
    hear((data, file) => {
      // Electron can't make a file handle for the page, so this does what app/src/songfile.ts needs of one.
      const more = file ? [{
        name: file.name,
        getFile: async () => new File([await read(file.id)], file.name),
        queryPermission: async () => "granted",
        requestPermission: async () => "granted",
        async createWritable() {
          let data = null;
          return { async write(blob) { data = new Uint8Array(await blob.arrayBuffer()); }, async close() { await write(file.id, data); }, async abort() {} };
        },
      }] : undefined;
      for (const listener of listeners) listener({ data, additionalObjects: more });
    });
    window.chrome = { ...window.chrome, webview: { postMessage: (message) => send(message), addEventListener: (_, listener) => { listeners.push(listener); } } };
  },
  args: [
    (message) => ipcRenderer.send("message", { type: String(message?.type) }),
    (listener) => { ipcRenderer.on("message", (_, data, file) => listener(data, file)); },
    (id) => ipcRenderer.invoke("read", id),
    (id, bytes) => ipcRenderer.invoke("write", id, bytes),
  ],
});
