import { Head, Link } from '@inertiajs/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { IconBook, IconBooks, IconExternalLink, IconSearch, IconUpload } from '@tabler/icons-react'
import axios from 'axios'
import AppLayout from '~/layouts/AppLayout'
import Alert from '~/components/Alert'
import StyledButton from '~/components/StyledButton'
import { getServiceLink } from '~/lib/navigation'

type LibraryStatus = {
  service: {
    service_name: string
    friendly_name: string | null
    installed: boolean
    installation_status: string
    ui_location: string | null
    custom_url: string | null
  } | null
  inbox: { name: string; size: number }[]
  packs: { id: string; name: string; version: string | null; count: number; total_bytes: number; imported: boolean }[]
  allowed_extensions: string[]
  max_file_bytes: number
}

/**
 * Books admin login. On Waypoint OS the password is randomized at first boot and shown only here
 * (fetched on demand from the Command Center; the :8099 status page no longer shows it).
 */
function BooksLogin() {
  const [creds, setCreds] = useState<{ user: string; password: string | null } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const reveal = async () => {
    try {
      const { data } = await axios.get('/api/waypoint/books-credentials')
      setCreds(data)
    } catch (e: any) {
      setErr(e?.response?.data?.message || 'Could not read the Books login')
    }
  }
  if (!creds) {
    return (
      <div className="text-sm mt-2" data-testid="books-login">
        <button type="button" onClick={reveal} className="underline font-semibold text-desert-green">Show Books admin login</button>
        {err && <span className="text-red-700 ml-2">{err}</span>}
      </div>
    )
  }
  return (
    <p className="text-sm mt-2" data-testid="books-login">
      Books login: <code>{creds.user}</code> /{' '}
      {creds.password ? <code className="select-all">{creds.password}</code> : <span>default <code>admin123</code> (not randomized yet)</span>}
      . Change it in the Books app after signing in.
    </p>
  )
}

