import { useEffect, useRef, useState } from 'react'
import { Link } from '@inertiajs/react'
import { IconSparkles, IconCamera, IconAlertTriangle } from '@tabler/icons-react'
import StyledButton from '~/components/StyledButton'

type Status = { available: boolean; vision: boolean; message: string | null }
type Answer = {
  answer: string
  readFromPhoto: { names: string[]; imprint: string } | null
  labels: { id: number; brand_name: string | null; generic_name: string | null }[]
  disclaimer: string
}

/** Optional AI helper for medications: ask questions, or photograph a package/pill. */
export default function DrugAiPanel() {
  const [status, setStatus] = useState<Status | null>(null)
  const [question, setQuestion] = useState('')
  const [photo, setPhoto] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<Answer | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    fetch('/api/drug-reference/ai/status')
      .then((r) => r.json())
      .then(setStatus)
      .catch(() => setStatus({ available: false, vision: false, message: 'Needs an AI model.' }))
  }, [])

  async function ask() {
    setBusy(true)
    setError(null)
    setResult(null)
    const form = new FormData()
    form.append('question', question)
    if (photo) form.append('image', photo)
    try {
      const res = await fetch('/api/drug-reference/ai/ask', { method: 'POST', body: form })
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error(body?.message ?? `Error ${res.status}`)
      setResult(body)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }

  const needsModel = status && !status.available

  return (
    <section className="mb-6 rounded-lg border border-desert-stone-lighter/60 bg-white p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-desert-tan-dark">
        <IconSparkles size={18} aria-hidden="true" /> Ask AI about a medicine
      </h2>
      {needsModel ? (
        <p className="mt-2 text-sm text-desert-stone">
          {status.message}{' '}
          <Link href="/settings/models" className="underline">
            Open model settings
          </Link>
        </p>
      ) : (
        <>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !busy && (question || photo) && ask()}
              placeholder="e.g. Can I take ibuprofen with aspirin?"
              maxLength={1000}
              className="flex-1 rounded-md border border-desert-stone-lighter px-3 py-2 text-sm"
            />
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              hidden
              onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
            />
            <StyledButton
              variant="secondary"
              onClick={() => (status?.vision ? fileRef.current?.click() : setError('Photos need an AI model that can read images. Install one in Settings.'))}
            >
              <IconCamera size={16} aria-hidden="true" /> {photo ? 'Change photo' : 'Photo'}
            </StyledButton>
            <StyledButton disabled={busy || (!question && !photo)} onClick={ask}>
              {busy ? 'Thinking…' : 'Ask'}
            </StyledButton>
          </div>
          {photo && <p className="mt-1 text-xs text-desert-stone">Photo: {photo.name} (not saved)</p>}
        </>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      {result && (
        <div className="mt-4 space-y-2 text-sm">
          {result.readFromPhoto && (
            <p className="text-xs text-desert-stone">
              Read from photo: {result.readFromPhoto.names.join(', ') || 'nothing clear'}
              {result.readFromPhoto.imprint && ` · imprint ${result.readFromPhoto.imprint}`}
            </p>
          )}
          <p className="whitespace-pre-wrap">{result.answer}</p>
          {result.labels.length > 0 && (
            <p className="text-xs">
              Labels used:{' '}
              {result.labels.map((l) => (
                <Link key={l.id} href={`/drug-reference/${l.id}`} className="mr-2 underline">
                  {l.brand_name ?? l.generic_name}
                </Link>
              ))}
            </p>
          )}
          <p className="flex items-start gap-1 text-xs text-amber-800">
            <IconAlertTriangle size={14} className="mt-0.5 flex-shrink-0" aria-hidden="true" /> {result.disclaimer}
          </p>
        </div>
      )}
    </section>
  )
}
