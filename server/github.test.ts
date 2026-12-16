import { describe, expect, it } from 'vitest';
import { humanCommenters } from './github.ts';

const user = (login: string) => ({ login, __typename: 'User' });
const bot = (login: string) => ({ login, __typename: 'Bot' });

describe('humanCommenters', () => {
  it('keeps the people who commented on someone else\'s PR', () => {
    expect(humanCommenters('alice', [user('bob'), user('carol')])).toEqual(['bob', 'carol']);
  });

  it('drops bots, which comment on nearly every PR', () => {
    // Real examples from dcc-backend: all three appear on almost every open PR.
    expect(humanCommenters('alice', [bot('coderabbitai'), bot('github-actions'), bot('claude')])).toEqual([]);
    expect(humanCommenters('alice', [user('dependabot[bot]')])).toEqual([]);
  });

  it("drops the author's own comments and replies, case-insensitively", () => {
    expect(humanCommenters('alice', [user('alice'), user('ALICE')])).toEqual([]);
    expect(humanCommenters('Alice', [user('alice'), user('bob')])).toEqual(['bob']);
  });

  it('de-duplicates someone who commented several times, and ignores deleted accounts', () => {
    expect(humanCommenters('alice', [user('bob'), user('bob'), null, user('carol')])).toEqual(['bob', 'carol']);
  });
});
