import type { CSSProperties } from "react";

/** Ancho aproximado de un texto en negrita, en «em»: medirlo de verdad obligaría a pintar dos veces. */
function widthOf(text: string): number {
  let width = 0;
  for (const char of text) {
    if (/[MWmw@]/.test(char)) width += 0.92;
    else if (/[iljtfrI1.,'’ ]/.test(char)) width += 0.36;
    else if (/\p{Lu}/u.test(char)) width += 0.74;
    else width += 0.6;
  }
  return width;
}

/** La línea más ancha al repartir el texto en dos de la mejor manera. */
function widestOfTwo(text: string): number {
  const words = text.split(/\s+/);
  let best = widthOf(text);
  for (let i = 1; i < words.length; i += 1) {
    const lines = [words.slice(0, i), words.slice(i)].map((line) => widthOf(line.join(" ")));
    best = Math.min(best, Math.max(...lines));
  }
  return best;
}

/** Un nombre a la letra que haga falta para leerse entero: cortado, no se sabe a quién se vota. */
export function FitName({ name, lines = 2 }: { name: string; lines?: 1 | 2 }) {
  const width = lines === 1 ? widthOf(name) : widestOfTwo(name);
  return (
    <span className={`fit ${lines === 1 ? "fit-line" : ""}`}>
      <span style={{ "--width": width.toFixed(2) } as CSSProperties}>{name}</span>
    </span>
  );
}
