import { describe, expect, it } from 'vitest';
import { isStopRequest } from '../domain/phone-consent.js';

describe('somebody asking not to be called', () => {
  it.each([
    'stop',
    'Stop.',
    'STOP!',
    'please stop',
    'Stop calling me',
    'stop calling',
    'Do not call me again',
    "don't call me",
    "Please don't call me anymore",
    'never call me again',
    'take me off your list',
    'remove my number from your list',
    'no me llames',
    'No me llames más.',
    'por favor, no me llames otra vez',
    'no me llamen',
    'deja de llamarme',
    'no vuelvas a llamar',
    'no me llames nunca más',
    'no em truquis',
    "ne m'appelez plus",
    'arrêtez de m’appeler',
    'ruf mich nicht mehr an',
    'non chiamarmi',
    'non chiamatemi più',
    'não me ligue mais',
    'pare de me ligar',
  ])('is a stop request: %s', (text) => {
    expect(isStopRequest(text)).toBe(true);
  });

  it.each([
    '',
    'hello',
    'yes, call me back tomorrow',
    "I can't stop laughing",
    'we should stop by the office on Tuesday',
    'the bus stop is next to the bank',
    'quiero que me llames mañana',
    'llámame a las cinco',
    'no puedo hablar ahora',
    'ok, thanks',
    'do call me after lunch',
  ])('is not: %j', (text) => {
    expect(isStopRequest(text)).toBe(false);
  });
});
