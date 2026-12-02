/**
 * Helpers for the "Add your books" library feature.
 *
 * User-owned e-books are streamed into storage/books-inbox. The Books app (Calibre-Web
 * Automated, service nomad_calibreweb) watches that folder as /cwa-book-ingest, imports each
 * file into the Calibre library at storage/books, converts formats as configured, and then
 * deletes the file from the inbox. Keep this file free of Adonis imports so it stays unit-testable.
 */

// Extensions CWA/Calibre can ingest that we accept from the browser. Kept deliberately to
// document/e-book formats; archives other than comic archives are rejected.
export const LIBRARY_ALLOWED_EXTENSIONS = [
  'pdf', 'epub', 'kepub', 'mobi', 'azw', 'azw3', 'azw4', 'fb2', 'djvu', 'djv',
  'cbz', 'cbr', 'cb7', 'cbc', 'txt', 'txtz', 'rtf', 'docx', 'odt', 'html', 'htm', 'htmlz',
  'lit', 'lrf', 'pdb', 'pml', 'prc', 'rb', 'snb', 'tcr', 'chm',
] as const

// 1 GiB per file is plenty for scanned PDFs and comics while still stopping a runaway upload.
export const LIBRARY_MAX_FILE_BYTES = 1024 * 1024 * 1024

export function libraryExtension(filename: string): string | null {
  const m = /\.([A-Za-z0-9]{1,6})$/.exec(filename.trim())
  return m ? m[1].toLowerCase() : null
}

export function isAllowedLibraryFile(filename: string): boolean {
  const ext = libraryExtension(filename)
  if (ext === null) return false
  // Reject bare dotfiles like ".pdf": there must be a real name in front of the extension.
  const stem = filename.trim().slice(0, -(ext.length + 1)).replace(/^.*[\\/]/, '').replace(/\./g, '')
  return stem.length > 0 && (LIBRARY_ALLOWED_EXTENSIONS as readonly string[]).includes(ext)
}

/**
 * Make a client filename safe for the inbox: keep letters, digits, dot, dash, underscore and
 * spaces (Calibre uses the name as a title fallback, so spaces are worth keeping), strip any
 * path, collapse runs, and never return a dotfile or an empty name.
 */
export function sanitizeLibraryFilename(filename: string): string {
  const base = filename.split(/[\\/]/).pop() || ''
  let clean = base
    .normalize('NFKD')
    .replace(/[^\w.\- ]+/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/_+/g, '_')
    .trim()
  clean = clean.replace(/^\.+/, '')
  if (!clean || clean.startsWith('.')) clean = 'book'
  if (clean.length > 180) {
    const ext = libraryExtension(clean)
    clean = clean.slice(0, 170).trim() + (ext ? `.${ext}` : '')
  }
  return clean
}

/** Pick a name that doesn't collide with existing inbox files: "Name (2).pdf", "Name (3).pdf"... */
export function uniqueLibraryFilename(name: string, existing: Set<string>): string {
  if (!existing.has(name)) return name
  const ext = libraryExtension(name)
  const stem = ext ? name.slice(0, -(ext.length + 1)) : name
  for (let i = 2; i < 10000; i++) {
    const candidate = `${stem} (${i})${ext ? '.' + ext : ''}`
    if (!existing.has(candidate)) return candidate
  }
  return `${stem}-${Date.now()}${ext ? '.' + ext : ''}`
}
