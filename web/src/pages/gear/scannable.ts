/** The first line of a Scannable inventory export names these columns. */
export function isScannableExport(firstLine: string): boolean {
  const header = firstLine.toLowerCase()
  return ['serial number', 'item', 'latest inspection result'].every((column) => header.includes(column))
}
