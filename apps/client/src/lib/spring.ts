/**
 * Física de las fotos sobre la mesa: cada una es un muelle amortiguado con giro
 * y altura propios. Se mueve fuera de React para no repintar la pantalla en cada
 * fotograma, y el bucle se para en cuanto todo está quieto.
 */
export interface Pose {
  x: number;
  y: number;
  /** Giro en grados. */
  r: number;
  scale?: number | undefined;
  /** 0 apoyada en la mesa, 1 en la mano. */
  lift?: number | undefined;
}

export interface Spring {
  stiffness: number;
  damping: number;
}

export const REST: Spring = { stiffness: 120, damping: 16 };
export const HELD: Spring = { stiffness: 420, damping: 34 };

const AXES = ["x", "y", "r", "scale", "lift"] as const;
type Axis = (typeof AXES)[number];
type Values = Record<Axis, number>;

const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)");

function toValues(pose: Pose): Values {
  return { x: pose.x, y: pose.y, r: pose.r, scale: pose.scale ?? 1, lift: pose.lift ?? 0 };
}

export class Body {
  now: Values;
  target: Values;
  spring: Spring = REST;
  private speed: Values = { x: 0, y: 0, r: 0, scale: 0, lift: 0 };

  constructor(
    private readonly element: HTMLElement,
    from: Pose,
  ) {
    this.now = toValues(from);
    this.target = toValues(from);
    this.draw();
  }

  moveTo(pose: Pose, spring: Spring = REST): void {
    this.target = toValues(pose);
    this.spring = spring;
    wake(this);
  }

  /** Avanza `dt` segundos. Devuelve si todavía se está moviendo. */
  step(dt: number): boolean {
    let moving = false;
    for (const axis of AXES) {
      const quick = axis === "scale" || axis === "lift";
      const soft = axis === "r" ? 0.7 : 1;
      const stiffness = quick ? 220 : this.spring.stiffness * soft;
      const damping = quick ? 26 : this.spring.damping * (axis === "r" ? 0.62 : 1);
      const gap = this.target[axis] - this.now[axis];
      this.speed[axis] += (gap * stiffness - this.speed[axis] * damping) * dt;
      this.now[axis] += this.speed[axis] * dt;
      const still = quick ? 0.002 : 0.1;
      if (Math.abs(gap) > still || Math.abs(this.speed[axis]) > still * 4) moving = true;
    }
    return moving;
  }

  settle(): void {
    this.now = { ...this.target };
    this.speed = { x: 0, y: 0, r: 0, scale: 0, lift: 0 };
    this.draw();
  }

  draw(): void {
    const { x, y, r, scale, lift } = this.now;
    const { style } = this.element;
    style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) rotate(${r}deg) scale(${scale + lift * 0.06})`;
    // La luz viene de arriba a la izquierda: al levantarla, la sombra se aleja.
    style.setProperty("--shadow-x", `${4 + lift * 16}px`);
    style.setProperty("--shadow-y", `${6 + lift * 22}px`);
  }
}

const moving = new Set<Body>();
let frame = 0;
let last = 0;

function loop(now: number): void {
  // Tras un parón (pestaña oculta) no se intenta recuperar el tiempo perdido.
  const dt = Math.min(0.032, (now - last) / 1000) / 2;
  last = now;
  for (const body of moving) {
    body.step(dt);
    if (body.step(dt)) body.draw();
    else {
      moving.delete(body);
      body.settle();
    }
  }
  frame = moving.size > 0 ? requestAnimationFrame(loop) : 0;
}

function wake(body: Body): void {
  if (REDUCED.matches) {
    body.settle();
    return;
  }
  moving.add(body);
  if (frame !== 0) return;
  last = performance.now();
  frame = requestAnimationFrame(loop);
}

export function forget(body: Body): void {
  moving.delete(body);
}
