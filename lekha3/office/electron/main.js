'use strict';

const { app, BrowserWindow, dialog, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

app.setName('Lekha Accounting');
app.setPath('userData', path.join(app.getPath('appData'), 'Lekha Accounting'));

let server;
let serverModule;
let mainWindow;
let quitting = false;

function readConfig(file) {
  if (!fs.existsSync(file)) return {};
  const values = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (match && !match[1].startsWith('#')) {
      values[match[1]] = match[2].replace(/^[\"']|[\"']$/g, '');
    }
  }
  return values;
}

function prepareEnvironment() {
  const userData = app.getPath('userData');
  fs.mkdirSync(userData, { recursive: true });

  // Installed desktop builds keep their editable configuration beside the data,
  // not inside the read-only application bundle. Development still honours the
  // existing office/lekha.config file.
  const userConfig = path.join(userData, 'lekha.config');
  const developmentConfig = path.join(app.getAppPath(), 'lekha.config');
  const config = readConfig(fs.existsSync(userConfig) ? userConfig : developmentConfig);

  for (const [key, value] of Object.entries(config)) {
    if (!(key in process.env)) process.env[key] = value;
  }

  if (!process.env.DATA_DIR) {
    process.env.DATA_DIR = path.join(userData, 'data');
  }
  if (!process.env.PORT) process.env.PORT = '8080';
  process.env.LEKHA_DESKTOP = '1';
}

function getLanUrls(port) {
  const urls = [];
  for (const interfaces of Object.values(os.networkInterfaces())) {
    for (const item of interfaces || []) {
      if (item && item.family === 'IPv4' && !item.internal) {
        urls.push('http://' + item.address + ':' + port);
      }
    }
  }
  return urls;
}

function startServer() {
  prepareEnvironment();
  serverModule = require('../src/server');
  const port = Number(process.env.PORT) || 8080;

  return new Promise((resolve, reject) => {
    server = serverModule.app.listen(port, '0.0.0.0');
    server.once('listening', () => {
      console.log('Lekha server listening on port ' + port);
      console.log('Local: http://localhost:' + port);
      for (const url of getLanUrls(port)) console.log('LAN: ' + url);
      console.log('Data: ' + process.env.DATA_DIR);
      resolve(port);
    });
    server.once('error', error => {
      if (error.code === 'EADDRINUSE') {
        reject(new Error('Port ' + port + ' is already in use. Close the other Lekha/server process or change PORT in your desktop configuration.'));
      } else {
        reject(error);
      }
    });
  });
}

function createWindow(port) {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 980,
    minHeight: 680,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#111318',
    title: 'Lekha Accounting',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true
    }
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const expected = 'http://localhost:' + port;
    if (url !== expected && !url.startsWith(expected + '/')) event.preventDefault();
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  return mainWindow.loadURL('http://localhost:' + port);
}

async function closeServer() {
  if (server && server.listening) {
    await new Promise(resolve => server.close(resolve));
    server = null;
  }
  if (serverModule) {
    for (const company of serverModule.sys.open.values()) {
      try { company.close(); } catch (error) { console.error('Company database close:', error); }
    }
    serverModule.sys.open.clear();
    try { serverModule.sys.db.close(); } catch (error) { console.error('System database close:', error); }
    serverModule = null;
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    try {
      const port = await startServer();
      await createWindow(port);
    } catch (error) {
      console.error(error);
      await dialog.showMessageBox({
        type: 'error',
        title: 'Lekha Accounting could not start',
        message: 'The local Lekha service could not be started.',
        detail: error.message + '\n\nCheck the configuration and try again.'
      });
      app.quit();
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && server && server.listening) {
      createWindow(Number(process.env.PORT) || 8080).catch(error => {
        dialog.showErrorBox('Lekha Accounting', error.message);
      });
    }
  });

  app.on('before-quit', event => {
    if (quitting) return;
    quitting = true;
    event.preventDefault();
    closeServer().finally(() => app.exit(0));
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
