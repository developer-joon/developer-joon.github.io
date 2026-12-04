import { isAbsolute, relative, sep } from 'node:path'
import type { UserConfig } from 'vite'

export const getViteInputPaths = (config: UserConfig, root: string): string[] => {
  const input = config.build?.rollupOptions?.input
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Vite rollup input must be a named input object')
  }

  return Object.values(input).map((inputPath) => {
    if (typeof inputPath !== 'string' || !isAbsolute(inputPath)) {
      throw new TypeError('Vite rollup input paths must be absolute strings')
    }
    return `./${relative(root, inputPath).split(sep).join('/')}`
  })
}
