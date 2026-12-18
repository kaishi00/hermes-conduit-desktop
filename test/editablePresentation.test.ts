// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import {
  editDeck,
  editableHistory,
  MAX_EDITABLE_SLIDES,
  MAX_SLIDE_TITLE,
  readEditablePresentation,
  renderEditablePresentation
} from '../src/shared/editablePresentation'
import { presentsAsSlides } from '../src/shared/livePresentation'

describe('editable Live Pages slides', () => {
  it('exports canonical isolated slides and reopens them without losing text', () => {
    const deck = [
      { title: 'Proof 📝 & "notes"', body: 'line one\nline two' },
      { title: '</script><img src="x">', body: '<svg onload=throw(1)>' }
    ]
    const html = renderEditablePresentation(deck)
    expect(presentsAsSlides(html)).toBe(true)
    expect(readEditablePresentation(html)).toEqual(deck)
    const file = new DOMParser().parseFromString(html, 'text/html')
    expect(file.querySelectorAll('main > section[data-conduit-slide]')).toHaveLength(2)
    expect(file.querySelectorAll('img,svg,[onload]')).toHaveLength(0)
    const script = file.querySelectorAll('script')
    expect([...script].map(node => node.type)).toEqual(['application/json'])
    expect(file.querySelector('main > section:nth-child(2) h2')?.textContent).toBe(deck[1]!.title)
  })

  it('does not edit legacy HTML, altered markup, malformed JSON, or over-limit files', () => {
    const deck = [{ title: 'Start', body: 'Here' }]
    const valid = renderEditablePresentation(deck)
    expect(readEditablePresentation(valid.replace('Here</p>', '<a href="x">Here</a></p>'))).toBeNull()
    expect(readEditablePresentation(valid.replace('[{"title"', '[{bad"title"'))).toBeNull()
    expect(readEditablePresentation(valid.replace('<!-- conduit:editable-slides-v1 -->', ''))).toBeNull()
    expect(readEditablePresentation(renderEditablePresentation([]))).toBeNull()
    expect(readEditablePresentation(renderEditablePresentation(Array(MAX_EDITABLE_SLIDES + 1).fill(deck[0])))).toBeNull()
    expect(readEditablePresentation(renderEditablePresentation([{ title: 'x'.repeat(MAX_SLIDE_TITLE + 1), body: '' }]))).toBeNull()
  })

  it('groups typing into one undo and tracks order and selection across undo/redo', () => {
    const original = editableHistory([{ title: 'Intro', body: '' }, { title: 'End', body: '' }])
    let draft = editDeck(original, { type: 'text', field: 'title', value: 'Int' })
    draft = editDeck(draft, { type: 'text', field: 'title', value: 'Introduction' })
    expect(draft.undo).toHaveLength(1)
    draft = editDeck(draft, { type: 'move', by: 1 })
    expect(draft.current.slides.map(slide => slide.title)).toEqual(['End', 'Introduction'])
    expect(draft.current.index).toBe(1)
    draft = editDeck(draft, { type: 'undo' })
    expect(draft.current.slides.map(slide => slide.title)).toEqual(['Introduction', 'End'])
    expect(draft.current.index).toBe(0)
    expect(editDeck(draft, { type: 'undo' }).current).toEqual(original.current)
    expect(editDeck(draft, { type: 'redo' }).current.index).toBe(1)
  })

  it('does not delete the only slide or move outside the list', () => {
    const one = editableHistory()
    expect(editDeck(one, { type: 'remove' })).toBe(one)
    expect(editDeck(one, { type: 'move', by: -1 })).toBe(one)
    expect(editDeck(one, { type: 'select', index: 2 })).toBe(one)
    const two = editDeck(one, { type: 'add' })
    expect(two.current.slides).toHaveLength(2)
    expect(editDeck(two, { type: 'remove' }).current).toEqual(one.current)
  })
})
