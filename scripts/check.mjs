// Run while npm run dev is up. Use a real browser (headless); no media permissions.
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const out = 'output/playwright'
mkdirSync(out, { recursive: true })
const win = join(
  process.env.USERPROFILE ?? '',
  'AppData/Local/ms-playwright/chromium-1243/chrome-win64/chrome.exe',
)
const browser = await chromium.launch({
  executablePath: existsSync(win) ? win : undefined,
  args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu', '--mute-audio'],
})
const errors = []
async function open(q, width = 1340, height = 820, mobile = false) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: mobile, isMobile: mobile })
  const page = await context.newPage()
  page.on('pageerror', (err) => {
    console.error(err.message)
    errors.push(err.message)
  })
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      console.log(msg.text().slice(0, 400))
      errors.push(msg.text())
    }
  })
  await page.goto('http://127.0.0.1:5421/' + q)
  await page.waitForFunction(() => window.ready, null, { timeout: 30000 })
  await page.waitForTimeout(650)
  return page
}
const shot = (page, id) => page.screenshot({ path: out + '/' + id + '.png' })
const check = (page, f) => page.waitForFunction(f, null, { timeout: 4000 })
const mode = process.argv[2]
try {
  if (!mode || mode === 'pair') {
    const pair = Date.now()
    const rx = await open('?role=guest&pair=' + pair)
    // Same browser context for a local, two-page XRift event double.
    const tx = await rx.context().newPage()
    tx.on('pageerror', (e) => errors.push(e.message))
    await tx.goto('http://127.0.0.1:5421/?role=sender&pair=' + pair)
    await tx.waitForFunction(() => window.ready)
    await rx.getByText('子機 01 をつかむ').click()
    await check(rx, () => !!window.lab.here)
    const session = await rx.evaluate(() => window.lab.here)
    await tx.getByText('子機 02 をつかむ').click()
    await rx.evaluate(() => window.dispatchEvent(new Event('blur')))
    assert.equal(await rx.evaluate(() => document.hidden), false)
    await tx.getByText(/PUSH TO TALK/).hover()
    await tx.mouse.down()
    await check(tx, () => window.lab.sent.at(-1)?.kind === 'talk')
    await rx.waitForTimeout(950)
    const result = await rx.evaluate(() => ({
      last: window.lab.sent.at(-1)?.kind,
      rx: window.lab.receiving,
      voice: window.lab.voice,
    }))
    console.log('Visible guest after blur', result)
    await shot(rx, 'paired-guest')
    await tx.mouse.up()
    assert.equal(result.rx, 'Aoi')
    assert.equal(await rx.evaluate(() => window.lab.here), session)
    await check(rx, () => !window.lab.receiving)
    assert.deepEqual(await rx.evaluate(() => window.lab.voice), ['set Aoi', 'clear Aoi'])
    // Reverse direction. A lost mouseup must not leave a guest transmitting.
    await rx.evaluate(() => window.dispatchEvent(new Event('focus')))
    await rx.getByText(/PUSH TO TALK/).hover()
    await rx.mouse.down()
    await check(tx, () => window.lab.receiving === 'Guest')
    await rx.evaluate(() => window.dispatchEvent(new Event('blur')))
    await check(tx, () => !window.lab.receiving)
    await rx.waitForTimeout(780)
    assert.equal(await rx.evaluate(() => window.lab.sent.at(-1)?.kind), 'idle')
    assert.equal(await rx.evaluate(() => window.lab.here), session)
    assert.deepEqual(await tx.evaluate(() => window.lab.voice), ['set Guest', 'clear Guest'])
    await rx.mouse.up()
    console.log('Transmitter blur stopped PTT and retained the session')
    await tx.close()
    await rx.close()
  }
  if (!mode || mode === 'lab') {
    const thumb = await open('?shot', 512, 512)
    await thumb.screenshot({ path: 'public/thumbnail.png' })
    await thumb.close()
    const preview = await open('?preview')
    await preview.evaluate(() => window.pulse(0, 'talk', 0))
    assert.deepEqual(await preview.evaluate(() => [window.lab.voice, window.lab.sent]), [[], []])
    await preview.close()
    const p = await open('')
    await shot(p, 'dock')
    await p.evaluate(() => window.pulse(0, 'talk', 0))
    assert.deepEqual(await p.evaluate(() => window.lab.voice), [])
    assert.deepEqual(await p.evaluate(() => window.lab.sent), [])
    await p.getByText('子機 01 をつかむ').click()
    await p.waitForTimeout(450)
    await shot(p, 'held')
    await p.getByText('CH 1', { exact: true }).click()
    await check(p, () => window.lab.receiving === 'Aoi')
    await p.waitForTimeout(300)
    await shot(p, 'rx')
    const button = p.getByText(/PUSH TO TALK/)
    await button.click()
    await check(p, () => !window.lab.receiving)
    await p.getByText('ALL', { exact: true }).click()
    await check(p, () => window.lab.receiving === 'Aoi')
    await p.getByText('停止', { exact: true }).click()
    await check(p, () => !window.lab.receiving)
    await p.getByText('個別', { exact: true }).click()
    await check(p, () => window.lab.receiving === 'Aoi')
    await p.waitForTimeout(250)
    await shot(p, 'direct')
    await p.getByText('停止', { exact: true }).click()
    await check(p, () => !window.lab.receiving)
    await p.waitForTimeout(220)
    await shot(p, 'confirm-reply')
    await button.hover()
    await p.mouse.down()
    await p.waitForTimeout(550)
    await p.mouse.up()
    assert.equal(await p.evaluate(() => window.lab.sent.some((e) => e.kind === 'talk')), false)
    await button.click()
    await p.mouse.down()
    await check(
      p,
      () => window.lab.sent.at(-1)?.kind === 'talk' && window.lab.sent.at(-1)?.to === 'demo00000000',
    )
    await p.waitForTimeout(230)
    await shot(p, 'tx')
    await p.mouse.up()
    await check(p, () => window.lab.sent.at(-1)?.kind === 'idle')
    await p.getByText('ALL', { exact: true }).click()
    await check(p, () => window.lab.receiving === 'Aoi')
    const heldSession = await p.evaluate(() => window.lab.here)
    await p.evaluate(() => window.dispatchEvent(new Event('blur')))
    await p.waitForTimeout(750)
    assert.equal(await p.evaluate(() => window.lab.receiving), 'Aoi')
    assert.equal(await p.evaluate(() => window.lab.here), heldSession)
    await p.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    await check(p, () => !window.lab.receiving && window.lab.sent.at(-1)?.kind === 'leave')
    await p.evaluate(() => window.dispatchEvent(new Event('pageshow')))
    await p.waitForTimeout(300)
    assert.equal(await p.evaluate(() => window.lab.receiving), '')
    await button.hover()
    await p.mouse.down()
    await p.waitForTimeout(520)
    assert.equal(await p.evaluate(() => window.lab.sent.at(-1)?.kind), 'idle')
    await p.mouse.up()
    await button.click()
    await p.mouse.down()
    await check(p, () => window.lab.sent.at(-1)?.kind === 'talk')
    await p.evaluate(() => window.dispatchEvent(new Event('pointercancel')))
    await check(p, () => window.lab.sent.at(-1)?.kind === 'idle')
    await p.mouse.up()
    await p.getByText('停止', { exact: true }).click()
    await p.waitForTimeout(220)
    await p.getByText('ALL', { exact: true }).click()
    await check(p, () => window.lab.receiving === 'Aoi')
    await p.getByText('子機を手放す').click()
    await check(p, () => !window.lab.receiving && window.lab.sent.at(-1)?.kind === 'leave')
    console.log('Lab OK', await p.evaluate(() => window.lab.voice))
    await p.close()
    const mobile = await open('', 390, 844, true)
    await mobile.getByText('子機 01 をつかむ').tap()
    await mobile.waitForTimeout(300)
    await shot(mobile, 'mobile')
    await mobile.close()
  }
  if (!mode || mode === 'pc') {
    const p = await open('?room')
    await p.waitForTimeout(1000)
    await p.mouse.click(610, 370)
    await p.waitForTimeout(550)
    await p.keyboard.press('g')
    await p.waitForTimeout(500)
    console.log(
      'SDK PC',
      await p.evaluate(() => ({ pointerLock: !!document.pointerLockElement, held: window.lab.realHold })),
    )
    await shot(p, 'room-pc')
    await p.close()
  }
  if (!mode || mode === 'room') {
    const p = await open('?room', 1240, 740, true)
    await p.waitForTimeout(1200)
    console.log((await p.locator('body').innerText()).slice(0, 250))
    await shot(p, 'room')
    await p.getByText('掴む', { exact: true }).tap({ timeout: 3500 })
    await check(p, () => window.lab.realHold && !!window.lab.here)
    await p.waitForTimeout(400)
    await shot(p, 'room-held')
    const use = p.getByText('使う', { exact: true })
    await use.tap({ timeout: 3000 })
    const rect = await use.boundingBox()
    const cdp = await p.context().newCDPSession(p)
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }],
    })
    await check(p, () => window.lab.sent.at(-1)?.kind === 'talk' && window.lab.sent.at(-1)?.to === 2)
    await shot(p, 'room-tx')
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await check(p, () => window.lab.sent.at(-1)?.kind === 'idle')
    await p.getByText('離す', { exact: true }).tap({ timeout: 3000 })
    await check(p, () => !window.lab.realHold && window.lab.sent.at(-1)?.kind === 'leave')
    await p.waitForTimeout(250)
    await shot(p, 'room-drop')
    console.log('SDK touch OK', await p.evaluate(() => window.lab.sent.map((p) => p.kind)))
    await p.close()
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
