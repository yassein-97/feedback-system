import { viewportPresets } from '../../../../shared/review-context.ts'
import type { ViewportPreset } from '../../../../shared/review-context.ts'

const presets = Object.keys(viewportPresets) as ViewportPreset[]

export function ViewportControls({ selected, onSelect }: {
  selected: ViewportPreset; onSelect: (preset: ViewportPreset) => void
}) {
  return <div className="segments preview-viewports" role="group" aria-label="Preview viewport">
    {presets.map((name) => <button key={name} type="button" aria-pressed={selected === name}
      onClick={() => onSelect(name)}>{name}</button>)}
  </div>
}