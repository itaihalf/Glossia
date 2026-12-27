// Same fact and profile for all three lengths so switching is easy to test.
const main = { content: 'Το χταπόδι έχει τρεις καρδιές.', translation: 'An octopus has three hearts.' }
export const octopus = {
  short: [main],
  medium: [
    main,
    {
      content: 'Οι δύο στέλνουν αίμα στα βράγχια και η τρίτη στο υπόλοιπο σώμα.',
      translation: 'Two send blood to the gills and the third sends it to the rest of the body.',
    },
  ],
  long: [
    main,
    { content: 'Οι δύο στέλνουν αίμα στα βράγχια.', translation: 'Two send blood to the gills.' },
    { content: 'Εκεί το αίμα παίρνει οξυγόνο από το νερό.', translation: 'There, the blood picks up oxygen from the water.' },
    {
      content: 'Η τρίτη καρδιά στέλνει το αίμα με το οξυγόνο στο υπόλοιπο σώμα.',
      translation: 'The third heart sends the oxygen-rich blood to the rest of the body.',
    },
  ],
}

// A fourth value gives the English meaning of the specific form in the Bite.
const dictionary = {
  το: ['το', 'the'], χταπόδι: ['χταπόδι', 'octopus', 'noun'], έχει: ['έχω', 'to have', 'verb', 'it has'],
  τρεις: ['τρεις', 'three'], καρδιές: ['καρδιά', 'heart', 'noun', 'hearts'], οι: ['οι', 'the'],
  δύο: ['δύο', 'two'], στέλνουν: ['στέλνω', 'to send', 'verb', 'they send'], αίμα: ['αίμα', 'blood', 'noun'],
  στα: ['σε', 'to', 'preposition', 'to the'], βράγχια: ['βράγχιο', 'gill', 'noun', 'gills'],
  και: ['και', 'and', 'conjunction'], η: ['η', 'the'], τρίτη: ['τρίτος', 'third', 'adjective'],
  στο: ['σε', 'to', 'preposition', 'to the'], υπόλοιπο: ['υπόλοιπος', 'remaining', 'adjective', 'rest of'],
  σώμα: ['σώμα', 'body', 'noun'], εκεί: ['εκεί', 'there', 'adverb'],
  παίρνει: ['παίρνω', 'to pick up', 'verb', 'it picks up'], οξυγόνο: ['οξυγόνο', 'oxygen', 'noun'],
  από: ['από', 'from', 'preposition'], νερό: ['νερό', 'water', 'noun'],
  καρδιά: ['καρδιά', 'heart', 'noun'], στέλνει: ['στέλνω', 'to send', 'verb', 'it sends'],
  με: ['με', 'with', 'preposition'],
}

export function sampleWord(word, length, context = '') {
  const key = word.toLowerCase()
  const [base_form, translation, part_of_speech = 'other', encountered_translation = translation] = dictionary[key] || []
  const pair = octopus[length].find(({ content }) => context
    ? content === context.trim()
    : content.toLowerCase().split(/[ .]+/).includes(key))
  return {
    base_form, translation, part_of_speech, encountered_form: word, encountered_translation,
    example_source: pair?.content, example_translation: pair?.translation,
  }
}
