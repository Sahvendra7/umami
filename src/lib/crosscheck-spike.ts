// Night Shift spike: a tiny source change to see how the gate treats new source lines.
export function isDeniedStatus(status: number): boolean {
  return status === 401 || status === 403 || status === 404;
}

// Deliberate Sonar bug for the spike: comparing to NaN is always false.
export function isMissingCount(count: number): boolean {
  return count === Number.NaN;
}
