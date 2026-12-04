import { ComposerEmojiButton, type EmojiGroup } from '@oxy.so/bloom/chat-composer';
import { type RefObject, useMemo } from 'react';
import type { TextInputHandle } from '../lib/text-input';
import { useLabels } from '../lib/labels';

interface Category {
  key: string;
  label: [string, string];
  entries: ReadonlyArray<[string, string, string]>;
}

const categories: Category[] = [
  {
    key: 'smileys',
    label: ['Faces', 'Caras'],
    entries: [
      ['😀', 'grin smile', 'sonrisa'],
      ['😂', 'tears of joy laugh', 'risa alegría'],
      ['😊', 'happy smile', 'feliz'],
      ['🥰', 'in love', 'enamorado'],
      ['😍', 'heart eyes', 'ojos de corazón'],
      ['😘', 'kiss', 'beso'],
      ['😎', 'cool sunglasses', 'gafas de sol'],
      ['🥳', 'party', 'fiesta'],
      ['🤔', 'thinking', 'pensando'],
      ['😮', 'surprised', 'sorpresa'],
      ['😅', 'smiling sweat', 'risa nerviosa'],
      ['😢', 'sad cry', 'llanto tristeza'],
      ['😭', 'crying', 'llorando'],
      ['😴', 'sleepy', 'sueño'],
      ['🤩', 'star eyes', 'ojos de estrella'],
      ['😉', 'wink', 'guiño'],
      ['🙃', 'upside down', 'al revés'],
    ],
  },
  {
    key: 'people',
    label: ['Gestures', 'Gestos'],
    entries: [
      ['👋', 'wave hello', 'hola saludo'],
      ['👍', 'thumbs up yes', 'pulgar arriba sí'],
      ['👎', 'thumbs down no', 'pulgar abajo'],
      ['👏', 'applause', 'aplausos'],
      ['🙏', 'thanks', 'gracias'],
      ['🙌', 'raised hands', 'manos arriba'],
      ['🫶', 'heart hands', 'manos corazón'],
      ['💪', 'strong', 'fuerza'],
      ['👌', 'okay', 'perfecto'],
      ['🤞', 'fingers crossed', 'dedos cruzados'],
      ['🤝', 'handshake', 'apretón de manos'],
      ['✌️', 'peace', 'paz'],
    ],
  },
  {
    key: 'nature',
    label: ['Nature', 'Naturaleza'],
    entries: [
      ['🐶', 'dog', 'perro'],
      ['🐱', 'cat', 'gato'],
      ['🐸', 'frog', 'rana'],
      ['🐝', 'bee', 'abeja'],
      ['🦋', 'butterfly', 'mariposa'],
      ['🌻', 'sunflower', 'girasol'],
      ['🌱', 'seedling', 'brote'],
      ['🌈', 'rainbow', 'arcoíris'],
      ['☀️', 'sun', 'sol'],
      ['🌙', 'moon', 'luna'],
      ['🔥', 'fire', 'fuego'],
    ],
  },
  {
    key: 'food',
    label: ['Food & drink', 'Comida y bebida'],
    entries: [
      ['🍎', 'apple', 'manzana'],
      ['🍊', 'orange', 'naranja'],
      ['🍉', 'watermelon', 'sandía'],
      ['🍕', 'pizza', 'pizza'],
      ['🌮', 'taco', 'taco'],
      ['🍔', 'burger', 'hamburguesa'],
      ['🍿', 'popcorn', 'palomitas'],
      ['🎂', 'birthday cake', 'pastel cumpleaños'],
      ['☕', 'coffee', 'café'],
      ['🥂', 'cheers', 'brindis'],
    ],
  },
  {
    key: 'activity',
    label: ['Activities', 'Actividades'],
    entries: [
      ['⚽', 'soccer football', 'fútbol'],
      ['🏀', 'basketball', 'baloncesto'],
      ['🏆', 'trophy', 'trofeo'],
      ['🎉', 'celebration party', 'celebración fiesta'],
      ['🎁', 'gift', 'regalo'],
      ['🎮', 'gaming', 'videojuegos'],
      ['🎵', 'music', 'música'],
      ['🎨', 'art', 'arte'],
    ],
  },
  {
    key: 'objects',
    label: ['Objects', 'Objetos'],
    entries: [
      ['💡', 'idea light bulb', 'idea bombilla'],
      ['🚀', 'rocket launch', 'cohete lanzamiento'],
      ['📱', 'phone mobile', 'teléfono móvil'],
      ['💻', 'computer laptop', 'ordenador portátil'],
      ['📸', 'camera', 'cámara'],
      ['📚', 'books', 'libros'],
      ['📌', 'pin', 'chincheta'],
      ['🗓️', 'calendar', 'calendario'],
      ['🔑', 'key', 'llave'],
      ['🔔', 'bell', 'campana'],
    ],
  },
  {
    key: 'symbols',
    label: ['Symbols', 'Símbolos'],
    entries: [
      ['❤️', 'red heart love', 'corazón rojo amor'],
      ['🧡', 'orange heart', 'corazón naranja'],
      ['💛', 'yellow heart', 'corazón amarillo'],
      ['💚', 'green heart', 'corazón verde'],
      ['💙', 'blue heart', 'corazón azul'],
      ['💜', 'purple heart', 'corazón morado'],
      ['🖤', 'black heart', 'corazón negro'],
      ['🤍', 'white heart', 'corazón blanco'],
      ['✨', 'sparkles', 'destellos'],
      ['⭐', 'star', 'estrella'],
      ['✅', 'check done', 'hecho completado'],
      ['❌', 'cross', 'cruz'],
      ['💯', 'hundred', 'cien'],
    ],
  },
];

export interface ComposerEmojiPickerProps {
  inputRef: RefObject<TextInputHandle | null>;
  insertEmoji: (emoji: string) => void;
  onKeyboardHint: () => void;
}

export function ComposerEmojiPicker({ insertEmoji }: ComposerEmojiPickerProps) {
  const { locale, t } = useLabels();
  const spanish = locale.toLowerCase().split('-')[0] === 'es';
  const groups = useMemo<EmojiGroup[]>(
    () =>
      categories.map(({ key, label, entries }) => ({
        key,
        label: label[spanish ? 1 : 0],
        emojis: entries.map(([char, en, es]) => ({
          char,
          name: spanish ? es : en,
          keywords: [es, en],
        })),
      })),
    [spanish],
  );
  return (
    <ComposerEmojiButton
      label={t('composer.insertEmoji')}
      placeholder={t('composer.searchEmoji')}
      emptyText={t('composer.noEmojiFound')}
      groups={groups}
      closeOnSelect={false}
      onSelectEmoji={insertEmoji}
      testID="gemie-composer-emoji"
    />
  );
}