function formatBytes(n: number) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB`
  if (n >= 1e3) return `${(n / 1e3).toFixed(0)} KB`
  return `${n} B`
}

type Hit = { title: string; author: string | null; file: string; page: number | null; snippet: string }
type SearchStatus = {
  books: number; chunks: number; running: boolean; total: number; done: number
  aiEnabled: boolean; aiBooks: number; ai: { running: boolean; total: number; done: number; error: string | null }
}

/** Splits a snippet on the [[match]] markers so matches are bold without injecting HTML. */
function Snippet({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\[\[.*?\]\])/g).map((part, i) =>
        part.startsWith('[[') && part.endsWith(']]') ? <b key={i}>{part.slice(2, -2)}</b> : <span key={i}>{part}</span>
      )}
    </>
  )
}

function LibrarySearch() {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Hit[] | null>(null)
  const [st, setSt] = useState<SearchStatus | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  const loadStatus = useCallback(async () => {
    try {
      setSt((await axios.get('/api/library/search/status')).data)
    } catch {}
  }, [])
  useEffect(() => {
    loadStatus()
    const t = setInterval(loadStatus, 5000)
    return () => clearInterval(t)
  }, [loadStatus])

  const run = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!q.trim()) return
    setMsg(null)
    try {
      const { data } = await axios.get('/api/library/search', { params: { q } })
      setHits(data.hits)
      if (data.indexing) setMsg('The library is still being indexed, so results may be incomplete. Try again in a few minutes.')
    } catch {
      setMsg('Search failed.')
    }
  }
  const reindex = async () => {
    const { data } = await axios.post('/api/library/search/reindex')
    setMsg(data.message)
    loadStatus()
  }
  const toggleAi = async (enabled: boolean) => {
    try {
      const { data } = await axios.post('/api/library/search/ai', { enabled })
      setMsg(data.message)
    } catch (e: any) {
      setMsg(e?.response?.data?.message || 'Could not save the setting.')
    }
    loadStatus()
  }

  return (
    <div className="rounded border border-border-default p-4" data-testid="library-search">
      <h2 className="font-semibold mb-2 flex items-center gap-2"><IconSearch size={20} /> Search inside your books</h2>
      <form onSubmit={run} className="flex gap-2">
        <input
          className="flex-1 rounded border border-border-default px-3 py-2 bg-surface-primary"
          placeholder="e.g. purify water with bleach"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          data-testid="library-search-input"
        />
        <StyledButton variant="primary" type="submit">Search</StyledButton>
      </form>
      <p className="text-xs text-text-muted mt-2">
        {st ? `${st.books} book(s) searchable.` : ''}{' '}
        {st?.running ? `Indexing ${st.done}/${st.total}…` : <button type="button" className="underline" onClick={reindex}>Update the search index</button>}
        {' '}Works offline. Scanned books without a text layer can't be searched.
      </p>
      {msg && <p className="text-sm mt-2">{msg}</p>}
      {hits && hits.length === 0 && <p className="text-sm mt-3">No matches.</p>}
      {hits && hits.length > 0 && (
        <ul className="mt-3 space-y-3" data-testid="library-search-results">
          {hits.map((h, i) => (
            <li key={i} className="text-sm">
              <div className="font-semibold">{h.title}{h.author ? <span className="font-normal text-text-muted"> by {h.author}</span> : null}{h.page ? <span className="font-normal text-text-muted"> (page {h.page})</span> : null}</div>
              <div className="text-text-muted"><Snippet text={h.snippet} /></div>
            </li>
          ))}
        </ul>
      )}
      <label className="flex items-start gap-2 mt-4 text-sm border-t border-border-default pt-3">
        <input type="checkbox" className="mt-1" checked={!!st?.aiEnabled} onChange={(e) => toggleAi(e.target.checked)} data-testid="library-ai-index" />
        <span>
          <b>Let the AI Assistant answer from these books</b> (off by default). The books are read into their own
          AI library in the background, and chat then searches them along with the rest of the knowledge base and names
          the book and page. Slow and disk-heavy on a full library; needs the AI Assistant installed.
          {st?.aiEnabled && (
            <span className="block text-text-muted mt-1" data-testid="library-ai-status">
              {st.ai.running ? `Preparing books ${st.ai.done}/${st.ai.total}… ` : ''}
              {st.aiBooks} book(s) ready for the AI.
              {st.ai.error ? <span className="block text-red-600">{st.ai.error}</span> : null}
            </span>
          )}
        </span>
      </label>
    </div>
  )
}

export default function LibraryPage(props: { library: LibraryStatus }) {
  const [status, setStatus] = useState<LibraryStatus>(props.library)
  const [files, setFiles] = useState<File[]>([])
  const [progress, setProgress] = useState<number | null>(null)
  const [result, setResult] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const accept = status.allowed_extensions.map((e) => `.${e}`).join(',')
  const svc = status.service
  const libraryUrl = svc?.installed && (svc.ui_location || svc.custom_url)
    ? getServiceLink(svc.ui_location || '', svc.custom_url)
    : null

  const refresh = useCallback(async () => {
    try {
      const { data } = await axios.get<LibraryStatus>('/api/library/status')
      setStatus(data)
    } catch {
      // keep the last known status
    }
  }, [])

  const addFiles = (list: FileList | null) => {
    if (!list) return
    const allowed = new Set(status.allowed_extensions)
    const next = Array.from(list).filter((f) => allowed.has((f.name.split('.').pop() || '').toLowerCase()))
    const skipped = list.length - next.length
    setFiles((prev) => [...prev, ...next])
    setResult(skipped ? { type: 'error', message: `${skipped} file(s) skipped: unsupported type.` } : null)
  }

  const upload = async () => {
    if (!files.length) return
    const form = new FormData()
    files.forEach((f) => form.append('files', f, f.name))
    setProgress(0)
    setResult(null)
    try {
      const { data } = await axios.post('/api/library/upload', form, {
        onUploadProgress: (e) => setProgress(e.total ? Math.round((e.loaded / e.total) * 100) : null),
      })
      const rejected = data.rejected?.length ? ` ${data.rejected.length} rejected.` : ''
      setResult({ type: 'success', message: `${data.message}${rejected}` })
      setFiles([])
    } catch (err: any) {
      setResult({ type: 'error', message: err?.response?.data?.message || 'Upload failed.' })
    } finally {
      setProgress(null)
      refresh()
    }
  }

  return (
    <AppLayout>
      <Head title="Add Your Books" />
      <div className="p-4 max-w-5xl mx-auto space-y-6">
        <div className="flex items-center gap-3">
          <IconBooks size={36} />
          <div>
            <h1 className="text-3xl font-bold">Add Your Books</h1>
            <p className="text-text-muted">
              Add PDFs and e-books you own. They're imported into your offline Library, where you can read
              them in the browser or download them to an e-reader.
            </p>
          </div>
        </div>

        <LibrarySearch />

        {!svc?.installed && (
          <Alert
            type="warning"
            title="The Books app isn't installed yet"
            message="You can still upload now. Files wait in the inbox and are imported as soon as the Books app (Calibre-Web-Automated) is installed from the Supply Depot."
            buttonProps={{ variant: 'primary', children: 'Open Supply Depot', icon: 'IconBox', onClick: () => (window.location.href = '/supply-depot') }}
          />
        )}

        <div
          className={`rounded border-2 border-dashed p-8 text-center transition-colors ${dragging ? 'border-desert-green bg-surface-secondary' : 'border-border-default'}`}
          onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files) }}
        >
          <IconUpload size={40} className="mx-auto mb-2" />
          <p className="text-lg font-semibold">Drag books here, or</p>
          <StyledButton variant="outline" className="mt-2" onClick={() => inputRef.current?.click()}>
            Choose files
          </StyledButton>
          <input ref={inputRef} type="file" multiple accept={accept} className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = '' }} />
          <p className="text-sm text-text-muted mt-3">
            PDF, EPUB, MOBI, AZW3, CBZ/CBR comics, TXT, DOCX, RTF, FB2, DJVU and more. Up to {formatBytes(status.max_file_bytes)} per file.
          </p>
        </div>

        {files.length > 0 && (
          <div className="rounded border border-border-default p-4">
            <h2 className="font-semibold mb-2">Ready to upload ({files.length})</h2>
            <ul className="text-sm space-y-1 max-h-60 overflow-auto">
              {files.map((f, i) => (
                <li key={`${f.name}-${i}`} className="flex justify-between gap-4">
                  <span className="truncate">{f.name}</span>
                  <span className="text-text-muted shrink-0">{formatBytes(f.size)}</span>
                </li>
              ))}
            </ul>
            <div className="flex gap-2 mt-3">
              <StyledButton variant="primary" onClick={upload} disabled={progress !== null}>
                {progress !== null ? `Uploading… ${progress}%` : 'Upload to Library'}
              </StyledButton>
              <StyledButton variant="ghost" onClick={() => setFiles([])} disabled={progress !== null}>
                Clear
              </StyledButton>
            </div>
          </div>
        )}

        {result && <Alert type={result.type} title={result.message} />}

        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded border border-border-default p-4">
            <h2 className="font-semibold mb-2 flex items-center gap-2"><IconBook size={20} /> Your Library</h2>
            {libraryUrl ? (
              <a href={libraryUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-desert-green font-semibold hover:underline">
                Open the Library <IconExternalLink size={16} />
              </a>
            ) : (
              <p className="text-sm text-text-muted">Install the Books app from the <Link href="/supply-depot" className="underline">Supply Depot</Link> to read your books.</p>
            )}
            <BooksLogin />
          </div>
          <div className="rounded border border-border-default p-4">
            <div className="flex justify-between items-center mb-2">
              <h2 className="font-semibold">Waiting to be imported ({status.inbox.length})</h2>
              <StyledButton variant="ghost" onClick={refresh}>Refresh</StyledButton>
            </div>
            {status.inbox.length === 0 ? (
              <p className="text-sm text-text-muted">Nothing waiting. Imported books disappear from this list.</p>
            ) : (
              <ul className="text-sm space-y-1 max-h-48 overflow-auto">
                {status.inbox.map((f) => (
                  <li key={f.name} className="flex justify-between gap-4">
                    <span className="truncate">{f.name}</span>
                    <span className="text-text-muted shrink-0">{formatBytes(f.size)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {status.packs.length > 0 && (
          <div className="rounded border border-border-default p-4">
            <h2 className="font-semibold mb-2">Bundled book packs</h2>
            <ul className="text-sm space-y-1">
              {status.packs.map((p) => (
                <li key={p.id} className="flex justify-between gap-4">
                  <span>{p.name}{p.version ? ` (${p.version})` : ''}: {p.count} books, {formatBytes(p.total_bytes)}</span>
                  <span className={p.imported ? 'text-desert-green' : 'text-text-muted'}>{p.imported ? 'Imported' : 'Not imported yet'}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </AppLayout>
  )
}
