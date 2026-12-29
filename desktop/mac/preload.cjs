/** Gives the page the same way to talk to its window as WebView2 does on Windows, so app/src/desktop.ts and starting.html need not know which one it is. */
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.executeInMainWorld({
  func: (send, hear) => {
    const listeners = [];
    hear((data, file) => {
      const more = file ? [{ getFile: async () => new File([file.bytes], file.name) }] : undefined;
      for (const listener of listeners) listener({ data, additionalObjects: more });
    });
    window.chrome = { ...window.chrome, webview: { postMessage: (message) => send(message), addEventListener: (_, listener) => { listeners.push(listener); } } };
  },
  args: [
    (message) => ipcRenderer.send("message", { type: String(message?.type) }),
    (listener) => { ipcRenderer.on("message", (_, data, file) => listener(data, file)); },
  ],
});
