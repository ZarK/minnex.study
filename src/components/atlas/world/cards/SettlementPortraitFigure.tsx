import { useState } from 'react'

import type { SettlementPortrait } from '../../../../resources/world-settlement-art'
import { settlementPortraitCaption } from '../settlement-portrait'

// The drawing at the top of a city's card: a typical settlement of the city's building
// tradition and era, in the size the city had that year, with a caption that says so. In the
// side panel it stands above the name; on a phone it sits small beside its caption, so the
// sheet's first view still shows the city's name. The smaller copy of the same drawing serves
// ordinary screens and the large one sharp ones. The box keeps its size while the drawing loads,
// and a drawing that cannot be read leaves the card as it would be without the pack.
export function SettlementPortraitFigure({ placeName, portrait }: { placeName: string; portrait: SettlementPortrait }) {
  const { inspector, region } = portrait.images
  // What became of the drawing last asked for; a new drawing starts out loading.
  const [outcome, setOutcome] = useState<{ url: string; state: 'ready' | 'failed' } | null>(null)
  const state = outcome?.url === inspector.url ? outcome.state : 'loading'
  const setState = (next: 'ready' | 'failed') => setOutcome({ url: inspector.url, state: next })
  if (state === 'failed') return null
  const caption = settlementPortraitCaption(portrait)
  return (
    <figure className="flex min-w-0 items-center gap-3 sm:grid sm:gap-1.5">
      <div className="relative grid size-20 shrink-0 place-items-center sm:h-48 sm:w-full">
        {state === 'loading' ? (
          <div aria-hidden="true" className="absolute inset-1 animate-pulse rounded-xl bg-study-ink/6 motion-reduce:animate-none sm:inset-x-6 sm:inset-y-2" />
        ) : null}
        <img
          src={inspector.url}
          srcSet={region ? `${region.url} ${region.width}w, ${inspector.url} ${inspector.width}w` : undefined}
          sizes="(min-width: 40rem) 12rem, 5rem"
          width={inspector.width}
          height={inspector.height}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={() => setState('ready')}
          onError={() => setState('failed')}
          className="relative h-full w-auto max-w-full object-contain select-none"
        />
      </div>
      <figcaption className="min-w-0 text-style-meta text-pretty">{caption}</figcaption>
    </figure>
  )
}
