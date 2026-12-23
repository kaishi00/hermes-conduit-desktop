import { presentsAsSlides } from '../../../shared/livePresentation'

/** Read the saved source, never a running page. Template contents stay inert and are never inserted.
 * Don't rely on the author's CSS for visibility: the user reviews the extracted text before saving. */
export function slideText(html: string): string[][] {
  if (html.length > 8 * 1024 * 1024 || !presentsAsSlides(html)) return []
  const template = document.createElement('template')
  template.innerHTML = html
  const deck = template.content.querySelector('main[data-conduit-deck]')
  if (!deck) return []
  const slides = [...deck.children].filter(child => child.matches('section[data-conduit-slide]'))
  if (slides.length > 100) return []
  return slides.map(slide => {
    const lines: string[] = []
    let line = ''
    function flush() {
      const text = line.replace(/\s+/g, ' ').trim()
      if (text) lines.push(text)
      line = ''
    }
    function visit(node: Node) {
      if (node.nodeType === Node.TEXT_NODE) {
        line += node.textContent
        return
      }
      if (!(node instanceof Element)) return
      if (node.matches('script,style,template,noscript,iframe,object,embed,svg,canvas,audio,video,form,button,input,select,textarea,option,[hidden],[inert],[aria-hidden="true"]')) return
      if (node instanceof HTMLElement && (node.style.display === 'none' || node.style.visibility === 'hidden')) return
      const block = node.matches('address,article,aside,blockquote,br,div,footer,h1,h2,h3,h4,h5,h6,header,li,p,pre,section,tr,dt,dd,figcaption')
      if (block) flush()
      if (node.matches('td,th')) line += ' '
      for (const child of node.childNodes) visit(child)
      if (block) flush()
    }
    for (const child of slide.childNodes) visit(child)
    flush()
    return lines
  })
}
