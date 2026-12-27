// Keep the learner's sentences and their translations together until the
// requested number of complete pairs has been checked. The cache stores prose.
export const biteLengths = {
  short: { counts: [1], instruction: 'one sentence of at most 120 characters with the main fact' },
  medium: { counts: [2], instruction: 'two short sentences with the main fact and one supporting detail' },
  long: { counts: [3, 4], instruction: 'three or four short sentences covering the main fact and all relevant details' },
}

// Require the number of translated pairs at generation time. Validate the
// returned text separately before caching it or marking the fact as seen.
export function biteSchema(length) {
  const { counts } = biteLengths[length]
  return {
    name: 'glossia_bite', strict: true,
    schema: {
      type: 'object', additionalProperties: false, required: ['pairs'],
      properties: {
        pairs: {
          type: 'array', minItems: counts[0], maxItems: counts.at(-1),
          items: {
            type: 'object', additionalProperties: false, required: ['content', 'translation'],
            properties: { content: { type: 'string' }, translation: { type: 'string' } },
          },
        },
      },
    },
  }
}

export class BiteLengthError extends Error {}

export function formatBite(pairs, language, length) {
  if (!Array.isArray(pairs) || !biteLengths[length]?.counts.includes(pairs.length)) {
    throw new BiteLengthError('Incorrect Bite length')
  }
  function paragraph(field, separator) {
    const sentences = pairs.map(pair => {
      const value = pair?.[field]
      if (typeof value !== 'string' || !value.trim()) throw new Error('Incomplete Bite sentence')
      return value.trim()
    })
    if (new Set(sentences).size !== sentences.length) throw new Error('Repeated Bite sentence')
    const text = sentences.join(separator)
    if (text.length > 1600) throw new BiteLengthError('Oversized Bite')
    return text
  }
  const content = paragraph('content', ['ja', 'zh'].includes(language) ? '' : ' ')
  const translation = paragraph('translation', ' ')
  if (length === 'short' && Array.from(content).length > 120) throw new BiteLengthError('Oversized short Bite')
  return { content, translation }
}
