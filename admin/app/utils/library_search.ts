/** Pure helpers for the offline library full-text search. No Adonis or database imports, so they stay unit-testable. */

export const SEARCH_CHUNK_CHARS = 1200
export const SEARCH_MAX_TERMS = 8
export const SEARCH_EXTENSIONS = ['pdf', 'epub', 'txt'] as const
export const SEARCH_MAX_FILE_BYTES = 300 * 1024 * 1024 // bigger scans are skipped, not loaded into memory

/** Turns what a person typed into a safe FTS5 query: every word quoted, the last one a prefix match. null = nothing to search. */
export function buildFtsQuery(input: string): string | null {
  const words = (String(input || '').normalize('NFKC').match(/[\p{L}\p{N}]+/gu) || []).slice(0, SEARCH_MAX_TERMS)
  if (!words.length) return null
  return words.map((w, i) => `"${w.toLowerCase()}"${i === words.length - 1 ? '*' : ''}`).join(' AND ')
}

/** Splits text into chunks of about `size` characters, cutting at word boundaries. */
export function chunkText(text: string, size = SEARCH_CHUNK_CHARS): string[] {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  const out: string[] = []
  let cur = ''
  for (const w of words) {
    if (cur && cur.length + 1 + w.length > size) {
      out.push(cur)
      cur = w
    } else {
      cur = cur ? `${cur} ${w}` : w
    }
  }
  if (cur) out.push(cur)
  return out
}

export function searchExtension(path: string): (typeof SEARCH_EXTENSIONS)[number] | null {
  const m = /\.([A-Za-z0-9]{1,6})$/.exec(path)
  const ext = m ? m[1].toLowerCase() : ''
  return (SEARCH_EXTENSIONS as readonly string[]).includes(ext) ? (ext as any) : null
}

/** "Author/Title (12)/file.epub" -> { title: "Title", author: "Author" } (Calibre's folder layout); otherwise the file name. */
export function titleFromPath(relPath: string): { title: string; author: string | null } {
  const parts = relPath.split('/').filter(Boolean)
  if (parts.length >= 3) {
    return { title: parts[parts.length - 2].replace(/\s*\(\d+\)\s*$/, ''), author: parts[parts.length - 3] }
  }
  const file = parts[parts.length - 1] || relPath
  return { title: file.replace(/\.[A-Za-z0-9]{1,6}$/, ''), author: null }
}

/** Should the AI-knowledge-base indexing option be accepted? Only a real boolean. */
export function validateAiIndexRequest(input: { enabled?: unknown }): { ok: true; enabled: boolean } | { ok: false; message: string } {
  if (typeof input?.enabled !== 'boolean') return { ok: false, message: 'Turn the option on or off.' }
  return { ok: true, enabled: input.enabled }
}

/** Calibre-style "Title" + "Author" shown as one citation label, e.g. "Survival Manual — US Army". */
export function bookLabel(title: string, author: string | null): string {
  return author ? `${title} — ${author}` : title
}

/** Source key stored on library points; kept apart from uploaded-file paths. */
export function librarySource(relPath: string): string {
  return `library:${relPath}`
}
