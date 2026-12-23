import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { writeHandout } from '../src/main/slideHandout'

vi.mock('electron', () => ({}))

it('publishes only a complete new handout, even if another writer wins the same name', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'handout-'))
  try {
    const path = join(dir, 'slides.pdf')
    await writeFile(path, 'existing')
    await expect(writeHandout(path, Buffer.from('new'))).rejects.toMatchObject({ code: 'EEXIST' })
    expect(await readFile(path, 'utf8')).toBe('existing')
    const copy = join(dir, 'copy.pdf')
    const results = await Promise.allSettled(['first', 'second'].map(text => writeHandout(copy, Buffer.from(text))))
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(await readFile(copy, 'utf8')).toBe(results[0]!.status === 'fulfilled' ? 'first' : 'second')
    expect((await readdir(dir)).sort()).toEqual(['copy.pdf', 'slides.pdf'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
