// TelegramService exports a singleton — we test the pure helper methods directly
const telegramService = require('../../services/telegram');

describe('TelegramService', () => {
  describe('escapeMarkdown', () => {
    test('escapes underscore', () => {
      expect(telegramService.escapeMarkdown('hello_world')).toBe('hello\\_world');
    });

    test('escapes asterisk', () => {
      expect(telegramService.escapeMarkdown('bold*text')).toBe('bold\\*text');
    });

    test('escapes brackets', () => {
      expect(telegramService.escapeMarkdown('[link](url)')).toBe('\\[link\\]\\(url\\)');
    });

    test('escapes backtick and tilde', () => {
      expect(telegramService.escapeMarkdown('`code` ~strike~')).toBe('\\`code\\` \\~strike\\~');
    });

    test('escapes special chars > # + = | { }', () => {
      expect(telegramService.escapeMarkdown('> # + = | { }')).toBe('\\> \\# \\+ \\= \\| \\{ \\}');
    });

    test('returns empty string for null/undefined', () => {
      expect(telegramService.escapeMarkdown(null)).toBe('');
      expect(telegramService.escapeMarkdown(undefined)).toBe('');
    });

    test('escapes backslash', () => {
      expect(telegramService.escapeMarkdown('a\\b')).toBe('a\\\\b');
    });

    test('plain text unchanged', () => {
      expect(telegramService.escapeMarkdown('hello world 123')).toBe('hello world 123');
    });
  });

  describe('parseChatId', () => {
    test('parses plain channel ID', () => {
      const r = telegramService.parseChatId('-1001234567890');
      expect(r.chat_id).toBe('-1001234567890');
      expect(r.thread_id).toBeUndefined();
    });

    test('parses channel ID with topic', () => {
      const r = telegramService.parseChatId('-1001234567890/42');
      expect(r.chat_id).toBe('-1001234567890');
      expect(r.thread_id).toBe(42);
    });

    test('handles numeric string input', () => {
      const r = telegramService.parseChatId('123456');
      expect(r.chat_id).toBe('123456');
      expect(r.thread_id).toBeUndefined();
    });
  });

  describe('formatError', () => {
    test('chat not found → Chinese message', () => {
      expect(telegramService.formatError('chat not found')).toContain('频道不存在');
    });

    test('not enough rights → Chinese message', () => {
      expect(telegramService.formatError('not enough rights')).toContain('权限');
    });

    test('bot was blocked → Chinese message', () => {
      expect(telegramService.formatError('bot was blocked')).toContain('屏蔽');
    });

    test('Forbidden → Chinese message', () => {
      expect(telegramService.formatError('Forbidden: bot is not a member')).toContain('权限不足');
    });

    test('unknown error → generic message', () => {
      expect(telegramService.formatError('some random error')).toContain('发送失败');
    });
  });
});
