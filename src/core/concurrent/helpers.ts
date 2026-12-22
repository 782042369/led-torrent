/**
 * 并发控制与拟人限流内部数学/校验辅助函数
 */

export function assertValidRange(
  name: string,
  range: readonly [number, number],
  minAllowed: number,
): readonly [number, number] {
  const [min, max] = range
  if (
    typeof min !== 'number'
    || typeof max !== 'number'
    || !Number.isFinite(min)
    || !Number.isFinite(max)
    || min < minAllowed
    || max < min
  ) {
    throw new RangeError(`${name} must be finite [min, max] with ${minAllowed} <= min <= max, got [${min}, ${max}]`)
  }
  return [min, max]
}

export function sampleTriangular(min: number, max: number, random: () => number): number {
  if (min === max) {
    return min
  }
  const u = (random() + random()) / 2
  const clamped = Math.min(1, Math.max(0, u))
  return min + (max - min) * clamped
}

export function sampleInt(min: number, max: number, random: () => number): number {
  const low = Math.ceil(min)
  const high = Math.floor(max)
  if (high <= low) {
    return low
  }
  const clamped = Math.min(0.999999, Math.max(0, random()))
  return low + Math.floor(clamped * (high - low + 1))
}
