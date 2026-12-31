import { ArrowsRightLeftIcon } from '@heroicons/react/16/solid'

import { IconButton } from '../primitives'
import { otherPanelSide, usePanelSide } from './panel-side'

// Moves the side panel to the other side of the screen, for every place; Settings holds the
// same choice. The panel is rebuilt where it now docks, so focus follows it to this button
// there.
export function PanelSideButton({ className }: { className?: string }) {
  const [side, setSide] = usePanelSide()
  const target = otherPanelSide(side)
  const label = `Move the panel to the ${target}`
  return (
    <IconButton
      label={label}
      title={label}
      className={className}
      data-panel-side-button=""
      onClick={(event) => {
        const pressed = event.currentTarget
        setSide(target)
        window.requestAnimationFrame(() => {
          if (pressed.isConnected) return
          document.querySelector<HTMLElement>('[data-panel-side-button]')?.focus()
        })
      }}
    >
      <ArrowsRightLeftIcon aria-hidden="true" className="size-4 fill-current" />
    </IconButton>
  )
}
