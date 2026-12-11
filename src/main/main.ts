import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import path from 'path';
import { DatabaseManager } from '../database/DatabaseManager';
import { setupIpcHandlers } from './ipc/ipcHandlers';
import { BackupService } from './services/BackupService';
import { applySimulation, watchWindow } from './windowRecovery';
import { GatewayHost } from './lan/GatewayHost';
import { GatewayClient } from './lan/GatewayClient';
import { logger } from './utils/logger';

let mainWindow: BrowserWindow | null = null;
let dbManager: DatabaseManager | null = null;
let backupService: BackupService | null = null;
let gatewayHost: GatewayHost | null = null;

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  // Load the app
  if (process.env.NODE_ENV === 'development') {
    mainWindow.loadURL('http://localhost:3000');
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  // A window that stops answering comes back by itself instead of waiting for someone to
  // press the Windows key. The same watcher serves the doctor's client window.
  watchWindow(mainWindow, 'main');
  applySimulation(mainWindow, process.argv);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Handle unsaved changes confirmation
  // Requirements: 11.5
  mainWindow.on('close', async (event) => {
    // Check if there are unsaved changes
    // This would be tracked by the renderer process
    if (mainWindow) {
      event.preventDefault();
      
      const { dialog } = require('electron');
      const choice = await dialog.showMessageBox(mainWindow, {
        type: 'question',
        buttons: ['Cancel', 'Quit Without Saving'],
        title: 'Confirm',
        message: 'Are you sure you want to quit? Any unsaved changes will be lost.',
      });

      if (choice.response === 1) {
        // User chose to quit without saving
        mainWindow.destroy();
      }
      // If choice.response === 0, user cancelled, do nothing
    }
  });
}

function listBackupFiles(directory: string): string[] {
  try {
    const fs = require('fs');
    if (!fs.existsSync(directory)) return [];
    return fs
      .readdirSync(directory)
      .filter((file: string) => file.startsWith('backup-') && file.endsWith('.db'))
      .map((file: string) => {
        const fullPath = require('path').join(directory, file);
        return { fullPath, mtime: fs.statSync(fullPath).mtimeMs };
      })
      .sort((a: any, b: any) => b.mtime - a.mtime)
      .map((entry: any) => entry.fullPath);
  } catch {
    return [];
  }
}

/**
 * Ask the person at the keyboard whether to bring a backup back, before the app starts on an
 * empty database. Returns the file to restore, or null to carry on without one.
 */
function askForBackupToRestore(backups: string[], reason: 'missing' | 'corrupt'): string | null {
  const fs = require('fs');
  const message =
    reason === 'missing'
      ? 'ملف قاعدة بيانات العيادة مش موجود. كل البيانات بتتخزن في الملف ده.'
      : 'ملف قاعدة بيانات العيادة تالف ومش بيتقرأ.';
  const detail =
    'فيه نسخ احتياطية محفوظة. لو استعدت نسخة، كل البيانات اللي بعد تاريخها هتترجع لتاريخ النسخة.';

  const choice = dialog.showMessageBoxSync({
    type: 'warning',
    title: 'قاعدة البيانات',
    message,
    detail,
    buttons: ['استعادة أحدث نسخة', 'اختيار نسخة تانية', 'بدء قاعدة فاضية', 'خروج'],
    defaultId: 0,
    cancelId: 3,
    noLink: true,
  });

  if (choice === 0) {
    return backups[0] || null;
  }
  if (choice === 1) {
    const picked = dialog.showOpenDialogSync({
      title: 'اختر نسخة احتياطية',
      defaultPath: backups[0] ? require('path').dirname(backups[0]) : undefined,
      properties: ['openFile'],
      filters: [{ name: 'نسخة قاعدة بيانات', extensions: ['db'] }],
    });
    return picked && picked[0] ? picked[0] : null;
  }
  if (choice === 2) {
    return null;
  }
  app.exit(0);
  return null;
}

/** Put a backup file in place of the database file before the database is opened. */
function placeBackupFile(backupFile: string, dbPath: string): void {
  const fs = require('fs');
  const tempPath = `${dbPath}.restore.tmp`;
  fs.copyFileSync(backupFile, tempPath);
  fs.renameSync(tempPath, dbPath);
  logger.info('Backup placed before start', { backupFile });
}

