/**
 * A run from source (pnpm dev, a test build) keeps its data in a folder of
 * its own, "Conduit Dev", never the installed app's: both are named Conduit,
 * so a dev run shared the installed app's local storage and its lock, and
 * the installed app could come up with empty local storage (Classic voice
 * and every choice kept only on the computer gone). Imported first, before
 * anything reads the data folder. A --user-data-dir given on the command line
 * still wins.
 */
import { app } from 'electron'
import { join } from 'node:path'

if (!app.isPackaged && !app.commandLine.hasSwitch('user-data-dir')) {
  app.setPath('userData', join(app.getPath('appData'), 'Conduit Dev'))
}
