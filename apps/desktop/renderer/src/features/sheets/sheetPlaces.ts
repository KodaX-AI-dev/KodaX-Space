/** The same format with one more or one fewer digit behind the point. */
export function withPlaces(format: string | undefined, by: 1 | -1): string {
  const code = format === undefined || format === '@' ? '0' : format;
  return code
    .split(';')
    .map((part) => {
      const point = /(\.)(0+)/.exec(part);
      if (point) {
        const places = point[2]!.length + by;
        return part.replace(point[0], places > 0 ? `.${'0'.repeat(places)}` : '');
      }
      return by > 0 ? part.replace(/0(?!.*[0#])/, '0.0') : part;
    })
    .join(';');
}