async function initializeDatabase() {
  const userDataPath = app.getPath('userData');
  const dbDir = path.join(userDataPath, 'database');
  const dbPath = path.join(dbDir, 'clinic.db');
  const backupDir = path.join(userDataPath, 'backups');

  try {
    const fs = require('fs');
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }

    const backups = listBackupFiles(backupDir);

    // A missing database used to mean a silent, empty clinic. Offer the way back instead.
    if (!fs.existsSync(dbPath) && backups.length > 0) {
      const chosen = askForBackupToRestore(backups, 'missing');
      if (chosen) placeBackupFile(chosen, dbPath);
    }

    dbManager = new DatabaseManager(dbPath, backupDir);

    try {
      await dbManager.initialize();
    } catch (error) {
      // A corrupt file throws here. Offer a backup before giving up.
      const retryBackups = listBackupFiles(backupDir).filter((file) => file !== dbPath);
      logger.error('Database initialization failed, offering restore', { error });
      if (retryBackups.length === 0) throw error;

      const chosen = askForBackupToRestore(retryBackups, 'corrupt');
      if (!chosen) throw error;

      placeBackupFile(chosen, dbPath);
      dbManager = new DatabaseManager(dbPath, backupDir);
      await dbManager.initialize();
    }

    // No default account: on a fresh install the first screen asks the owner to create the
    // administrator with a password of their own (auth:setupAdmin).

    // Validate database integrity
    const isValid = dbManager.validateIntegrity();
    if (!isValid) {
      throw new Error('Database integrity check failed');
    }

    backupService = new BackupService(dbManager, backupDir, () => {
      // After a restore the window reloads so every screen reads the restored data.
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.reload();
      }
    });
    backupService.startScheduler(2, 0);

    // The 2 AM backup never happens on a machine that is switched off at night, so a backup is
    // taken on launch whenever the newest one is more than a day old.
    void backupService.catchUpIfStale();

    logger.info('Database initialized successfully', { dbPath });
    return true;
  } catch (error) {
    logger.error('Database initialization failed', { error });
    console.error('Database error:', error);
    return false;
  }
}

// One copy of the app, one database file. Two windows would each hold their own copy of the
// database in memory and the last one to write would erase the other's work.
const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

app.on('ready', async () => {
  if (!hasSingleInstanceLock) return;
  // Initialize database before creating window
  // Requirements: 11.1
  const dbInitialized = await initializeDatabase();
  
  if (!dbInitialized) {
    // Show error dialog and quit
    // Requirements: 11.3
    const { dialog } = require('electron');
    dialog.showErrorBox(
      'Database Initialization Failed',
      'The application database could not be initialized. Please check the logs and try again.'
    );
    app.quit();
    return;
  }

  // Set up IPC handlers
  if (dbManager) {
    const userData = app.getPath('userData');
    gatewayHost = new GatewayHost(dbManager, path.join(userData, 'gateway'));
    const gatewayClient = new GatewayClient(path.join(userData, 'gateway-client.json'));
    setupIpcHandlers(ipcMain, dbManager, backupService || undefined, { host: gatewayHost, client: gatewayClient });

    // A main computer that was serving the second one comes back the same way after a restart,
    // and one that is set to start with Windows re-applies that setting on every launch, so the
    // doctor's computer finds it there after the reception PC reboots.
    const gatewaySettings = gatewayHost.settings();
    if (gatewaySettings.enabled) {
      gatewayHost.start().catch((error) => logger.error('Gateway failed to start', { error }));
    }
    try {
      app.setLoginItemSettings({ openAtLogin: gatewaySettings.autoStart, args: [] });
    } catch (error) {
      logger.error('Could not apply the start-with-Windows setting', { error });
    }
  }

  // Create window
  await createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (mainWindow === null) {
    createWindow();
  }
});

app.on('before-quit', () => {
  // Close database connections gracefully
  // Requirements: 11.4
  if (gatewayHost) {
    void gatewayHost.stop();
    gatewayHost = null;
  }
  if (dbManager) {
    dbManager.close();
    logger.info('Database connections closed');
  }
});

// Global error handlers
// Requirements: 11.6, 11.7
process.on('uncaughtException', (error) => {
  logger.error('Uncaught exception', { error });
  // In production, we might want to show an error dialog and restart
  // Requirements: 11.8
  if (process.env.NODE_ENV === 'production') {
    app.relaunch();
    app.exit(1);
  }
});

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled promise rejection', { reason });
});

export { dbManager, mainWindow };
