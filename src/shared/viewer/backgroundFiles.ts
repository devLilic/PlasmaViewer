export const backgroundExtensions = ['bmp', 'gif', 'jpeg', 'jpg', 'png', 'webp', 'mp4'] as const

export function isSupportedBackgroundFile(name: string) {
  const extension = /\.([^.\\/]+)$/.exec(name)?.[1].toLowerCase()
  return extension !== undefined && (backgroundExtensions as readonly string[]).includes(extension)
}
