import { link, mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { t } from '../../shared/i18n'
import { serializeShotList, shotList, type SaveShotList } from '../../shared/shotList'
import { cutCopyName, type StudioView } from '../../shared/studio'
import { localStills, type LocalPreview } from './shotStills'
import { printShotList } from './printShotList'

/** Save the snapshot selected before the picker. The window supplies a precondition, never the
 * bytes to write or a destination. A change of approvals can leave the Cut key unchanged. */
export async function saveShotList(v: StudioView | null, request: SaveShotList, choose: (name: string, format: 'json' | 'html') => Promise<string | undefined>, local?: LocalPreview) {
  const { format = 'json' } = request
  if (format !== 'json' && format !== 'html' && format !== 'frames') throw new Error(t('Format'))
  const snapshot = v && shotList(v)
  const report = snapshot && serializeShotList(snapshot)
  if (!v || v.folder !== request.folder || (v.home?.host ?? null) !== request.host || !snapshot || !report || report !== request.expected)
    throw new Error(t('That Cut was made again since. Save the one showing now.'))

  const stills = format === 'frames' ? localStills(v, snapshot, report, local) : null
  const fileType = format === 'frames' ? 'html' : format
  const extension = '.' + fileType
  const name = cutCopyName(v.title, stills ? t('Shot list') + ' - ' + t('Frames') : t('Shot list'), new Date()).replace(/\.mp4$/, extension)
  const dest = await choose(name, fileType)
  if (!dest) return null
  if (extname(dest).toLowerCase() !== extension) throw new Error(t('New file name') + ' · ' + extension)

  const body = fileType === 'html' ? printShotList(snapshot, await stills?.read()) : report
  if (stills && Buffer.byteLength(body) > 8 * 1024 * 1024) throw new Error(t("Couldn't save"))

  // Publish the complete file only if the chosen name is still free, even after a competing save.
  const dir = await mkdtemp(join(dirname(dest), '.shot-list-'))
  const temp = join(dir, 'shots' + extension)
  try {
    await writeFile(temp, body, { flag: 'wx', mode: 0o600 })
    stills?.check()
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
