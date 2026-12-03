import type { ChatMessageMedia, Message } from '@gemies/sdk/model';
import { GEMIES_HOME } from './demo-link-preview';

export type DemoAuthor = NonNullable<Message['agentInfo']>;
export type DemoChunk = { delay: number; text: string };
export type DemoLine = { chunks: readonly DemoChunk[]; previewUrl?: string };
type Scene = {
  id: string;
  author: DemoAuthor;
  /** Reading time before the next author starts. */
  pause: number;
} & (DemoLine | { card: ChatMessageMedia });

export const examplePrompt = '¿Qué queda por comprobar en la demo?';
export const openingLine: DemoLine = {
  chunks: [
    { delay: 430, text: 'Lo he añadido ' },
    { delay: 430, text: 'a la lista ' },
    { delay: 480, text: 'de comprobaciones.' },
    { delay: 330, text: '\u2029' },
    { delay: 1300, text: 'Después ' },
    { delay: 420, text: 'revisaré ' },
    { delay: 460, text: 'que los borradores ' },
    { delay: 380, text: 'sigan guardados ' },
    { delay: 570, text: 'al volver ' },
    { delay: 480, text: 'al chat.' },
  ],
};

function line(...chunks: string[]): DemoLine {
  return { chunks: chunks.map((text) => ({ delay: 600, text })) };
}

export function replyToDemoMessage(content: Message['content']): DemoLine {
  const card = Array.isArray(content) ? content.find((part) => part.type !== 'text') : undefined;
  switch (card?.type) {
    case 'contact':
      return line('Gracias por el contacto. ', 'Lo tenemos a mano si hace falta avisar.');
    case 'location':
      return line('Ya tengo la ubicación. ', 'Podemos usarla como punto de encuentro.');
    case 'poll':
      return line('Ya veo la encuesta. ', 'Así podemos comparar las opciones en el chat.');
    default:
      return {
        chunks: [...line('Tomo nota ', 'para la prueba.').chunks, ...openingLine.chunks.slice(3)],
      };
  }
}

export function meetupScript(lead: DemoAuthor, group?: readonly DemoAuthor[]): Scene[] {
  const planner = group?.[1] ?? lead;
  const guide = group?.[2] ?? lead;
  return [
    {
      id: 'meetup-plan',
      author: planner,
      pause: 1050,
      ...line(
        '¿Y si quedamos ',
        'para hacer la prueba ',
        'con nuestros móviles? ',
        group?.length ? 'Os dejo dos horarios.' : 'Te dejo dos horarios.',
      ),
    },
    {
      id: 'meetup-poll',
      author: planner,
      pause: 1100,
      card: {
        type: 'poll',
        question: '¿Cuándo nos va bien probar la app juntos?',
        options: [
          { id: 'morning', label: 'Por la mañana', votes: 2 },
          { id: 'afternoon', label: 'Por la tarde', votes: 1 },
        ],
      },
    },
    {
      id: 'meetup-directions',
      author: guide,
      pause: 1500,
      ...line(
        'Propongo un sitio ',
        'céntrico. ',
        'Podemos encontrarnos ',
        'junto a las fuentes ',
        'de la plaza.',
      ),
    },
    {
      id: 'meetup-location',
      author: guide,
      pause: 1150,
      card: {
        type: 'location',
        title: 'Plaça de Catalunya',
        address: 'Barcelona',
        latitude: 41.387,
        longitude: 2.17,
      },
    },
    {
      id: 'meetup-logistics',
      author: lead,
      pause: 2000,
      ...line('Perfecto. ', 'Si alguien llega tarde, ', 'puede escribir ', 'al equipo de diseño.'),
    },
    {
      id: 'meetup-contact',
      author: lead,
      pause: 1150,
      card: {
        type: 'contact',
        name: 'Equipo de diseño',
        phone: '+1 202 555 0143',
        email: 'diseno@example.org',
      },
    },
    {
      id: 'meetup-checklist',
      author: planner,
      pause: 1750,
      ...line(
        'Para la prueba ',
        'basta con traer el móvil. ',
        'Podemos empezar ',
        'escribiendo un borrador sin conexión.',
      ),
    },
    {
      id: 'meetup-wrap',
      author: lead,
      pause: 1400,
      ...line(
        'Así que ya tenemos ',
        'el sitio y el plan.',
        '\u2029',
        'Para abrir la demo: ',
        GEMIES_HOME,
      ),
      previewUrl: GEMIES_HOME,
    },
  ];
}
