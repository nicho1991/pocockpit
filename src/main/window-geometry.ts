export interface WindowGeometry {
  readonly width: number;
  readonly height: number;
  readonly x?: number;
  readonly y?: number;
}

export interface WorkArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export const WINDOW_DEFAULTS = {
  width: 1100,
  height: 750,
  minWidth: 640,
  minHeight: 400,
} as const;

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

export function parseWindowGeometry(value: unknown): WindowGeometry | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;
  const width = record['width'];
  const height = record['height'];
  if (!isPositiveInteger(width) || !isPositiveInteger(height)) {
    return null;
  }

  const x = record['x'];
  const y = record['y'];
  if (isInteger(x) && isInteger(y)) {
    return { width, height, x, y };
  }

  return { width, height };
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}

export function clampWindowGeometry(geometry: WindowGeometry, workArea: WorkArea): WindowGeometry {
  const width = clamp(
    geometry.width,
    Math.min(WINDOW_DEFAULTS.minWidth, workArea.width),
    workArea.width,
  );
  const height = clamp(
    geometry.height,
    Math.min(WINDOW_DEFAULTS.minHeight, workArea.height),
    workArea.height,
  );

  if (geometry.x === undefined || geometry.y === undefined) {
    return { width, height };
  }

  const x = clamp(geometry.x, workArea.x, workArea.x + workArea.width - width);
  const y = clamp(geometry.y, workArea.y, workArea.y + workArea.height - height);
  return { width, height, x, y };
}

export function resolveWindowGeometry(
  saved: WindowGeometry | null,
  workArea: WorkArea,
): WindowGeometry {
  const base: WindowGeometry = saved ?? {
    width: WINDOW_DEFAULTS.width,
    height: WINDOW_DEFAULTS.height,
  };
  return clampWindowGeometry(base, workArea);
}
