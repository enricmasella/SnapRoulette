import type { GameMode } from "@snaproulette/shared";

export const MODE_LABEL: Record<GameMode, string> = {
  photos: "📷 Fotos",
  videos: "🎬 Vídeos",
  mixed: "🎲 Mixto",
};
const MODES: GameMode[] = ["photos", "videos", "mixed"];

export function ModePicker({
  value,
  onChange,
}: {
  value: GameMode;
  onChange: (mode: GameMode) => void;
}) {
  return (
    <div>
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Modo</p>
      <fieldset className="grid grid-cols-3 gap-2" aria-label="Modo de juego">
        {MODES.map((mode) => (
          <button
            key={mode}
            type="button"
            onClick={() => onChange(mode)}
            aria-pressed={value === mode}
            className={`h-12 rounded-xl border text-sm font-semibold transition-colors ${
              value === mode
                ? "border-lime bg-lime/10 text-lime"
                : "border-line bg-surface-2 text-ink hover:border-muted"
            }`}
          >
            {MODE_LABEL[mode]}
          </button>
        ))}
      </fieldset>
    </div>
  );
}

interface RangeFieldProps {
  id: string;
  label: string;
  min: number;
  max: number;
  value: number;
  unit?: string;
  onChange: (value: number) => void;
}

export function RangeField({ id, label, min, max, value, unit = "", onChange }: RangeFieldProps) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <label htmlFor={id} className="text-xs font-semibold uppercase tracking-wide text-muted">
          {label}
        </label>
        <span className="font-display text-sm font-semibold text-lime">
          {value}
          {unit}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="w-full accent-lime"
      />
    </div>
  );
}
