import type { ShotListSnapshot } from '../../shared/shotList'
import type { ShotStill } from './shotStills'

function stillCell(still: ShotStill | undefined, fps: number) {
  if (!still) return ''
  const { frame, overlap, jpeg } = still
  return `<td><img alt="Working Cut frame ${frame}" src="data:image/jpeg;base64,${jpeg.toString('base64')}">
    <small>Frame ${frame} · ${(frame / fps).toFixed(3)} s${overlap ? ' · Crossfade' : ''}</small></td>`
}

// All variable text stays in text nodes. No film URLs, linked assets or executable content.
const escapeText = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;')

export function printShotList({ film, workingCut: cut, shots }: ShotListSnapshot, stills?: ShotStill[]): string {
  const approved = shots.filter(s => s.approved === true).length
  const unknown = shots.filter(s => s.approved === null).length
  const rows = shots.map(s => `<tr>
  <th scope="row">${s.shot}</th>${stillCell(stills?.[s.shot - 1], cut.fps)}
  <td><strong><bdi>${escapeText(s.sceneId)}</bdi> · v${s.renderVersion}</strong><code>${escapeText(s.renderHash)}</code></td>
  <td>${s.cutStartFrame}–${s.cutEndFrameExclusive}<small>${s.startSeconds.toFixed(3)}–${s.endSecondsExclusive.toFixed(3)} s</small></td>
  <td>${s.renderInFrame}–${s.renderOutFrameExclusive}<small>${s.crossfadeInFrames ? 'Crossfade · ' + s.crossfadeInFrames + ' frames' : 'No crossfade'}</small></td>
  <td><strong>${s.approved === null ? 'Unknown' : s.approved ? 'Approved' : 'Not approved'}</strong>
    <small>${s.matchesCurrentScene === null ? 'Current scene unknown' : s.matchesCurrentScene ? 'Matches current' : 'Differs from current'}</small></td>
</tr>`).join('\n')

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';${stills ? " img-src data:;" : ''} style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Working Cut · ${escapeText(film.title)}</title>
<style>
@page { margin: 14mm }
body { max-width: 65rem; margin: 3rem auto; padding: 0 4%; color: #182638; background: white;
  font: 1rem/1.45 system-ui, sans-serif; font-variant-numeric: tabular-nums; overflow-wrap: anywhere }
header { border-top: .3rem solid; padding-top: 1rem }
h1, p { margin: .4rem 0 }
header > strong, thead { color: #135f62; font-weight: bold; letter-spacing: .06em; text-transform: uppercase; font-size: .8em }
code, small { display: block; color: #435366; font-size: .87em; unicode-bidi: isolate }
table { border-collapse: collapse; table-layout: fixed; width: 100%; margin: 1.5rem 0 }
th, td { text-align: left; vertical-align: top; padding: .7em .4em; border-bottom: 1px solid #aeb7c0 }
th:first-child { width: 6% }
th:nth-child(2) { width: 30% }${stills ? `
img { display: block; width: 100%; height: auto; margin-bottom: .35rem }
th:nth-child(3) { width: 20% }
@media screen { table { min-width: 50rem } }` : ''}
thead th { border-bottom: 2px solid }
footer { border-bottom: 1px solid; padding-bottom: 2rem }
@media print {
  body { font-size: 10pt; margin: 0; padding: 0 }
  thead { display: table-header-group }
  header, tr, footer { break-inside: avoid }
}
</style>
</head>
<body>
<header>
<strong>Studio / Working Cut / Shot review</strong>
<h1><bdi>${escapeText(film.title)}</bdi></h1>
<code>Film · <bdi>${escapeText(film.id)}</bdi></code>
<code>Cut · <bdi>${escapeText(cut.key)}</bdi></code>
<p><strong>${shots.length} shots · ${cut.frames} frames · ${cut.fps} fps</strong></p>
<p>${approved} approved · ${shots.length - approved - unknown} not approved · ${unknown} unknown</p>
${cut.missingScenes.length ? `<p><strong>Missing scenes</strong> · ${cut.missingScenes.map(id => `<bdi>${escapeText(id)}</bdi>`).join(', ')}</p>` : ''}
</header>
<p>Frame ranges start at zero and exclude the end frame. Times are rounded to milliseconds. Crossfades overlap.</p>${stills ? `
<p>Pictures come from the local Working Cut preview. Each shows the middle of the shot outside transitions where possible. A frame marked Crossfade shows the blend.</p>` : ''}
<small>Approval applies to the recorded render hash. The current scene is checked separately. Unknown means the relevant scene data was unavailable.</small>
<table aria-label="Working Cut shots">
<thead><tr><th scope="col">#</th>${stills ? '<th scope="col">Cut preview</th>' : ''}<th scope="col">Scene / render</th><th scope="col">Cut frames</th><th scope="col">Source trim</th><th scope="col">Approval</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
<footer>Reviewer ____________________ &nbsp; Date ______________<p>Notes</p></footer>
</body>
</html>
`
}
