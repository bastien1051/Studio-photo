export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface Pt {
  x: number
  y: number
}

export const session = {
  crop: null as Rect | null,
  marquee: null as Rect | null,
  lasso: null as Pt[] | null,
  poly: null as Pt[] | null,
  shape: null as Rect | null,
  gradient: null as { x0: number; y0: number; x1: number; y1: number } | null,
  quad: null as Pt[] | null,
  line: null as { x0: number; y0: number; x1: number; y1: number } | null,
  transform: false,
  pen: null as { x: number; y: number; inX: number; inY: number; outX: number; outY: number }[] | null,
}

export function clearSession(): void {
  session.crop = null
  session.marquee = null
  session.lasso = null
  session.poly = null
  session.shape = null
  session.gradient = null
  session.quad = null
  session.line = null
  session.pen = null
}
