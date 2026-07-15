export function logHabitatApi(method: string, pathname: string, summary: string): void {
  console.log(`[habitat-api] ${method.toUpperCase()} ${pathname} -> ${summary}`);
}

export function logKepler(method: string, pathname: string, status: number): void {
  console.log(`[kepler] ${method.toUpperCase()} ${pathname} -> ${status}`);
}
