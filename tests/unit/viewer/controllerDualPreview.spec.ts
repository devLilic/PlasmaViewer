import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => {
  const windows: any[] = []
  const defaultDisplays = [
    { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 }, size: { width: 1920, height: 1080 } },
    { id: 2, bounds: { x: 1920, y: 0, width: 1280, height: 1024 }, workArea: { x: 1920, y: 0, width: 1280, height: 984 }, size: { width: 1280, height: 1024 } },
  ]
  const displays = [...defaultDisplays]
  const nativeOrderEvents: number[] = []
  const displayEvents = new Map<string, () => void | Promise<void>>()

  class MockBrowserWindow {
    private readonly listeners = new Map<string, Array<{ callback: (...args: any[]) => void; once: boolean }>>()
    options: any
    bounds = { x: 0, y: 0, width: 1280, height: 720 }
    visible = false
    fullscreen = false
    fullscreenEnterDelayMs = 0
    fullscreenExitDelayMs = 0
    destroyed = false
    alwaysOnTop = false
    webContents = { send: vi.fn() }
    loadURL = vi.fn(async () => undefined)
    loadFile = vi.fn(async () => undefined)
    setIgnoreMouseEvents = vi.fn()
    setTitle = vi.fn()
    setAlwaysOnTop = vi.fn((value: boolean) => { this.alwaysOnTop = value })
    setMovable = vi.fn()
    setBounds = vi.fn((bounds: typeof this.bounds) => { this.bounds = { ...bounds } })
    setFullScreen = vi.fn((fullscreen: boolean) => {
      if (fullscreen) {
        const enter = () => {
          this.fullscreen = true
          this.emit('enter-full-screen')
        }
        if (this.fullscreenEnterDelayMs > 0) setTimeout(enter, this.fullscreenEnterDelayMs)
        else queueMicrotask(enter)
      } else {
        const leave = () => {
          this.fullscreen = false
          this.emit('leave-full-screen')
        }
        if (this.fullscreenExitDelayMs > 0) setTimeout(leave, this.fullscreenExitDelayMs)
        else queueMicrotask(leave)
      }
    })
    showInactive = vi.fn(() => { this.visible = true })
    hide = vi.fn(() => { this.visible = false })
    moveTop = vi.fn(() => { nativeOrderEvents.push(windows.indexOf(this)) })
    isFullScreen = vi.fn(() => this.fullscreen)
    isAlwaysOnTop = vi.fn(() => this.alwaysOnTop)
    isVisible = vi.fn(() => this.visible)
    isDestroyed = vi.fn(() => this.destroyed)
    getBounds = vi.fn(() => ({ ...this.bounds }))

    constructor(options?: any) {
      this.options = options
      windows.push(this)
    }

    on(event: string, callback: (...args: any[]) => void) {
      const listeners = this.listeners.get(event) ?? []
      listeners.push({ callback, once: false })
      this.listeners.set(event, listeners)
      return this
    }

    once(event: string, callback: (...args: any[]) => void) {
      const listeners = this.listeners.get(event) ?? []
      listeners.push({ callback, once: true })
      this.listeners.set(event, listeners)
      return this
    }

    removeListener(event: string, callback: (...args: any[]) => void) {
      this.listeners.set(event, (this.listeners.get(event) ?? []).filter(listener => listener.callback !== callback))
      return this
    }

    emit(event: string, ...args: any[]) {
      const listeners = this.listeners.get(event) ?? []
      for (const listener of [...listeners]) {
        listener.callback(...args)
        if (listener.once) this.removeListener(event, listener.callback)
      }
      return listeners.length > 0
    }
  }

  return {
    isPackaged: false,
    windows,
    defaultDisplays,
    displays,
    nativeOrderEvents,
    displayEvents,
    MockBrowserWindow,
    getPath: vi.fn(() => ''),
    quit: vi.fn(),
    showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] as string[] })),
    showMessageBox: vi.fn(async (..._args: any[]) => ({ response: 0 })),
    fetch: vi.fn(async () => ({ ok: true, status: 200, headers: { get: () => 'image/png' } })),
    protocolHandle: vi.fn(),
  }
})

vi.mock('electron', () => ({
  app: { get isPackaged() { return electron.isPackaged }, getPath: electron.getPath, getVersion: () => '1.0.2', quit: electron.quit },
  BrowserWindow: electron.MockBrowserWindow,
  dialog: { showOpenDialog: electron.showOpenDialog, showMessageBox: electron.showMessageBox },
  nativeImage: { createFromPath: () => ({ isEmpty: () => false }) },
  net: { fetch: electron.fetch },
  screen: {
    on: vi.fn((event: string, listener: () => void | Promise<void>) => electron.displayEvents.set(event, listener)),
    getPrimaryDisplay: () => electron.displays[0],
    getAllDisplays: () => electron.displays,
  },
  protocol: { handle: electron.protocolHandle },
}))

