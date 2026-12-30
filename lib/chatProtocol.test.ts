import { describe, expect, it } from 'vitest';
import {
  chatLinkParts,
  countNewMentions,
  countNewUnread,
  decodeChatContent,
  encodeChatContent,
  formatChatTime,
  shouldShowChatTime,
  insertMention,
  mergeChatMessages,
  mentionBeforeCaret,
  setChatSendFailed,
  type ChatMsg,
} from './chatProtocol';

const msg = (id: string, ts: number, isLocal = false): ChatMsg => ({
  clientMessageId: id,
  senderIdentity: isLocal ? 'me' : 'other',
  senderName: isLocal ? 'Me' : 'Other',
  message: id,
  timestamp: ts,
  isLocal,
});

describe('mergeChatMessages', () => {
  it('keeps one copy per id, oldest first, the later copy winning', () => {
    const merged = mergeChatMessages([msg('b', 2), { ...msg('a', 1, true), sendFailed: true }], [msg('a', 1, true), msg('c', 3)]);
    expect(merged.map((m) => m.clientMessageId)).toEqual(['a', 'b', 'c']);
    expect(merged[0].sendFailed).toBeUndefined();
  });
});

describe('countNewUnread', () => {
  it("counts only other people's messages not seen before", () => {
    const current = [msg('a', 1), msg('b', 2, true)];
    expect(countNewUnread(current, [msg('a', 1), msg('c', 3), msg('d', 4, true), msg('e', 5)])).toBe(2);
    expect(countNewUnread(current, [])).toBe(0);
  });
});

describe('setChatSendFailed', () => {
  it('marks and clears one message', () => {
    const marked = setChatSendFailed([msg('a', 1, true), msg('b', 2, true)], 'b', true);
    expect(marked.map((m) => !!m.sendFailed)).toEqual([false, true]);
    expect(setChatSendFailed(marked, 'b', false)[1].sendFailed).toBeUndefined();
  });
});

describe('meeting clock and mentions', () => {
  it('shows a WeChat clock, and only repeats it after five minutes', () => {
    const at = (day: number, hour: number, minute: number) => new Date(2026, 11, day, hour, minute).getTime();
    const now = at(3, 14, 0);
    expect(formatChatTime(at(3, 13, 37), now, 'zh')).toBe('13:37');
    expect(formatChatTime(at(2, 13, 37), now, 'zh')).toBe('昨天 13:37');
    expect(formatChatTime(at(1, 9, 5), now, 'zh')).toBe('星期二 09:05');
    expect(formatChatTime(new Date(2026, 10, 20, 8, 30).getTime(), now, 'zh')).toBe('11月20日 08:30');
    expect(formatChatTime(new Date(2025, 0, 2, 8, 1).getTime(), now, 'zh')).toBe('2025年1月2日 08:01');
    expect(shouldShowChatTime(null, at(3, 13, 37))).toBe(true);
    expect(shouldShowChatTime(at(3, 13, 37), at(3, 13, 40))).toBe(false);
    expect(shouldShowChatTime(at(3, 13, 37), at(3, 13, 42))).toBe(true);
  });

  it('round-trips a quote and a mention, and leaves plain text plain', () => {
    const text = 'hi @Ada please look';
    const encoded = encodeChatContent({
      message: text,
      mentions: [{ identity: 'ada', name: 'Ada', start: 3, end: 7 }],
      quote: { clientMessageId: 'q1', senderName: 'Bea', preview: 'earlier' },
    });
    const decoded = decodeChatContent(encoded);
    expect(decoded.message).toBe(text);
    expect(decoded.mentions).toEqual([{ identity: 'ada', name: 'Ada', start: 3, end: 7 }]);
    expect(decoded.quote?.clientMessageId).toBe('q1');
    expect(encodeChatContent({ message: 'plain' })).toBe('plain');
  });

  it('inserts a whole mention and backspace removes that token', () => {
    const next = insertMention('hello @', 8, 6, { identity: 'ada', name: 'Ada' }, []);
    expect(next.text).toBe('hello @Ada ');
    expect(mentionBeforeCaret(next.text, next.mentions[0].end, next.mentions)?.name).toBe('Ada');
  });

  it('counts mentions of me and of everyone', () => {
    const incoming = [{ ...msg('c', 3), mentions: [{ identity: '*', name: 'Everyone', start: 0, end: 9 }] }];
    expect(countNewMentions([msg('a', 1)], incoming, 'me')).toBe(1);
    expect(countNewMentions([msg('c', 3)], incoming, 'me')).toBe(0);
  });
});

describe('chatLinkParts', () => {
  it('finds http(s) links and leaves the rest as text', () => {
    expect(chatLinkParts('see https://example.com/q3-review now')).toEqual([
      { text: 'see ' },
      { text: 'https://example.com/q3-review', href: 'https://example.com/q3-review' },
      { text: ' now' },
    ]);
  });

  it('keeps sentence punctuation outside the link', () => {
    expect(chatLinkParts('Link: http://a.cn/x?y=1.')).toEqual([
      { text: 'Link: ' },
      { text: 'http://a.cn/x?y=1', href: 'http://a.cn/x?y=1' },
      { text: '.' },
    ]);
    expect(chatLinkParts('(https://a.com/b)')[1]).toEqual({ text: 'https://a.com/b', href: 'https://a.com/b' });
  });

  it('keeps a closing bracket that belongs to the link', () => {
    expect(chatLinkParts('https://en.wikipedia.org/wiki/Foo_(bar)')[0].href).toBe('https://en.wikipedia.org/wiki/Foo_(bar)');
  });

  it('never links other schemes or bare text', () => {
    expect(chatLinkParts('javascript:alert(1) ftp://x.com example.com')).toEqual([
      { text: 'javascript:alert(1) ftp://x.com example.com' },
    ]);
    expect(chatLinkParts('https://')).toEqual([{ text: 'https://' }]);
  });

  it('handles several links and plain text', () => {
    expect(chatLinkParts('hello')).toEqual([{ text: 'hello' }]);
    expect(chatLinkParts('https://a.com and https://b.com').filter((p) => p.href).map((p) => p.href)).toEqual([
      'https://a.com',
      'https://b.com',
    ]);
  });
});

