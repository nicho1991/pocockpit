export function functionBody(source: string, name: string): string {
  const pattern = new RegExp(`function ${name}\\([\\s\\S]*?\\n}\\n`);
  const match = pattern.exec(source);
  if (match === null) {
    throw new Error(`function not found: ${name}`);
  }
  return match[0];
}
