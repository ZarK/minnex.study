import { ChevronDownIcon } from '@heroicons/react/16/solid'
import { useEffect, useId, useState } from 'react'

import { fetchKnowledgePreview, type KnowledgePreview } from '../../../../resources/knowledge-preview-api'
import { SourcePreviewLink } from '../../../knowledge/SourcePreviewLink'
import { mergeClassNames } from '../../../merge-class-names'
import { Button } from '../../../primitives'

// A realm's fact sheet from the Seshat Global History Databank, inside Sources & details. The
// sheet is a large page fetched from Seshat's own site, so it is read only when the reader
// opens it here, never on selection, and it says plainly when there is no connection. Its
// values are Seshat's codings in sentences, each with the years Seshat gives for it; they
// carry Seshat's own licence, named under the sheet.

type SheetState =
  | { status: 'closed' }
  | { status: 'loading' }
  | { status: 'ready'; preview: KnowledgePreview }
  | { status: 'failed' }

// Sheets read this session, by address: opening the same realm again shows it at once.
const sheets = new Map<string, KnowledgePreview>()

export const SESHAT_LICENCE_LINE = 'From the Seshat Global History Databank · CC BY-NC-SA 4.0'

export function SeshatFactSheet({ href, online }: { href: string; online: boolean }) {
  const [open, setOpen] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<SheetState>({ status: 'closed' })
  const contentId = useId()

  useEffect(() => {
    if (!open) {
      setState({ status: 'closed' })
      return
    }
    const known = sheets.get(href)
    if (known) {
      setState({ status: 'ready', preview: known })
      return
    }
    if (!online) {
      setState({ status: 'failed' })
      return
    }
    const controller = new AbortController()
    setState({ status: 'loading' })
    fetchKnowledgePreview(href, { signal: controller.signal })
      .then((preview) => {
        sheets.set(href, preview)
        setState({ status: 'ready', preview })
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: 'failed' })
      })
    return () => controller.abort()
  }, [href, open, online, attempt])

  const sections = state.status === 'ready' ? state.preview.sections ?? [] : []
  return (
    <div className="grid min-w-0 gap-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setOpen(!open)}
        className="flex min-h-9 w-full items-center justify-between gap-2 rounded-md text-start text-style-label text-study-ink hover:text-study-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
      >
        <span>Fact sheet from Seshat{online ? '' : ' · Needs a connection'}</span>
        <ChevronDownIcon
          aria-hidden="true"
          className={mergeClassNames('size-4 shrink-0 fill-study-muted transition-transform duration-200 motion-reduce:transition-none', open && 'rotate-180')}
        />
      </button>
      <div id={contentId} hidden={!open} className="grid min-w-0 gap-3">
        {state.status === 'loading' ? (
          <p role="status" className="text-style-body text-pretty text-study-muted">Reading the fact sheet from Seshat…</p>
        ) : state.status === 'failed' ? (
          <div role="status" className="grid justify-items-start gap-2">
            <p className="text-style-body text-pretty text-study-muted">
              {online ? 'The fact sheet from Seshat could not be read just now.' : 'The fact sheet from Seshat needs a connection.'}
            </p>
            {online ? <Button tone="ghost" size="compact" onClick={() => setAttempt((value) => value + 1)}>Try again</Button> : null}
          </div>
        ) : state.status === 'ready' ? (
          <>
            {sections.length === 0 ? (
              <p className="text-style-body text-pretty text-study-muted">
                {state.status === 'ready' && state.preview.extract ? state.preview.extract : 'Seshat has no facts coded for this realm yet.'}
              </p>
            ) : sections.map((section) => (
              <div key={section.heading} className="grid min-w-0 gap-1.5">
                <h5 className="text-style-meta font-medium text-study-ink">{section.heading}</h5>
                <dl className="grid min-w-0 gap-1.5">
                  {section.facts.map((fact) => (
                    <div key={fact.label} className="grid min-w-0 gap-0.5 text-style-body">
                      <dt className="text-study-muted">{fact.label}</dt>
                      <dd className="text-pretty break-words text-study-text">{fact.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
            <p className="text-style-meta text-pretty">
              {SESHAT_LICENCE_LINE} ·{' '}
              <SourcePreviewLink href={href} className="rounded-sm text-study-accent-text underline decoration-study-accent/40 underline-offset-2 hover:decoration-study-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent">
                Seshat
              </SourcePreviewLink>
            </p>
          </>
        ) : null}
      </div>
    </div>
  )
}
