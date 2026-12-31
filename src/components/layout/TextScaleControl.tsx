import { useId, useState } from 'react'

import { mergeClassNames } from '../merge-class-names'
import { isLargestTextScale, isSmallestTextScale, stepTextScale, textScaleLabel, useTextScale } from './text-scale'

export interface TextScaleControlProperties {
  className?: string
  // `row`: "a A" side by side (the rail's name row, Settings). `stack`: "A" over "a", for the
  // minimized rail's narrow column.
  layout?: 'row' | 'stack'
  // `comfortable` gives each letter a full touch target (Settings, the phone's menu).
  size?: 'compact' | 'comfortable'
}

// Smaller and larger text for the whole interface, as in Minnex Photos: a small pill with a
// little "a" and a large "A". Each press moves one step between 87.5% and 200%; at either end
// that button turns off but keeps its focus, so a run of presses never strands the keyboard.
// The current size is the pill's tooltip and each button's description, and a press says the
// new size aloud.
//
// Everything here is measured in pixels, never rem: the buttons keep their size and stay under
// the pointer while the text around them changes, so a reader can press again without looking.
// Wherever the control is placed, its place has to be set in pixels from a fixed edge as well.
export function TextScaleControl({ className, layout = 'row', size = 'compact' }: TextScaleControlProperties) {
  const [scale, setScale] = useTextScale()
  const descriptionId = useId()
  // Only the control that was pressed speaks, so a second copy on screen stays quiet.
  const [announcement, setAnnouncement] = useState('')
  const label = textScaleLabel(scale)
  const smallest = isSmallestTextScale(scale)
  const largest = isLargestTextScale(scale)

  const change = (direction: -1 | 1) => {
    if (direction < 0 ? smallest : largest) return
    const next = stepTextScale(scale, direction)
    setScale(next)
    setAnnouncement(textScaleLabel(next))
  }

  const buttonClassName = mergeClassNames(
    'inline-flex items-center justify-center rounded-full font-reading leading-none text-study-muted hover:bg-study-ink/7 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-study-accent aria-disabled:opacity-35 aria-disabled:hover:bg-transparent aria-disabled:hover:text-study-muted',
    size === 'comfortable' ? 'size-[44px]' : layout === 'stack' ? 'h-[28px] w-[32px]' : 'h-[28px] w-[28px]',
  )
  const smaller = (
    <button
      type="button"
      aria-label="Smaller text"
      aria-describedby={descriptionId}
      aria-disabled={smallest || undefined}
      onClick={() => change(-1)}
      className={mergeClassNames(buttonClassName, 'text-[12px]')}
    >
      a
    </button>
  )
  const larger = (
    <button
      type="button"
      aria-label="Larger text"
      aria-describedby={descriptionId}
      aria-disabled={largest || undefined}
      onClick={() => change(1)}
      className={mergeClassNames(buttonClassName, 'text-[18px]')}
    >
      A
    </button>
  )

  return (
    <div
      role="group"
      aria-label="Text size"
      title={label}
      className={mergeClassNames(
        'inline-flex shrink-0 items-center rounded-full bg-study-ink/3 p-[2px] inset-ring inset-ring-study-ink/10',
        layout === 'stack' ? 'flex-col' : 'flex-row',
        className,
      )}
    >
      {layout === 'stack' ? <>{larger}{smaller}</> : <>{smaller}{larger}</>}
      <span id={descriptionId} hidden>{label}</span>
      <span role="status" className="sr-only">{announcement}</span>
    </div>
  )
}
