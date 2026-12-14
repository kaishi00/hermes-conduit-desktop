import { describe, expect, it } from 'vitest'
import {
  blockquote,
  carriesReply,
  copyableReply,
  excerpt,
  insertQuote,
  parseReplyEnvelope,
  parseRoomReply,
  replyEnvelope,
  roomReplyText,
  sameQuotedText,
  PARTS_MARKER,
  addingQuote,
  quoteIndex,
  holdsPassage,
  ownWords,
  parsePartsEnvelope,
  parseQuotedMessage,
  partsEnvelope,
  quotedMessage
} from '../src/renderer/src/state/quote'

describe('quoting words', () => {
  it('quotes each line, keeps blank lines in the quote, and drops the edges', () => {
    expect(blockquote('\n  one  \n\n  two\n\n')).toBe('>   one\n>\n>   two')
    expect(blockquote(' \n ')).toBe('')
  })

  it('goes after what is typed, with room for the reply', () => {
    expect(insertQuote('> a', '')).toBe('> a\n\n')
    expect(insertQuote('> a', 'hi  \n')).toBe('hi\n\n> a\n\n')
    expect(insertQuote('', 'hi')).toBe('hi')
  })
})

describe('replying to a whole reply', () => {
  it('travels as the phone sends it and reads back as a card', () => {
    const sent = replyEnvelope('First line\n\nSecond', 'Thanks!')
    expect(sent).toBe('[Replying to your earlier message]\n> First line\n>\n> Second\n\nThanks!')
    expect(parseReplyEnvelope(sent)).toEqual({ quote: 'First line\n\nSecond', message: 'Thanks!' })
    expect(parseReplyEnvelope('[Replying to your earlier message]\nno quote')).toBeNull()
    expect(parseReplyEnvelope('hello')).toBeNull()
    expect(replyEnvelope('  ', 'hi')).toBe('hi')
  })

  it('waits for the next message when this one is a slash command', () => {
    expect(carriesReply('/retry', false)).toBe(false)
    expect(carriesReply('/retry', true)).toBe(true)
    expect(carriesReply('/', false)).toBe(true)
    expect(carriesReply('why?', false)).toBe(true)
  })

  it('finds the reply a card quoted by its words', () => {
    expect(sameQuotedText('One  \n\nTwo\n', 'One\n\nTwo')).toBe(true)
    expect(sameQuotedText('One', 'Two')).toBe(false)
    expect(sameQuotedText('', '')).toBe(false)
  })

  it('previews in a line without Markdown', () => {
    expect(excerpt('## Plan\n- **first** step\n```\ncode\n```\n1. `two`')).toBe('Plan first step code two')
    expect(excerpt('x'.repeat(300), 10)).toBe('xxxxxxxxxx…')
  })
})

describe('replying in a room', () => {
  it('names whose message it was and mentions nobody but who the user does', () => {
    const sent = roomReplyText('ask @Atlas', 'Nova [bot]\n', 'and you @Nova?')
    expect(sent).toBe('[Replying to Nova [bot) ]\n> ask @\u2060Atlas\n\nand you @Nova?')
    expect(parseRoomReply(sent)).toEqual({ author: 'Nova [bot) ', quote: 'ask @Atlas', message: 'and you @Nova?' })
    expect(parseRoomReply('[Replying to your earlier message]\n> x\n\ny')).toEqual({ author: 'your earlier message', quote: 'x', message: 'y' })
    expect(parseRoomReply('[Replying to ]\n> x')).toBeNull()
  })
})

describe('copying a reply', () => {
  it('keeps the words and names each file by its path', () => {
    expect(copyableReply('Here it is:\nMEDIA:/tmp/a.png\nDone.')).toBe('Here it is:\n\n/tmp/a.png\n\nDone.')

    // A `|` in ordinary prose is not a table row: its directive is still removed for Copy.
    expect(copyableReply('Pick A | B ::conduit-board{id="cb-000000000001"}')).toBe('Pick A | B')
    // A real table's row keeps its directive (the drawn reply keeps the row); a lone pipe line is prose.
    expect(copyableReply('| A | B |\n|---|---|\n| C | D ::conduit-board{id="cb-000000000001"} |')).toContain('::conduit-board{')
    expect(copyableReply('| A | B ::conduit-board{id="cb-000000000001"} |')).toBe('| A | B |')
  })
})

