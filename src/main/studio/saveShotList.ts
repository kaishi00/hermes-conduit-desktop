import { link, mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { t } from '../../shared/i18n'
import { serializeShotList, shotList, type SaveShotList, type ShotListFormat } from '../../shared/shotList'
import { cutCopyName, type StudioView } from '../../shared/studio'
import { printShotList } from './printShotList'

/** Save the snapshot selected before the picker. The window supplies a precondition, never the
 * bytes to write or a destination. A change of approvals can leave the Cut key unchanged. */
export async function saveShotList(v: StudioView | null, request: SaveShotList, choose: (name: string, format: ShotListFormat) => Promise<string | undefined>) {
  const { format = 'json' } = request
  if (format !== 'json' && format !== 'html') throw new Error(t('Format'))
  const snapshot = v && shotList(v)
  const report = snapshot && serializeShotList(snapshot)
  if (!v || v.folder !== request.folder || (v.home?.host ?? null) !== request.host || !snapshot || !report || report !== request.expected)
    throw new Error(t('That Cut was made again since. Save the one showing now.'))

  const body = format === 'html' ? printShotList(snapshot) : report
  const extension = '.' + format
  const name = cutCopyName(v.title, t('Shot list'), new Date()).replace(/\.mp4$/, extension)
  const dest = await choose(name, format)
  if (!dest) return null
  if (extname(dest).toLowerCase() !== extension) throw new Error(t('New file name') + ' · ' + extension)

  // Publish the complete file only if the chosen name is still free, even after a competing save.
  const dir = await mkdtemp(join(dirname(dest), '.shot-list-'))
  const temp = join(dir, 'shots' + extension)
  try {
    await writeFile(temp, body, { flag: 'wx', mode: 0o600 })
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
