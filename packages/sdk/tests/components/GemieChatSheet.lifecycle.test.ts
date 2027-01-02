import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (file: string) =>
  readFileSync(new URL(`../../src/components/${file}`, import.meta.url), 'utf8');
const source = read('GemieChatSheet.tsx');
const content = read('GemieChatContent.tsx');
// What the person does with the composer — sending, the first turn, the initial one — is its hook's.
const composer = read('../hooks/useChatComposer.ts');

describe('GemieChatSheet request lifecycle wiring', () => {
  it('detaches both chats when the imperative dismiss begins', () => {
    expect(source).toMatch(
      /const handleDismiss = useCallback\(\(\) => \{\s*conversationDetachRef\.current\?\.\(\);\s*mainDetachRef\.current\?\.\(\);/,
    );
  });

  it('detaches the reader when a drag, backdrop press, Back or Escape starts closing either sheet', () => {
    expect(source).toMatch(/onDismissAttempt=\{onMainDismissAttempt\}/);
    expect(source).toMatch(/onDismissAttempt=\{onConversationDismissAttempt\}/);
    expect(source).toMatch(
      /const onConversationDismissAttempt = useCallback\(\(\) => \{\s*conversationDetachRef\.current\?\.\(\);\s*conversationControls\.current\?\.endVoice\(\);\s*return true;/,
    );
  });

  it("registers each sheet's own detach callback with its chat content", () => {
    expect(source).toMatch(/onDetachReady=\{registerMainDetach\}/);
    expect(source).toMatch(/onDetachReady=\{registerConversationDetach\}/);
  });
});

describe('GemieChatSheet stacking', () => {
  it('opens the conversation in a second sheet over the main one, a fresh chat each time', () => {
    expect(source).toMatch(/onStart=\{startConversation\}/);
    expect(source).toMatch(/\{conversation \? \(\s*<GemieChatContent\s+key=\{conversation\.key\}/);
    expect(source).toMatch(/const stacked = \(body: ReactNode\) => \(\s*<BottomSheet/);
    expect(source).toMatch(/initialTurn=\{conversation\.turn\}/);
  });

  it('picks a stored conversation up in the same stacked sheet, offered under the greeting', () => {
    expect(source).toMatch(/conversationId=\{conversation\.conversationId\}/);
    expect(source).toMatch(/onConversationChange=\{followConversation\}/);
    expect(source).toMatch(
      /<GemieRecentConversations agentId=\{agent\?\.id\} onOpen=\{resumeConversation\} \/>/,
    );
    expect(content).toMatch(/\{welcomeAccessory\}/);
  });

  it("takes the conversation's back button to the main screen, closing only the top sheet", () => {
    expect(source).toMatch(/onBack=\{closeConversation\}/);
    expect(source).toMatch(/onClear=\{closeConversation\}/);
    expect(source).not.toMatch(/onBack=\{handleDismiss\}/);
  });

  it('has no header over the main screen: only the conversation sheet draws one', () => {
    expect(source.match(/<GemieChatHeader/g)).toHaveLength(1);
  });

  it("hands an empty chat's first turn to the host and sends the initial turn once", () => {
    expect(content).toMatch(/onStart\?: \(turn: GemieTurn\) => void/);
    expect(composer).toMatch(/if \(startsElsewhere\) \{[\s\S]*?onStart\(\{ text, \.\.\.\(images/);
    expect(composer).toMatch(/initialSent\.current = true/);
  });
});

describe('GemieChatSheet thought sheet', () => {
  it("opens a turn's work in a third sheet over the conversation when the reader asks", () => {
    expect(source).toMatch(
      /showThought: \(opening\) => \{\s*if \(opening === 'automatic'\) return false;\s*thoughtRef\.current\?\.present\(\);\s*return true;/,
    );
    expect(source).toMatch(/<ThoughtPanel onClose=\{closeThought\} \/>/);
    expect(source).toMatch(/runtime,\s*bottomInset/);
  });

  it('closes with the sheet it is over, and drops the selection with it', () => {
    expect(source).toMatch(
      /const closeThought = useCallback\(\(\) => \{\s*useThoughtStore\.getState\(\)\.close\(\);\s*thoughtRef\.current\?\.dismiss\(\);/,
    );
    expect(source.match(/closeThought\(\);/g)?.length).toBeGreaterThanOrEqual(2);
  });
});

describe('GemieChatSheet avatar flights', () => {
  it('shares one flights controller and one layer between the two sheets', () => {
    expect(source.match(/useAvatarFlights\(\)/g)).toHaveLength(1);
    expect(source.match(/<AvatarFlightLayer flights=\{flights\} \/>/g)).toHaveLength(1);
    expect(source).toMatch(/const shared = \{\s*flights,/);
  });

  it('launches the greeting avatar into the header with the first turn, once the conversation sheet is open', () => {
    expect(composer).toMatch(
      /onStart\(\{ text, \.\.\.\(images\.length > 0 \? \{ images \} : \{\}\) \}\);\s*await flights\.launch\(firstFlights\)/,
    );
    expect(composer).toMatch(
      /if \(firstTurn\) await flights\.launch\(firstFlights\);\s*await sendTurn\(/,
    );
  });

  it('draws its own layer only when the host shares none', () => {
    expect(content).toMatch(
      /\{sharedFlights \? null : <AvatarFlightLayer flights=\{ownFlights\} \/>\}/,
    );
  });

  it('anchors the greeting avatar and the header participants under the same keys the flight names', () => {
    const flights = read('../lib/flights.ts');
    expect(flights).toMatch(/welcome: 'lead:welcome'/);
    expect(flights).toMatch(/profile: 'participants'/);
    expect(flights).toMatch(/from: ANCHORS\.welcome,\s*to: ANCHORS\.profile/);
    expect(read('GemieWelcomeMessage.tsx')).toMatch(/anchor=\{ANCHORS\.welcome\}/);
    expect(read('GemieParticipants.tsx')).toMatch(/flights\?\.anchor\(ANCHORS\.profile\)/);
    expect(read('GemieParticipants.tsx')).toMatch(
      /avatarHidden=\{flights\?\.isLanding\(ANCHORS\.profile\)\}/,
    );
  });
});

describe('a group chat avatar flights', () => {
  it("launches the members' avatars with a group's first turn, not the lead's", () => {
    expect(composer).toMatch(
      /group === undefined \? \[leadToProfile\(lead\)\] : groupFirstSend\(group\)/,
    );
    expect(composer).toMatch(/flights\.launch\(firstFlights\)/);
    expect(read('GemieChatContent.tsx')).toMatch(/flights,\s*group,\s*lead,/);
  });

  it('hides the answering agent reply avatar while the welcome avatar lands on it', () => {
    expect(read('thread/ThreadRow.tsx')).toMatch(/flights\.isLanding\(agentAnchor\)/);
  });
});

describe('GemieChatSheet focus', () => {
  it("hands each sheet's presented progress to its own chat, and Bloom's sheet reports it", () => {
    expect(source).toMatch(/animatedProgress=\{mainProgress\}/);
    expect(source).toMatch(/presentedProgress=\{mainProgress\}/);
    expect(source).toMatch(/animatedProgress=\{conversationProgress\}/);
    expect(source).toMatch(/presentedProgress=\{conversationProgress\}/);
  });

  it('focuses the composer on presentation unless reading proposals without a draft, without a timer', () => {
    expect(composer).toMatch(
      /useFocusWhenPresented\(presentedProgress, \(\) => \{\s*if \(!focusDraftOnly \|\| draft\.text\.length > 0\) inputRef\.current\?\.focus\(\)/,
    );
    expect(content).toMatch(/focusDraftOnly: !!renderWelcomeCards/);
    expect(content).toMatch(/inputRef=\{composer\.inputRef\}/);
    expect(read('../hooks/useFocusWhenPresented.ts')).not.toMatch(
      /setTimeout|requestAnimationFrame/,
    );
  });
});

describe('the avatar provider', () => {
  const screen = read('GemieChatScreen.tsx');

  it('wraps the sheets AND the flight layer: avatars share one capability map only under the same provider', () => {
    const open = source.indexOf('<AgentAvatarProvider');
    const close = source.indexOf('</AgentAvatarProvider>');
    expect(open).toBeGreaterThan(-1);
    expect(source.indexOf('render: main', open)).toBeGreaterThan(open);
    expect(source.indexOf('render: stacked', open)).toBeGreaterThan(open);
    const flights = source.indexOf('<AvatarFlightLayer', open);
    expect(flights).toBeGreaterThan(open);
    expect(flights).toBeLessThan(close);
  });

  it('is mounted once, by the two entry points, never by the chat they share', () => {
    expect(screen.match(/<AgentAvatarProvider/g)).toHaveLength(1);
    expect(content).not.toMatch(/(?:Agent|Alia)AvatarProvider/);
    // Bloom draws characters as SVG: there is no runtime URL to pass.
    expect(`${screen}${source}`).not.toMatch(/runtimeUrl|characterRuntimeUrl/);
  });
});

describe('GemieChatSheet.present(turn)', () => {
  it('opens the main sheet and, given a turn, starts the conversation over it', () => {
    expect(source).toMatch(
      /present: \(turn, source\) => \{\s*present\(source\);\s*if \(turn\) startConversation\(turn\);/,
    );
    expect(source).toMatch(/mainRef\.current\?\.present\(\);/);
    expect(source).toMatch(/present: \(turn\?: GemieTurn, origin\?: AskLauncherOrigin\) => void;/);
  });
});
