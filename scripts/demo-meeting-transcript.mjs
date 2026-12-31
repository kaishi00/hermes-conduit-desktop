// Driven by demo-smoke after opening Artifacts. Nothing in this fixture contacts a meeting service.
import assert from 'node:assert/strict'

export async function reviewMeetingTranscript(page) {
  const entry = page.getByRole('button', { name: 'Review meeting transcript' })
  await entry.click()
  const dialog = page.getByRole('dialog', { name: 'Review meeting transcript' })
  const consent = dialog.getByRole('checkbox')
  assert.equal(await dialog.locator('input[type=file]').count(), 0)
  await consent.check()
  const choose = (name, buffer) => dialog.locator('input[type=file]').setInputFiles({ name, mimeType: 'text/vtt', buffer: Buffer.from(buffer) })
  await choose('invalid.vtt', 'Not a transcript.')
  await dialog.getByText(/Use a UTF-8 WebVTT/).waitFor()
  const cue = (line, i) => `00:${String(i).padStart(2, '0')}.000 --> 00:${String(i + 1).padStart(2, '0')}.000\n${line}`
  const literalMarkup = '<img src=x onerror="window.__meetingUnexpected=true">'
  const body = ['<v Pat>Decision: keep the pilot small.</v>', 'Private aside; not approved.', literalMarkup.replace('<', '&lt;').replace('>', '&gt;'), ...Array(21).fill('Routine update.'), '<v Kai>Action: draft a test plan.</v>']
  await choose('synthetic.vtt', 'WEBVTT\n\n' + body.map(cue).join('\n\n'))
  await dialog.getByText(literalMarkup, { exact: true }).waitFor()
  assert.equal(await dialog.locator('img').count(), 0)
  assert.equal(await page.evaluate(() => window.__meetingUnexpected), undefined)
  assert.equal(await dialog.getByRole('button', { name: 'Review (0)' }).isDisabled(), true)
  await dialog.getByLabel('Include quote 1 as').selectOption('decision')
  await dialog.getByRole('button', { name: 'Next page' }).click()
  await dialog.getByLabel('Include quote 25 as').selectOption('action')
  await dialog.getByRole('button', { name: 'Review (2)' }).click()
  assert.equal(await dialog.getByText('Private aside; not approved.').count(), 0)
  // Intercept the write: tests must never place test data on the real system clipboard.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.__reviewedCopy = text } } })
  })
  try {
    await dialog.getByRole('button', { name: 'Copy reviewed notes' }).click()
    await dialog.getByText('Copied', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.__reviewedCopy), 'synthetic.vtt\n\nDecision · #1 · 00:00.000 → 00:01.000 · Pat\nDecision: keep the pilot small.\n\nAction item · #25 · 00:24.000 → 00:25.000 · Kai\nAction: draft a test plan.')
    await dialog.getByRole('button', { name: /#25 .* Kai/ }).click()
    assert.equal(await dialog.getByLabel('Include quote 25 as').evaluate(el => el === document.activeElement), true)
    await consent.uncheck()
    assert.equal(await dialog.getByText('synthetic.vtt').count(), 0)
    await page.keyboard.press('Escape')
    assert.equal(await entry.evaluate(el => el === document.activeElement), true)
    await entry.click()
    assert.equal(await dialog.getByRole('checkbox').isChecked(), false)
    assert.equal(await dialog.locator('select').count(), 0)
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    assert.equal(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]).includes('keep the pilot small')), false)
  } finally {
    await page.evaluate(() => { delete navigator.clipboard; delete window.__reviewedCopy })
  }
}
