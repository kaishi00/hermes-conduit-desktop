import { describe, expect, it } from 'vitest'
import { projectKnowledgeKey, projectReferenceList, projectKnowledgeDraft, readProjectKnowledge, saveProjectKnowledge } from '../src/renderer/src/state/projectKnowledge'

const store = () => {
  const rows = new Map<string, string>()
  return {
    getItem: (key: string) => rows.get(key) ?? null,
    setItem: (key: string, value: string) => void rows.set(key, value),
    removeItem: (key: string) => void rows.delete(key)
  }
}

describe('project knowledge', () => {
  it('separates dashboard, profile and project, including dashboard base paths', () => {
    const storage = store()
    const key = projectKnowledgeKey('https://a.example/dashboard', 'default', 'p_123', '/work/site')!
    expect(saveProjectKnowledge(storage, key, 'use metric', 'docs/design.md')).toBe(true)
    expect(readProjectKnowledge(storage, key).instructions).toBe('use metric')
    for (const other of [
      projectKnowledgeKey('https://a.example/dashboard', 'default', 'p_123', '/work/replacement'),
      projectKnowledgeKey('https://a.example/other', 'default', 'p_123', '/work/site'),
      projectKnowledgeKey('https://b.example/dashboard', 'default', 'p_123', '/work/site'),
      projectKnowledgeKey('https://a.example/dashboard', 'other', 'p_123', '/work/site'),
      projectKnowledgeKey('https://a.example/dashboard', 'default', 'p_124', '/work/site')
    ]) expect(readProjectKnowledge(storage, other!).files).toEqual([])
    expect(projectKnowledgeKey('https://a.example/dashboard', undefined, 'p_123', '/work/site')).toBeNull()
    expect(projectKnowledgeKey('https://a.example/dashboard/?token=secret', 'default', 'p_123', '/work/site')).toBe(key)
  })
  it('validates text references without reading the filesystem', () => {
    expect(projectReferenceList('dir\\site.md\ndocs/my rules.md\ndir/site.md')).toEqual(['dir/site.md', 'docs/my rules.md'])
    for (const bad of ['/outside', 'C:\\outside', '../outside', 'a/../b', '.git/config', 'keys/.env.local', '%2e%2e/file']) {
      expect(projectReferenceList(bad)).toBeNull()
    }
  })
  it('stages an editable draft and drops corrupt or explicitly cleared storage', () => {
    const storage = store()
    const key = projectKnowledgeKey('https://a.example', 'default', 'p_123', '/work/site')!
    storage.setItem(key, '{"instructions":"test","files":["good.md\\nother.md"]}')
    expect(projectKnowledgeDraft(readProjectKnowledge(storage, key))).toBe('')
    expect(saveProjectKnowledge(storage, key, 'Cite documented limitations', 'docs/list.md')).toBe(true)
    expect(projectKnowledgeDraft(readProjectKnowledge(storage, key))).toMatch(/Cite documented limitations[\s\S]+"docs\/list\.md"[\s\S]+Task:$/)
    expect(saveProjectKnowledge(storage, key, '', '')).toBe(true)
    expect(storage.getItem(key)).toBeNull()
  })
})

