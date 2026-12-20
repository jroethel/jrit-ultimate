const cited = (block: string) =>
  [...block.matchAll(/`pin (\d+)`/g)].map((match) => Number(match[1]))

export function answerFor(texts: readonly string[], n: number) {
  for (const text of texts.toReversed()) {
    const blocks = text.split(/\n\s*\n/)
    const parts: string[] = []
    for (let i = 0; i < blocks.length; i++) {
      const pins = cited(blocks[i])
      if (!pins.includes(n) || pins.some((other) => other !== n)) continue
      parts.push(blocks[i])
      for (i++; i < blocks.length; i++) {
        if (/^\s*#/.test(blocks[i]) || cited(blocks[i]).length) {
          i--
          break
        }
        parts.push(blocks[i])
      }
    }
    if (parts.length) return parts.join('\n\n')
  }
  return undefined
}
