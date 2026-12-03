import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import RichMessageForm from '../../src/components/RichMessageForm';

vi.mock('@oxy.so/bloom/button', () => ({ Button: 'Button' }));
vi.mock('@oxy.so/bloom/dialog', () => ({ Dialog: 'Dialog' }));
vi.mock('@oxy.so/bloom/icons/RiCloseLine', () => ({ RiCloseLine: () => null }));
vi.mock('@oxy.so/bloom/text-field', () => ({ TextFieldInput: 'TextFieldInput' }));
vi.mock('@oxy.so/bloom/typography', () => ({ Text: 'Text' }));
vi.mock('react-native', async () => ({
  ...(await import('../support/style-stubs')).reactNativeStyles,
  View: 'View',
  Platform: { OS: 'web' },
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let tree: ReactTestRenderer;
const dialog = () => tree.root.findByType('Dialog' as never);
const send = () => dialog().props.actions[1];
const field = (label: string) => tree.root.findByProps({ label });
const input = (label: string, value: string) => act(() => field(label).props.onChangeText(value));

function mount(kind: ComponentProps<typeof RichMessageForm>['kind'], onSend = vi.fn()) {
  const onClose = vi.fn();
  act(() => {
    tree = create(<RichMessageForm kind={kind} onSend={onSend} onClose={onClose} />);
  });
  return { onClose, onSend };
}
afterEach(() => act(() => tree.unmount()));

describe('sharing a card from a chat', () => {
  it('keeps option identity when removing a row, requires distinct choices, trims and sends once', async () => {
    const { onSend, onClose } = mount('poll');
    expect(send().disabled).toBe(true);
    input('Question', '  Where? ');
    input('Option 1', ' Park');
    input('Option 2', ' park ');
    expect(send().disabled).toBe(true);
    act(() => tree.root.findByProps({ children: 'Add option' }).props.onPress());
    input('Option 3', ' Beach ');
    act(() => tree.root.findByProps({ accessibilityLabel: 'Remove option 2' }).props.onPress());
    expect(field('Option 2').props.value).toBe(' Beach ');
    expect(send().disabled).toBeFalsy();
    await act(async () => {
      await Promise.all([send().onPress(), send().onPress()]);
    });
    expect(onSend).toHaveBeenCalledExactlyOnceWith({
      type: 'poll',
      question: 'Where?',
      options: [
        { id: '1', label: 'Park' },
        { id: '3', label: 'Beach' },
      ],
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('caps polls at ten editable options', () => {
    mount('poll');
    for (let n = 2; n < 10; n++)
      act(() => tree.root.findByProps({ children: 'Add option' }).props.onPress());
    expect(tree.root.findAllByProps({ children: 'Add option' })).toHaveLength(0);
    expect(field('Option 10')).toBeTruthy();
  });

  it('keeps a failed contact in the form and retries with the same payload', async () => {
    const onSend = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const { onClose } = mount('contact', onSend);
    input('Name', '  Ana ');
    expect(send().disabled).toBe(true);
    input('Email', 'invalid');
    expect(send().disabled).toBe(true);
    input('Email', ' ana@example.org ');
    expect(send().disabled).toBeFalsy();
    for (let n = 0; n < 2; n++) {
      await act(async () => {
        await send().onPress();
      });
      expect(onClose).not.toHaveBeenCalled();
      expect(tree.root.findByProps({ role: 'alert' })).toBeTruthy();
      expect(field('Email').props.value).toBe(' ana@example.org ');
    }
    await act(async () => {
      await send().onPress();
    });
    expect(onClose).toHaveBeenCalledOnce();
    for (const call of onSend.mock.calls)
      expect(call).toEqual([{ type: 'contact', name: 'Ana', email: 'ana@example.org' }]);
  });

  it('accepts explicit decimal coordinates with signs or comma, and treats a blank as missing', async () => {
    const { onSend } = mount('location');
    input('Longitude', '180');
    expect(send().disabled).toBe(true);
    for (const invalid of ['91', '-91', ' ', '2e2', '0x0']) {
      input('Latitude', invalid);
      expect(send().disabled).toBe(true);
    }
    input('Latitude', '-12,75');
    input('Longitude', '-181');
    expect(send().disabled).toBe(true);
    input('Longitude', '0');
    input('Place name (optional)', '  Muelle ');
    await act(async () => {
      await send().onPress();
    });
    expect(onSend).toHaveBeenCalledExactlyOnceWith({
      type: 'location',
      latitude: -12.75,
      longitude: 0,
      title: 'Muelle',
    });
  });
});
