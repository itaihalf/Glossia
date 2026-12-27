/** Capitalization and equivalent Unicode spellings don't warrant a second row. */
export function sameWordForm(word: string, base: string, lang?: string) {
  return word.normalize().toLocaleLowerCase(lang) === base.normalize().toLocaleLowerCase(lang)
}

/** Highlight only a literal match. A translation may use different wording. */
export function exampleMatch(sentence: string, phrase: string, lang?: string) {
  const text = sentence.normalize()
  const target = phrase.trim().normalize()
  if (!target) return null

  // A gloss may need a pronoun where the translated sentence has a noun,
  // e.g. "they drew" in "The students drew a house."
  const withoutSubject = lang === 'en' ? target.replace(/^(?:I|you|he|she|it|we|they|to)\s+/i, '') : target
  for (const candidate of new Set([target, withoutSubject])) {
    const literal = candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const pattern = /^(?:zh|ja|th)(?:-|$)/.test(lang ?? '')
      ? new RegExp(literal, 'iu')
      : new RegExp('(?:^|[^\\p{L}\\p{M}\\p{N}])(' + literal + ')(?![\\p{L}\\p{M}\\p{N}])', 'iu')
    const match = pattern.exec(text)
    if (match) {
      const word = match[1] ?? match[0]
      const end = match.index + match[0].length
      return { before: text.slice(0, end - word.length), word, after: text.slice(end) }
    }
  }
  return null
}