describe('several quotes, each with a comment (issue 1672)', () => {
  const quotes = [
    { author: 'Furina', text: 'The first passage,\nover two lines', comment: 'Why this one?', source: 'a1', passage: true as const },
    { author: 'Furina', text: 'A second passage', source: 'a2', passage: true as const },
    { author: 'Furina', text: 'Third', comment: 'Line one\n\nLine two after a gap' }
  ]

  it('travels as a numbered list of quotes with their comments, then the message', () => {
    expect(quotedMessage(quotes, 'Thanks!')).toBe(
      [
        PARTS_MARKER,
        '1. > The first passage,',
        '   > over two lines',
        '',
        '   Why this one?',
        '',
        '2. > A second passage',
        '',
        '3. > Third',
        '',
        '   Line one',
        '',
        '   Line two after a gap',
        '',
        'Thanks!'
      ].join('\n')
    )
  })

  it('reads back as it was sent', () => {
    const parsed = parsePartsEnvelope(quotedMessage(quotes, 'Thanks!\n\nAnd more.'))
    expect(parsed).toEqual({
      parts: [
        { quote: 'The first passage,\nover two lines', comment: 'Why this one?' },
        { quote: 'A second passage', comment: '' },
        { quote: 'Third', comment: 'Line one\n\nLine two after a gap' }
      ],
      message: 'Thanks!\n\nAnd more.'
    })
  })

  it('numbers past nine with the comment under its own item', () => {
    const many = Array.from({ length: 11 }, (_, i) => ({ author: 'H', text: `q${i + 1}`, comment: `c${i + 1}` }))
    const parsed = parsePartsEnvelope(partsEnvelope(many, ''))
    expect(parsed?.parts).toHaveLength(11)
    expect(parsed?.parts[10]).toEqual({ quote: 'q11', comment: 'c11' })
    expect(parsed?.message).toBe('')
  })

  it('keeps one quote with no comment as the "Replying to" envelope', () => {
    expect(quotedMessage([{ author: 'H', text: 'Only this' }], 'ok')).toBe(replyEnvelope('Only this', 'ok'))
    expect(quotedMessage([{ author: 'H', text: 'Only this', comment: 'note' }], 'ok').startsWith(PARTS_MARKER)).toBe(true)
    expect(quotedMessage([], 'ok')).toBe('ok')
  })

  it('gives quotes back for /undo, from either envelope', () => {
    expect(parseQuotedMessage(quotedMessage(quotes.slice(0, 2), 'hi'), 'Furina')).toEqual({
      quotes: [
        { author: 'Furina', text: 'The first passage,\nover two lines', comment: 'Why this one?' },
        { author: 'Furina', text: 'A second passage' }
      ],
      message: 'hi'
    })
    expect(parseQuotedMessage(replyEnvelope('whole', 'hi'), 'Furina')).toEqual({ quotes: [{ author: 'Furina', text: 'whole' }], message: 'hi' })
    expect(parseQuotedMessage('plain words', 'Furina')).toBeNull()
  })

  it("isn't fooled by a message that only starts like one", () => {
    expect(parsePartsEnvelope(`${PARTS_MARKER}\nno list here`)).toBeNull()
    expect(parsePartsEnvelope('1. > a list the user typed')).toBeNull()
  })

  it('adds a passage once, in order', () => {
    const one = addingQuote([], quotes[0]!)
    expect(addingQuote(one, { ...quotes[0]! })).toHaveLength(1)
    expect(addingQuote(one, quotes[1]!).map(q => q.source)).toEqual(['a1', 'a2'])
  })
})

describe('several quotes: copy, merge, jump (issue 1672)', () => {
  it('copies the comments with the message, and a message of comments alone', () => {
    const sent = quotedMessage(
      [
        { author: 'H', text: 'one', comment: 'Why?' },
        { author: 'H', text: 'two' }
      ],
      'Thanks'
    )
    expect(ownWords(sent)).toBe('Why?\n\nThanks')
    expect(ownWords(quotedMessage([{ author: 'H', text: 'q', comment: 'Only this' }], ''))).toBe('Only this')
    expect(ownWords('plain')).toBe('plain')
  })

  it('keeps both comments when a quote is added again', () => {
    expect(addingQuote([{ author: 'H', text: 'q' }], { author: 'H', text: 'q', comment: 'Why?' })).toEqual([{ author: 'H', text: 'q', comment: 'Why?' }])
    expect(addingQuote([{ author: 'H', text: 'q', comment: 'Mine' }], { author: 'H', text: 'q', comment: 'Why?' })[0].comment).toBe('Mine\n\nWhy?')
    expect(addingQuote([{ author: 'H', text: 'q', comment: 'Mine' }], { author: 'H', text: 'q' })[0].comment).toBe('Mine')
    expect(addingQuote([{ author: 'H', text: 'q', source: 'row-3' }], { author: 'H', text: 'q' })).toHaveLength(1)
    expect(addingQuote([{ author: 'H', text: 'q', comment: 'Mine' }], { author: 'H', text: 'q', source: 'row-3', passage: true })).toEqual([{ author: 'H', text: 'q', comment: 'Mine', source: 'row-3', passage: true }])
    expect(addingQuote([{ author: 'H', text: 'q', source: 'row-3' }], { author: 'H', text: 'q', source: 'row-9' })).toHaveLength(2)
  })

  it('finds where a quote waits, as addingQuote merges it', () => {
    const quotes = [{ author: 'H', text: 'a', source: 'row-1' }, { author: 'H', text: 'q' }]
    const again = { author: 'H', text: 'q', source: 'row-3', passage: true as const }
    expect(quoteIndex(quotes, again)).toBe(1)
    expect(addingQuote(quotes, again)[1]).toEqual({ author: 'H', text: 'q', source: 'row-3', passage: true })
    const fresh = { author: 'H', text: 'new', source: 'row-4' }
    expect(quoteIndex(quotes, fresh)).toBe(-1)
    expect(quoteIndex(addingQuote(quotes, fresh), fresh)).toBe(2)
  })

  it('finds a passage in the reply it came from, line breaks as drawn', () => {
    expect(holdsPassage('First.\nIt has a passage\nover two lines.', 'a passage over two lines')).toBe(true)
    expect(holdsPassage('**Keep** your `secrets` safe.', 'Keep your secrets')).toBe(true)
    expect(holdsPassage('Read [the guide](https://example.com) now.', 'Read the guide now')).toBe(true)
    expect(holdsPassage('First.', 'not here')).toBe(false)
    expect(holdsPassage('First.', '  ')).toBe(false)
    expect(holdsPassage('It is ok.', 'ok')).toBe(false)
  })
})
