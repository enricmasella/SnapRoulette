import type { GameMode, RoomConfig } from "@snaproulette/shared";

const MODES: { mode: GameMode; label: string }[] = [
  { mode: "photos", label: "Fotos" },
  { mode: "videos", label: "Vídeos" },
  { mode: "mixed", label: "Todo" },
];

/** «Fotos y vídeos, 10 rondas de 5 segundos» */
export function describeConfig({ mode, rounds, roundDurationMs }: RoomConfig): string {
  const what = mode === "photos" ? "Fotos" : mode === "videos" ? "Vídeos" : "Fotos y vídeos";
  return `${what}, ${rounds} rondas de ${Math.round(roundDurationMs / 1000)} segundos`;
}

export function ModePicker({
  value,
  onChange,
}: {
  value: GameMode;
  onChange: (mode: GameMode) => void;
}) {
  return (
    <fieldset className="modes">
      <legend>¿Con qué jugáis?</legend>
      <div>
        {MODES.map(({ mode, label }) => (
          <label key={mode}>
            <input
              type="radio"
              name="mode"
              checked={value === mode}
              onChange={() => onChange(mode)}
            />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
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
    <div className="range">
      <label htmlFor={id}>{label}</label>
      <output htmlFor={id}>
        {value}
        {unit}
      </output>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </div>
  );
}
