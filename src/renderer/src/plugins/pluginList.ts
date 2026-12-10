/** The desktop plugins the dashboard on screen serves, and each one's state: the manager keeps it (manager.ts). No React here. */
import { atom } from 'nanostores'

export interface PluginRecord {
  host: string
  /** Its folder under desktop-plugins, which Hermes keeps equal to its id. */
  folder: string
  /** Where its file is read: the Conduit plugin's route by name, or Hermes' own by path. */
  file: { via: 'conduit' } | { via: 'hermes'; path: string }
  /** The agent package it is the desktop half of, when it is one. */
  packageName?: string
  enabled: boolean
  state: 'off' | 'loading' | 'on' | 'failed'
  id?: string
  name?: string
  error?: string
  /** Names it imports that Conduit's kit doesn't have yet. */
  missing: string[]
  /** Areas it contributes to that Conduit doesn't draw yet. */
  notShown: string[]
}

export const $plugins = atom<PluginRecord[]>([])
