import { describe, expect, it } from 'vitest'
import { backgroundExtensions, isSupportedBackgroundFile } from '../../../src/shared/viewer/backgroundFiles'
import { getBackgroundFormat } from '../../../electron/main/viewer/viewerBackgroundFormats'

describe('background file extensions', () => {
  it('accepts the same image and video formats as the native importer', () => {
    for (const extension of backgroundExtensions) {
      const name = `Stage.${extension.toUpperCase()}`
      expect(isSupportedBackgroundFile(name)).toBe(true)
      expect(getBackgroundFormat(name)).not.toBeNull()
    }
  })

  it('rejects unsupported files and directory names with a supported suffix', () => {
    for (const name of ['stage.mov', 'stage.txt', 'stage.png.exe', 'folder.png/file', 'no-extension']) {
      expect(isSupportedBackgroundFile(name)).toBe(false)
    }
  })
})
