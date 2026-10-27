import assert from 'node:assert/strict';
import test from 'node:test';
import { canApplyConversationResponse } from '../shared/conversation-selection.js';

test('only the still-selected customer conversation can replace the current thread', () => {
  assert.equal(canApplyConversationResponse('lost-a', 'lost-a'), true);
  assert.equal(canApplyConversationResponse('lost-b', 'lost-a'), false);
  assert.equal(canApplyConversationResponse('', 'lost-a'), false);
});
