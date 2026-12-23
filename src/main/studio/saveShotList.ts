import { link, mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { t } from '../../shared/i18n'
import { shotListJSON, type SaveShotList } from '../../shared/shotList'
import { cutCopyName, type StudioView } from '../../shared/studio'

/** Save the snapshot selected before the picker. The window supplies a precondition, never the
 * bytes to write or a destination. A change of approvals can leave the Cut key unchanged. */
export async function saveShotList(v: StudioView | null, request: SaveShotList, choose: (name: string) => Promise<string | undefined>) {
  const report = v && shotListJSON(v)
  if (!v || v.folder !== request.folder || (v.home?.host ?? null) !== request.host || !report || report !== request.expected)
    throw new Error(t('That Cut was made again since. Save the one showing now.'))

  const name = cutCopyName(v.title, t('Shot list'), new Date()).replace(/\.mp4$/, '.json')
  const dest = await choose(name)
  if (!dest) return null
  if (extname(dest).toLowerCase() !== '.json') throw new Error(t('New file name') + ' · .json')

  // Publish the complete file only if the chosen name is still free, even after a competing save.
  const dir = await mkdtemp(join(dirname(dest), '.shot-list-'))
  const temp = join(dir, 'shots.json')
  try {
    await writeFile(temp, report, { flag: 'wx', mode: 0o600 })
    await link(temp, dest)
    return { saved: dest }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(t("Couldn't save") + ' · ' + t('New file name'))
    throw err
  } finally {
    await unlink(temp).catch(() => {})
    await rmdir(dir).catch(() => {})
  }
}
