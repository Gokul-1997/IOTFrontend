const { app, BrowserWindow, protocol, net, shell, dialog } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');
const { appUrl, externalUrl, appFile, dashboardUrl, dashboardNavigation } = require('./security');

const productName = 'STM MEXA';

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { secure: true, standard: true, supportFetchAPI: true, corsEnabled: true } }
]);

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 600,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      sandbox: true,
    },
    autoHideMenuBar: true,
    title: productName,
    icon: path.join(__dirname, 'icon.png'),
    show: false,
  });

  // The hosted page can be deployed separately from the Windows client.
  win.on('page-title-updated', event => event.preventDefault());
  win.once('ready-to-show', () => win.show());

  // Open external links in the system browser, not in Electron
  win.webContents.setWindowOpenHandler(({ url }) => {
    const external = externalUrl(url);
    if (external) shell.openExternal(external).catch(() => {});
    return { action: 'deny' };
  });
  // Use the production origin for the Windows client so session cookies,
  // live updates and access checks work exactly as in the website.
  const hosted = app.isPackaged && process.platform === 'win32';
  const guard = event => {
    const url = event.url;
    if (!(hosted ? dashboardNavigation(url) : appUrl(url))) event.preventDefault();
  };
  win.webContents.on('will-navigate', guard);
  win.webContents.on('will-redirect', guard);
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, reply) => reply(false));
  win.webContents.session.setPermissionCheckHandler(() => false);

  async function openDashboard() {
    try {
      await win.loadURL(hosted ? dashboardUrl : 'app://localhost/');
    } catch (error) {
      if (win.isDestroyed() || error.code === 'ERR_ABORTED') return;
      const { response } = await dialog.showMessageBox(win, {
        type: 'warning', title: productName, message: 'Cannot connect to STM MEXA',
        detail: 'Check your internet connection and try again.',
        buttons: ['Retry', 'Close'], cancelId: 1, defaultId: 0,
      });
      if (win.isDestroyed()) return;
      if (response === 0) void openDashboard();
      else win.close();
    }
  }
  void openDashboard();
}

app.whenReady().then(() => {
  // A hosted Windows renderer never needs access to the local site.
  if (app.isPackaged && process.platform === 'win32') {
    app.setAppUserModelId('com.stmcnc.iotdashboard');
    createWindow();
    return;
  }
  const distPath = path.join(app.getAppPath(), 'dist', 'FrontendIOT', 'browser');

  protocol.handle('app', (request) => {
    const fullPath = appFile(distPath, request.url);
    if (!fullPath) return new Response('Not found', { status: 404 });

    return net.fetch(pathToFileURL(fullPath).toString()).catch(() =>
      // Fall back to index.html so Angular's router handles the path
      net.fetch(pathToFileURL(path.join(distPath, 'index.html')).toString())
    );
  });

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
