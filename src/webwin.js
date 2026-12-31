// A window that is a browser tab somewhere else: Switchdesk on a server (web.js) gives each screen
// that opens it one of these in place of a BrowserWindow. main.js keeps using it the same way: what
// it sends the window goes to every tab attached to it, and the rest (bounds, focus, title) is kept
// here or does nothing.
const { EventEmitter } = require('events');

let nextId = 1e6; // clear of Electron's own webContents ids

class WebWindow extends EventEmitter {
  constructor() {
    super();
    this.id = nextId++;
    this.title = 'Switchdesk';
    this.destroyed = false;
    this.clients = new Set(); // (channel, payload) => void, one per attached tab
    this.lastSeen = Date.now();
    const win = this;
    this.webContents = Object.assign(new EventEmitter(), {
      id: this.id,
      send(channel, payload) {
        for (const c of win.clients) c(channel, payload);
      },
      focus() {},
      setWindowOpenHandler() {},
      isDestroyed: () => win.destroyed,
    });
  }
  attach(client) {
    this.clients.add(client);
    this.lastSeen = Date.now();
    return () => {
      this.clients.delete(client);
      this.lastSeen = Date.now();
    };
  }
  isDestroyed() {
    return this.destroyed;
  }
  destroy() {
    if (this.destroyed) return;
    this.emit('close');
    this.destroyed = true;
    this.clients.clear();
    this.emit('closed');
  }
  close() {
    this.destroy();
  }
  setTitle(t) {
    this.title = t;
  }
  getTitle() {
    return this.title;
  }
  loadURL() {}
  focus() {}
  restore() {}
  maximize() {}
  flashFrame() {}
  setTitleBarOverlay() {}
  isFocused() {
    return this.clients.size > 0;
  }
  isMinimized() {
    return false;
  }
  isMaximized() {
    return false;
  }
  isFullScreen() {
    return false;
  }
  getBounds() {
    return { x: 0, y: 0, width: 1440, height: 900 };
  }
  getNormalBounds() {
    return this.getBounds();
  }
}

module.exports = { WebWindow };
