/** Helpers for user-supplied offline map files (.pmtiles). Pure, so they are unit-tested without a server. */

export const MAP_UPLOAD_MAX_BYTES = 64 * 1024 * 1024 * 1024 // 64 GiB; a whole-planet file is about 120 GiB, regions are far smaller

export function isMapFilename(name: string): boolean {
  return /\.pmtiles$/i.test(name || '')
}

/** A PMTiles v3 archive starts with the 7 ASCII bytes "PMTiles" followed by the version byte 3. */
export function isPmtilesHeader(buf: Uint8Array): boolean {
  if (buf.length < 8) return false
  const magic = [0x50, 0x4d, 0x54, 0x69, 0x6c, 0x65, 0x73]
  return magic.every((b, i) => buf[i] === b) && buf[7] === 3
}

/** Safe on-disk name: no folders, no odd characters, always lower-case ".pmtiles". */
export function sanitizeMapFilename(filename: string): string {
  const base = (filename || '').split(/[\\/]/).pop() || ''
  let stem = base
    .replace(/\.pmtiles$/i, '')
    .normalize('NFKD')
    .replace(/[^\w.\- ]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._\-]+/, '')
    .trim()
  if (!stem) stem = 'custom-map'
  if (stem.length > 120) stem = stem.slice(0, 120)
  return `${stem}.pmtiles`
}

export function uniqueMapFilename(name: string, existing: Set<string>): string {
  if (!existing.has(name)) return name
  const stem = name.replace(/\.pmtiles$/, '')
  for (let i = 2; i < 10000; i++) {
    const c = `${stem}-${i}.pmtiles`
    if (!existing.has(c)) return c
  }
  return `${stem}-${Date.now()}.pmtiles`
}
