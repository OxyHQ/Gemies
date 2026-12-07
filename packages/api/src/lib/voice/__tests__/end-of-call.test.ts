import { describe, expect, it } from 'vitest';
import { isFarewell } from '../end-of-call.js';

describe('a goodbye ends the call', () => {
  it.each([
    'ya hablamos',
    'Hablamos luego.',
    'Bye',
    'Bye!',
    'bye bye',
    'Vale, hablamos luego',
    'Bueno pues nada, hasta luego.',
    'Perfecto, muchas gracias. Adiós.',
    'Vale, ya hablamos, gracias',
    'Venga, chao.',
    'Que tengas un buen día, nos vemos',
    'Adiós Pepe',
    'Okay, talk to you later.',
    'Thanks so much, goodbye!',
    'Alright, see you tomorrow then.',
    "I've got to go. Bye.",
    'You can hang up now',
    'Ok thanks, have a good one, bye',
    'Adéu, fins després',
    'Tchau, até logo',
    'No, nada más. Adiós.',
    'Ya puedes colgar',
  ])('%s', (utterance) => {
    expect(isFarewell(utterance, ['Pepe', 'pepe_bot'])).toBe(true);
  });
});

describe('anything else keeps talking', () => {
  it.each([
    '',
    'vale',
    'gracias',
    'ok thanks',
    'eso es todo',
    'De eso ya hablamos',
    '¿Nos vemos mañana?',
    'Can we talk later?',
    'Nice to see you',
    'Good to see you!',
    'I have to go to the bank this afternoon',
    "Don't hang up",
    'No cuelgues',
    "Don't say bye yet",
    'Adiós al estrés es lo que dice el anuncio',
    'Hasta luego dice mi jefe cada vez que sale de la oficina',
    'Bye the way, one more question',
    'Nos vemos en la reunión de las cinco',
    'How is the weather',
    'Te dejo el archivo en la carpeta',
    'Ya hablamos con el proveedor',
    'Goodbye is the title of the song. Play it.',
  ])('%s', (utterance) => {
    expect(isFarewell(utterance, ['Pepe'])).toBe(false);
  });
});