vi.mock('../../../electron/main/bootstrap/paths', () => ({
  indexHtmlPath: 'index.html',
  VITE_DEV_SERVER_URL: 'http://127.0.0.1:7777/',
  preloadPath: 'preload.js',
}))

vi.mock('../../../electron/main/security/windowFactory', () => ({
  createSecureBrowserWindow: (options: unknown) => new electron.MockBrowserWindow(options),
}))

describe('viewer controller dual preview behavior', () => {
  let storageDir: string
  let controller: InstanceType<typeof import('../../../electron/main/viewer/viewerController').ViewerController>
  let sourceImage: string
  let backgroundImage: string
  let showSequence = 0

  beforeEach(async () => {
    vi.clearAllMocks()
    electron.windows.splice(0)
    electron.nativeOrderEvents.splice(0)
    electron.displayEvents.clear()
    electron.displays.splice(0, electron.displays.length, ...electron.defaultDisplays)
    electron.isPackaged = false
    showSequence = 0
    electron.showOpenDialog.mockReset().mockResolvedValue({ canceled: true, filePaths: [] })
    electron.showMessageBox.mockReset().mockResolvedValue({ response: 0 })
    electron.fetch.mockReset().mockResolvedValue({ ok: true, status: 200, headers: { get: () => 'image/png' } })
    electron.quit.mockReset()
    electron.getPath.mockReset()
    electron.getPath.mockImplementation(() => storageDir)
    storageDir = mkdtempSync(path.join(tmpdir(), 'pv-controller-'))
    sourceImage = path.join(storageDir, 'onair.png')
    backgroundImage = path.join(storageDir, 'background.png')
    writeFileSync(sourceImage, 'onair')
    writeFileSync(backgroundImage, 'background')
    const module = await import('../../../electron/main/viewer/viewerController')
    controller = new module.ViewerController()
    await controller.createWindows()
  })

  afterEach(() => {
    rmSync(storageDir, { recursive: true, force: true })
  })

  async function addBackground() {
    electron.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [backgroundImage] })
    await controller.importBackgrounds()
    return controller.getState().backgrounds.at(-1)!
  }

  async function showOnAir(imageId = 41) {
    return controller.execute({
      id: `show-command-${++showSequence}-${imageId}`,
      version: 1,
      timestamp: new Date().toISOString(),
      type: 'show',
      payload: {
        image: { imageId, articleId: imageId + 1, title: 'Știrea serii', url: 'https://plasma.test/onair.png', source: null },
        transform: { brightness: 100, contrast: 100, saturation: 100, zoom: 1, panX: 0, panY: 0, flipX: false },
      },
    })
  }

  it('keeps a previously enabled Background hidden at development startup until explicitly shown', async () => {
    const background = await addBackground()
    controller.showFr3()
    electron.windows.splice(0)
    const { ViewerController } = await import('../../../electron/main/viewer/viewerController')
    const restarted = new ViewerController()
    await restarted.createWindows()
    expect(restarted.getState().fr3).toMatchObject({ enabled: true, visible: false, activeBackgroundId: background.id })
    expect(electron.windows[2].setFullScreen).not.toHaveBeenCalledWith(true)
    restarted.showFr3()
    expect(restarted.getState().fr3.visible).toBe(true)
  })

  it('saves Plasme display modes while hidden and applies them only when output is shown', async () => {
    const output = electron.windows[1]
    output.setFullScreen.mockClear()
    output.setBounds.mockClear()
    await controller.updateWindow({ fullscreen: false })
    await controller.updateWindow({ fullscreen: true })
    expect(output.setFullScreen).not.toHaveBeenCalled()
    expect(output.setBounds).not.toHaveBeenCalled()
    expect(controller.getState()).toMatchObject({ visible: false, window: { fullscreen: true } })
    await showOnAir()
    expect(output.isVisible()).toBe(true)
    expect(output.isFullScreen()).toBe(true)
    await controller.updateWindow({ fullscreen: false })
    expect(output.isVisible()).toBe(true)
    expect(output.isFullScreen()).toBe(false)
    controller.hide()
    output.setFullScreen.mockClear()
    await controller.updateWindow({ fullscreen: true })
    expect(output.isVisible()).toBe(false)
    expect(output.setFullScreen).not.toHaveBeenCalled()
  })

  it('forces Plasme and Background activations to windowed mode in dev on a single display', async () => {
    electron.displays.splice(0, electron.displays.length, electron.defaultDisplays[0])
    await controller.updateWindow({ fullscreen: true })
    const background = await addBackground()
    await controller.selectBackground(background.id)

    const output = electron.windows[1]
    const fr3 = electron.windows[2]
    await showOnAir()
    expect(controller.getState().window.fullscreen).toBe(false)
    expect(output.isFullScreen()).toBe(false)
    expect(output.isVisible()).toBe(true)
    expect(JSON.parse(readFileSync(path.join(storageDir, 'viewer-settings.json'), 'utf8')).window.fullscreen).toBe(true)

    controller.hide()
    expect(controller.getState().window.fullscreen).toBe(true)
    await controller.updateWindow({ fullscreen: true })
    await controller.showFr3()
    expect(fr3.isFullScreen()).toBe(false)
    expect(fr3.isVisible()).toBe(true)
    expect(fr3.getBounds()).toEqual({ x: 480, y: 270, width: 960, height: 540 })
  })

  it('keeps configured fullscreen activation in production or with multiple displays', async () => {
    await controller.updateWindow({ fullscreen: true })
    await showOnAir()
    expect(electron.windows[1].isFullScreen()).toBe(true)

    controller.hide()
    const background = await addBackground()
    await controller.selectBackground(background.id)
    await controller.showFr3()
    expect(electron.windows[2].isFullScreen()).toBe(true)
    controller.hideFr3()

    electron.displays.splice(0, electron.displays.length, electron.defaultDisplays[0])
    electron.isPackaged = true
    await controller.showFr3()
    expect(electron.windows[2].isFullScreen()).toBe(true)
  })

  it('keeps both outputs hidden after restart even when FR3 was enabled and FR2 was fullscreen', async () => {
    const background = await addBackground()
    await controller.selectBackground(background.id)
    await controller.showFr3()
    await controller.updateWindow({ fullscreen: true })

    electron.windows.splice(0)
    const module = await import('../../../electron/main/viewer/viewerController')
    controller = new module.ViewerController()
    await controller.createWindows()

    const [, output, fr3] = electron.windows
    expect(output.isVisible()).toBe(false)
    expect(fr3.isVisible()).toBe(false)
    expect(output.setFullScreen).not.toHaveBeenCalledWith(true)
    expect(fr3.setFullScreen).not.toHaveBeenCalledWith(true)
    expect(controller.getState()).toMatchObject({
      visible: false,
      activeImage: null,
      window: { fullscreen: true },
      fr3: { enabled: true, visible: false, activeBackgroundId: background.id },
    })
  })

  it('uses the local media protocol for Plasma images stored on this computer', async () => {
    const command = {
      id: `show-command-${++showSequence}-local`,
      version: 1 as const,
      timestamp: new Date().toISOString(),
      type: 'show' as const,
      payload: {
        image: { imageId: 51, articleId: 52, title: 'Imagine locală', url: 'https://plasma.test/viewer/media/52/51?signature=valid', source: sourceImage },
        transform: { brightness: 100, contrast: 100, saturation: 100, zoom: 1, panX: 0, panY: 0, flipX: false },
      },
    }

    const state = await controller.execute(command)

    expect(electron.fetch).not.toHaveBeenCalled()
    expect(state.activeImage).toMatchObject({
      articleId: 52,
      imageId: 51,
      source: sourceImage,
      url: expect.stringMatching(/^plasma-viewer-background:\/\/source\/[a-zA-Z0-9-]+$/),
    })
    const protocolHandler = electron.protocolHandle.mock.calls[0][1]
    const response = await protocolHandler({ url: state.activeImage!.url })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(await response.text()).toBe('onair')
  })

  it('returns the configured default image asset for the plasma.test bridge', async () => {
    const background = await addBackground()
    await controller.selectBackground(background.id)
    await controller.showFr3()

    expect(controller.getDefaultImageAsset()).toEqual({ bytes: expect.any(Buffer), contentType: 'image/png' })
    expect(controller.getDefaultImageAsset()?.bytes.toString()).toBe('background')
  })

  it('imports and restores MP4 backgrounds and serves video ranges through the managed protocol', async () => {
    const image = await addBackground()
    await controller.showFr3()
    const source = path.join(storageDir, 'Retrospectiva.MP4')
    writeFileSync(source, 'video bytes')
    electron.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [source, backgroundImage] })

    const imported = await controller.importBackgrounds()
    expect(imported.backgrounds).toHaveLength(3)
    const video = imported.backgrounds.find(item => item.kind === 'video')!
    expect(video).toMatchObject({ name: 'Retrospectiva', available: true, kind: 'video' })
    expect(imported.fr3).toMatchObject({ selectedBackgroundId: video.id, activeBackgroundId: image.id })
    expect(electron.showOpenDialog).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
      filters: [expect.objectContaining({ extensions: expect.arrayContaining(['png', 'mp4']) })],
    }))

    const shown = controller.showFr3()
    expect(shown.fr3).toMatchObject({ activeBackgroundId: video.id, visible: true })
    expect(shown.defaultImage).toBeNull()
    expect(controller.getDefaultImageAsset()).toBeNull()
    expect(controller.getDefaultImageSourcePath()).toBeNull()

    const handler = electron.protocolHandle.mock.calls[0][1]
    const full = await handler(new Request(video.url))
    expect(full.status).toBe(200)
    expect(full.headers.get('content-type')).toBe('video/mp4')
    expect(await full.text()).toBe('video bytes')
    const partial = await handler(new Request(video.url, { headers: { Range: 'bytes=6-' } }))
    expect(partial.status).toBe(206)
    expect(partial.headers.get('content-range')).toBe('bytes 6-10/11')
    expect(await partial.text()).toBe('bytes')
    const suffix = await handler(new Request(video.url, { headers: { Range: 'bytes=-5' } }))
    expect(suffix.headers.get('content-range')).toBe('bytes 6-10/11')
    expect(await suffix.text()).toBe('bytes')
    const invalid = await handler(new Request(video.url, { headers: { Range: 'bytes=11-' } }))
    expect(invalid.status).toBe(416)
    expect(invalid.headers.get('content-range')).toBe('bytes */11')
    const legacy = await handler(new Request('plasma-viewer-background://current/image'))
    expect(legacy.status).toBe(404)

    const { ViewerController } = await import('../../../electron/main/viewer/viewerController')
    const restored = new ViewerController().getState()
    expect(restored.backgrounds).toEqual(imported.backgrounds)
    expect(restored.fr3).toMatchObject({ selectedBackgroundId: video.id, activeBackgroundId: video.id, visible: false })
    expect(readFileSync(source, 'utf8')).toBe('video bytes')
  })

  it('sends the configured default image to FR2 for an article without an image', async () => {
    const background = await addBackground()
    await controller.selectBackground(background.id)
    await controller.showFr3()
    const state = await controller.execute({
      id: `show-default-command-${++showSequence}`,
      version: 1,
      timestamp: new Date().toISOString(),
      type: 'show-default',
      payload: { articleId: 72, title: 'Material fără imagine', transform: { brightness: 100, contrast: 100, saturation: 100, zoom: 1, panX: 0, panY: 0, flipX: false } },
    })

    expect(state.activeImage).toMatchObject({ articleId: 72, imageId: 0, title: 'Material fără imagine', source: controller.getDefaultImageSourcePath() })
    expect(state.activeImage?.url).toMatch(/^plasma-viewer-background:\/\/source\//)
  })

  it('applies a newly selected background immediately while FR3 is live', async () => {
    const first = await addBackground()
    const second = await addBackground()

    await controller.selectBackground(first.id)
    await controller.showFr3()
    expect(controller.getState().fr3).toMatchObject({ selectedBackgroundId: first.id, activeBackgroundId: first.id, visible: true })

    await controller.selectBackground(second.id)
    expect(controller.getState().fr3).toMatchObject({
      selectedBackgroundId: second.id,
      activeBackgroundId: second.id,
      visible: true,
    })
    expect(controller.getState().backgrounds.find((item) => item.id === second.id)?.available).toBe(true)
  })

  it('keeps preview selection separate from the live background while FR3 is hidden', async () => {
    const first = await addBackground()
    const second = await addBackground()

    await controller.selectBackground(first.id)
    await controller.showFr3()
    controller.hideFr3()

    await controller.selectBackground(second.id)
    expect(controller.getState().fr3).toMatchObject({
      selectedBackgroundId: second.id,
      activeBackgroundId: first.id,
      visible: false,
    })
  })

  it('keeps FR2 and FR3 transforms independent and does not touch native window geometry for sliders', async () => {
    const entry = await addBackground()
    await controller.selectBackground(entry.id)
    await controller.showFr3()
    await showOnAir()
    const [control, output, fr3] = electron.windows
    const nativeMutations = () => [output, fr3].flatMap((window) => [
      window.setBounds.mock.calls.length,
      window.setFullScreen.mock.calls.length,
      window.moveTop.mock.calls.length,
    ])
    const before = nativeMutations()

    await controller.updateTransform({ brightness: 123, contrast: 100, saturation: 100, zoom: 1, panX: 0, panY: 0, flipX: false })
    await controller.updateFr3({ transform: { brightness: 82, contrast: 111, saturation: 120 } })

    expect(controller.getState().transform.brightness).toBe(123)
    expect(controller.getState().fr3.transform.brightness).toBe(82)
    expect(controller.getState().transform.contrast).toBe(100)
    expect(nativeMutations()).toEqual(before)
    expect(control).toBeDefined()
  })

  it('leaves native bounds, fullscreen and z-order untouched when the same FR2 show repeats', async () => {
    await showOnAir()
    const output = electron.windows[1]
    const counts = () => [output.setBounds.mock.calls.length, output.setFullScreen.mock.calls.length, output.moveTop.mock.calls.length]
    const before = counts()

    await showOnAir()

    expect(counts()).toEqual(before)
  })

  it('keeps FR2 and FR3 on one common display through both compatibility selectors', async () => {
    const entry = await addBackground()
    await controller.updateWindow({ displayId: '1', fullscreen: false })
    expect(controller.getState()).toMatchObject({ window: { displayId: '1' }, fr3: { displayId: '1' } })

    await controller.updateFr3({ displayId: '2' })
    expect(controller.getState()).toMatchObject({ window: { displayId: '2' }, fr3: { displayId: '2' } })
    await controller.updateFr3({ displayId: null })
    expect(controller.getState()).toMatchObject({ window: { displayId: '1' }, fr3: { displayId: '1' } })
    await controller.selectBackground(entry.id)
    await controller.showFr3()
    await controller.updateWindow({ displayId: '1', fullscreen: true })
    const state = controller.getState()

    expect(state.window).toMatchObject({ displayId: '1', fullscreen: true })
    expect(state.fr3).toMatchObject({ displayId: '1', activeBackgroundId: entry.id, visible: true })
    expect(electron.windows[1].isVisible()).toBe(false)
    expect(electron.windows[2].getBounds()).toEqual(electron.displays[0].bounds)
    expect(electron.windows[2].isVisible()).toBe(true)
  })

  it('imports dropped files through the same background library and rejects invalid paths', async () => {
    const state = await controller.importBackgroundFiles([sourceImage, backgroundImage])
    expect(state.backgrounds.map(item => item.name)).toEqual(['onair', 'background'])
    expect(state.fr3.selectedBackgroundId).toBe(state.backgrounds[0].id)
    expect(JSON.parse(readFileSync(path.join(storageDir, 'viewer-settings.json'), 'utf8')).backgrounds).toHaveLength(2)
    await expect(controller.importBackgroundFiles(['relative.png'])).rejects.toThrow()
    await expect(controller.importBackgroundFiles([path.join(storageDir, 'missing.mp4')])).rejects.toThrow()
    expect(controller.getState().backgrounds).toHaveLength(2)
  })

  it('does not replace saved windowed bounds with hidden native window geometry on restart', async () => {
    const bounds = { x: 240, y: 130, width: 800, height: 450 }
    writeFileSync(path.join(storageDir, 'viewer-settings.json'), JSON.stringify({
      window: { displayId: '1', fullscreen: false, topmost: false, bounds, aspectMode: '16:9' },
    }))
    const { ViewerController } = await import('../../../electron/main/viewer/viewerController')
    const restarted = new ViewerController()
    await restarted.createWindows()
    const output = electron.windows[4]
    output.bounds = { x: 0, y: 0, width: 1280, height: 720 }
    output.emit('resize')
    output.emit('move')

    expect(restarted.getState().window.bounds).toEqual(bounds)
    expect(JSON.parse(readFileSync(path.join(storageDir, 'viewer-settings.json'), 'utf8')).window.bounds).toEqual(bounds)
    await restarted.execute({ id: 'restart-show', version: 1, timestamp: new Date().toISOString(), type: 'show', payload: {
      image: { imageId: 1, articleId: 2, title: 'Test', url: 'https://example.com/image.png', source: null }, transform: restarted.getState().transform,
    } })
    expect(output.getBounds()).toEqual(bounds)
  })

  it('restores saved windowed bounds only after leaving native fullscreen', async () => {
    const bounds = { x: 240, y: 130, width: 800, height: 450 }
    await controller.updateWindow({ displayId: '1', fullscreen: false, bounds, aspectMode: '16:9' })
    await showOnAir()
    await controller.updateWindow({ fullscreen: true })
    const output = electron.windows[1]
    const fullscreenWrites: unknown[] = []
    output.setBounds.mockImplementation((next: typeof bounds) => {
      if (output.isFullScreen()) fullscreenWrites.push(next)
      else output.bounds = { ...next }
    })
    await controller.updateWindow({ fullscreen: false })

    expect(fullscreenWrites).toEqual([])
    expect(output.getBounds()).toEqual(bounds)
    expect(controller.getState().window.bounds).toEqual(bounds)
    expect(JSON.parse(readFileSync(path.join(storageDir, 'viewer-settings.json'), 'utf8')).window.bounds).toEqual(bounds)
  })

  it('waits for Electron to finish a delayed fullscreen exit before reporting windowed mode', async () => {
    await showOnAir()
    const output = electron.windows[1]
    output.fullscreenExitDelayMs = 1_250
    vi.useFakeTimers()

    try {
      let completed = false
      const switching = controller.updateWindow({ fullscreen: false }).then(() => { completed = true })

      await vi.advanceTimersByTimeAsync(1_100)
      expect(completed).toBe(false)
      expect(output.isFullScreen()).toBe(true)

      await vi.advanceTimersByTimeAsync(200)
      await switching

      expect(output.isFullScreen()).toBe(false)
      expect(controller.getState().window.fullscreen).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('waits for Electron to finish a delayed fullscreen entry before reporting fullscreen mode', async () => {
    await showOnAir()
    await controller.updateWindow({ fullscreen: false })
    const output = electron.windows[1]
    output.fullscreenEnterDelayMs = 1_250
    vi.useFakeTimers()

    try {
      let completed = false
      const switching = controller.updateWindow({ fullscreen: true }).then(() => { completed = true })

      await vi.advanceTimersByTimeAsync(1_100)
      expect(completed).toBe(false)
      expect(output.isFullScreen()).toBe(false)

      await vi.advanceTimersByTimeAsync(200)
      await switching

      expect(output.isFullScreen()).toBe(true)
      expect(controller.getState().window.fullscreen).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('uses the legacy FR3 display when the persisted FR2 display is unavailable', async () => {
    writeFileSync(path.join(storageDir, 'viewer-settings.json'), JSON.stringify({
      window: { displayId: '99', fullscreen: false, topmost: false, bounds: null, aspectMode: 'free' },
      fr3: { enabled: false, displayId: '2', transform: {} },
    }))
    const { ViewerController } = await import('../../../electron/main/viewer/viewerController')

    const restored = new ViewerController().getState()

    expect(restored.window.displayId).toBe('2')
    expect(restored.fr3.displayId).toBe('2')
  })

  it('uses FR2 above FR3 by default and for equal output-order values', async () => {
    const entry = await addBackground()
    await controller.selectBackground(entry.id)
    await controller.showFr3()
    await showOnAir()

    expect(controller.getState().outputOrder).toEqual({ fr2: 3, fr3: 1 })
    expect(controller.getState().fr3.visible).toBe(false)

    await controller.updateOutputOrder({ fr2: 17, fr3: 17 })
    expect(controller.getState().outputOrder).toEqual({ fr2: 17, fr3: 17 })
    expect(controller.getState().fr3.visible).toBe(false)
  })

  it('raises FR2 over FR3 when both are windowed and visible', async () => {
    const entry = await addBackground()
    await controller.updateWindow({ fullscreen: false })
    await controller.selectBackground(entry.id)
    await controller.showFr3()
    await showOnAir()

    expect(controller.getState().fr3.visible).toBe(true)
    expect(electron.nativeOrderEvents.at(-1)).toBe(1)
  })

  it('keeps FR3 above fullscreen FR2 when explicitly assigned the higher order', async () => {
    const entry = await addBackground()
    await controller.updateWindow({ topmost: true })
    await controller.selectBackground(entry.id)
    await controller.showFr3()
    await controller.updateOutputOrder({ fr2: 1, fr3: 3 })
    await showOnAir()

    expect(controller.getState()).toMatchObject({
      window: { topmost: true, fullscreen: true },
      fr3: { visible: true },
      outputOrder: { fr2: 1, fr3: 3 },
    })
    expect(electron.windows[1].isAlwaysOnTop()).toBe(true)
    expect(electron.windows[2].isAlwaysOnTop()).toBe(true)
    expect(electron.nativeOrderEvents.at(-1)).toBe(2)

    await controller.updateOutputOrder({ fr2: 3, fr3: 1 })
    expect(controller.getState()).toMatchObject({ window: { topmost: true }, fr3: { visible: false } })
    expect(electron.windows[1].isAlwaysOnTop()).toBe(true)
    expect(electron.windows[2].isAlwaysOnTop()).toBe(false)
  })

  it('applies changed output order once and leaves bounds/fullscreen/z-order untouched for no-op updates and sliders', async () => {
    const entry = await addBackground()
    await controller.updateWindow({ fullscreen: false })
    await controller.selectBackground(entry.id)
    await controller.showFr3()
    await showOnAir()
    const defaultOrderEvents = [...electron.nativeOrderEvents]
    await controller.updateOutputOrder({ fr2: 4, fr3: 1 })
    expect(controller.getState().outputOrder).toEqual({ fr2: 4, fr3: 1 })
    expect(electron.nativeOrderEvents).toEqual(defaultOrderEvents)
    const [output, fr3] = electron.windows.slice(1)
    const structuralCounts = () => [output.setBounds.mock.calls.length, output.setFullScreen.mock.calls.length, fr3.setBounds.mock.calls.length, fr3.setFullScreen.mock.calls.length]
    const beforeChange = structuralCounts()

    await controller.updateOutputOrder({ fr2: 1, fr3: 3 })
    const orderEvents = [...electron.nativeOrderEvents]
    expect(orderEvents.at(-1)).toBe(2)
    const afterChange = structuralCounts()
    await controller.updateOutputOrder({ fr2: 1, fr3: 3 })
    await controller.updateTransform({ brightness: 120, contrast: 100, saturation: 100, zoom: 1, panX: 0, panY: 0, flipX: false })
    await controller.updateFr3({ transform: { brightness: 90 } })

    expect(afterChange).toEqual(beforeChange)
    expect(electron.nativeOrderEvents).toEqual(orderEvents)
    expect(structuralCounts()).toEqual(afterChange)
  })

  it('falls back from the removed common display and keeps both windows together on hotplug', async () => {
    electron.isPackaged = true
    const entry = await addBackground()
    await controller.updateWindow({ displayId: '1', fullscreen: false })
    await controller.selectBackground(entry.id)
    await controller.showFr3()
    const removedDisplayHandler = electron.displayEvents.get('display-removed')!
    electron.displays.splice(0, 1)

    await removedDisplayHandler()
    await vi.waitFor(() => expect(controller.getState().window.displayId).toBe('2'))
    await vi.waitFor(() => expect(electron.windows[2].getBounds().x).toBe(electron.displays[0].bounds.x))

    expect(controller.getState().fr3.displayId).toBe('2')
    expect(electron.windows[1].isVisible()).toBe(false)
    await showOnAir()
    expect(electron.windows[1].getBounds().x).toBe(electron.displays[0].bounds.x)
    expect(electron.windows[2].getBounds().x).toBe(electron.displays[0].bounds.x)
  })

  it('sets the native control window title to PlasmaVu and the current version', () => {
    expect(electron.windows[0].options.title).toBe('PlasmaVu (1.0.2)')

    const preventDefault = vi.fn()
    electron.windows[0].emit('page-title-updated', { preventDefault }, 'PlasmaVu')

    expect(preventDefault).toHaveBeenCalledOnce()
    expect(electron.windows[0].setTitle).toHaveBeenCalledWith('PlasmaVu (1.0.2)')
  })

  it('confirms quitting when FR3 is live even though FR2 has no onAIR image', async () => {
    const entry = await addBackground()
    await controller.selectBackground(entry.id)
    await controller.showFr3()
    electron.showMessageBox.mockResolvedValue({ response: 0 })
    const control = electron.windows[0]
    const preventDefault = vi.fn()

    control.emit('close', { preventDefault })
    await vi.waitFor(() => expect(electron.showMessageBox).toHaveBeenCalledTimes(1))

    expect(preventDefault).toHaveBeenCalledOnce()
    expect(electron.quit).not.toHaveBeenCalled()
    expect(controller.getState().fr3.visible).toBe(true)
  })

  it('restores FR2 above FR3 when the background moves to the same display', async () => {
    const entry = await addBackground()
    await controller.updateWindow({ displayId: '1', fullscreen: false })
    await controller.updateFr3({ displayId: '2' })
    await controller.selectBackground(entry.id)
    controller.showFr3()
    await showOnAir()
    const output = electron.windows[1]
    const previousMoves = output.moveTop.mock.calls.length
    await controller.updateFr3({ displayId: '1' })
    expect(output.moveTop.mock.calls.length).toBe(previousMoves + 1)
    expect(controller.getState().fr3.visible).toBe(true)
  })

  it('keeps FR3 visible when the compatible v1 hide command hides FR2', async () => {
    const entry = await addBackground()
    await controller.selectBackground(entry.id)
    await controller.showFr3()
    await showOnAir()
    await controller.execute({ id: 'hide-command-0001', version: 1, timestamp: new Date().toISOString(), type: 'hide' })

    expect(controller.getState()).toMatchObject({ visible: false, activeImage: null, fr3: { visible: true } })
    expect(electron.windows[1].isVisible()).toBe(false)
    expect(electron.windows[2].isVisible()).toBe(true)
  })

  it('migrates the legacy default image into the managed gallery and retains FR3 settings', async () => {
    writeFileSync(path.join(storageDir, 'viewer-settings.json'), JSON.stringify({
      window: { displayId: '1', fullscreen: false, topmost: false, bounds: null, aspectMode: 'free' },
      defaultImagePath: backgroundImage,
      transformDefaults: { brightness: 110, contrast: 90, saturation: 125 },
      fr3: { enabled: true, transform: { brightness: 83, contrast: 117, saturation: 142 } },
    }))
    const { ViewerController } = await import('../../../electron/main/viewer/viewerController')
    const migrated = new ViewerController().getState()

    expect(migrated.backgrounds).toHaveLength(1)
    expect(migrated.backgrounds[0]).toMatchObject({ name: 'background', available: true })
    expect(migrated.fr3).toMatchObject({
      enabled: true,
      selectedBackgroundId: migrated.backgrounds[0].id,
      activeBackgroundId: migrated.backgrounds[0].id,
      transform: { brightness: 83, contrast: 117, saturation: 142, zoom: 1, panX: 0, panY: 0, flipX: false },
    })
  })

  it('persists the newly applied background across startup', async () => {
    const first = await addBackground()
    const second = await addBackground()
    await controller.selectBackground(first.id)
    await controller.showFr3()
    await controller.selectBackground(second.id)
    const { ViewerController } = await import('../../../electron/main/viewer/viewerController')

    const restarted = new ViewerController().getState()

    expect(restarted.fr3.selectedBackgroundId).toBe(second.id)
    expect(restarted.fr3.activeBackgroundId).toBe(second.id)
  })

  it('does not allow removing the active gallery item while FR3 is covered by fullscreen FR2', async () => {
    const entry = await addBackground()
    await controller.selectBackground(entry.id)
    await controller.showFr3()
    await showOnAir()
    expect(controller.getState().fr3.visible).toBe(false)

    await expect(Promise.resolve().then(() => controller.removeBackground(entry.id))).rejects.toThrow()
    expect(electron.showMessageBox).not.toHaveBeenCalled()
    controller.hideFr3()
    electron.showMessageBox.mockResolvedValue({ response: 1 })
    await controller.removeBackground(entry.id)

    expect(controller.getState().fr3.activeBackgroundId).toBeNull()
    expect(controller.getState().backgrounds).toHaveLength(0)
  })

  it('rejects an unknown background before asking for confirmation', async () => {
    await expect(Promise.resolve().then(() => controller.removeBackground('missing-background'))).rejects.toThrow()

    expect(electron.showMessageBox).not.toHaveBeenCalled()
  })

  it('cancels a gallery removal without changing selection, persistence, or either file', async () => {
    const entry = await addBackground()
    await controller.selectBackground(entry.id)
    const managedCopy = path.join(storageDir, 'backgrounds', `${entry.id}.png`)
    const settingsPath = path.join(storageDir, 'viewer-settings.json')
    const persistedBefore = readFileSync(settingsPath, 'utf8')
    electron.showMessageBox.mockResolvedValue({ response: 0 })

    const result = await controller.removeBackground(entry.id)

    expect(result.fr3.selectedBackgroundId).toBe(entry.id)
    expect(result.backgrounds.find(item => item.id === entry.id)).toBeDefined()
    expect(readFileSync(settingsPath, 'utf8')).toBe(persistedBefore)
    expect(existsSync(managedCopy)).toBe(true)
    expect(existsSync(backgroundImage)).toBe(true)
    const [, options] = electron.showMessageBox.mock.calls[0]
    expect(options).toMatchObject({ type: 'warning', defaultId: 0, cancelId: 0, buttons: ['Anulează', expect.any(String)] })
    expect(`${options.message} ${options.detail}`).toContain(entry.name)
  })

  it('deletes the managed copy after confirmation while preserving the imported source', async () => {
    const entry = await addBackground()
    const managedCopy = path.join(storageDir, 'backgrounds', `${entry.id}.png`)
    electron.showMessageBox.mockResolvedValue({ response: 1 })

    const result = await controller.removeBackground(entry.id)

    expect(result.backgrounds.find(item => item.id === entry.id)).toBeUndefined()
    expect(result.fr3.selectedBackgroundId).toBeNull()
    expect(existsSync(managedCopy)).toBe(false)
    expect(existsSync(backgroundImage)).toBe(true)
  })

  it('rechecks the live guard after confirmation if the selected background became active', async () => {
    const live = await addBackground()
    const pendingRemoval = await addBackground()
    await controller.selectBackground(live.id)
    await controller.showFr3()
    let resolveDialog: ((value: { response: number }) => void) | undefined
    electron.showMessageBox.mockImplementationOnce(() => new Promise(resolve => { resolveDialog = resolve }))
    const managedCopy = path.join(storageDir, 'backgrounds', `${pendingRemoval.id}.png`)

    const removal = controller.removeBackground(pendingRemoval.id)
    await vi.waitFor(() => expect(electron.showMessageBox).toHaveBeenCalledOnce())
    await controller.selectBackground(pendingRemoval.id)
    controller.showFr3()
    resolveDialog!({ response: 1 })

    await expect(removal).rejects.toThrow()
    expect(existsSync(managedCopy)).toBe(true)
    expect(controller.getState().fr3.activeBackgroundId).toBe(pendingRemoval.id)
  })

  it('disconnects both live outputs before quitting after confirmation', async () => {
    const entry = await addBackground()
    await controller.selectBackground(entry.id)
    await controller.showFr3()
    await showOnAir()
    electron.showMessageBox.mockResolvedValue({ response: 1 })
    const [control, output, fr3] = electron.windows

    control.emit('close', { preventDefault: vi.fn() })
    await vi.waitFor(() => expect(electron.quit).toHaveBeenCalledOnce())

    expect(output.isVisible()).toBe(false)
    expect(fr3.isVisible()).toBe(false)
    expect(controller.getState()).toMatchObject({
      visible: false,
      activeImage: null,
      fr3: { enabled: true, visible: false, activeBackgroundId: entry.id },
    })
  })
})
