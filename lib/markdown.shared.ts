export const asOneParagraph = (title: string) =>
  title
    .replace(/^(\d+)([.)])(?=\s|$)/, '$1\\$2')
    .replace(
      /^(?:#{1,6}(?=\s|$)|[-+*](?=\s|$)|[-*_](?=[-*_\s]*$)|>|[`~](?=[`~]{2})|\[(?=[^\]]*\]:))/,
      '\\$&',
    )

const codeSpanOrTagStart = /(`+)[^`]+\1|<(?!https?:)/g

export const inlineOnly = (text: string) =>
  asOneParagraph(text.trim().replace(/\s*\n\s*/g, ' ')).replace(codeSpanOrTagStart, (found) =>
    found === '<' ? '\\<' : found,
  )
