'use strict';

importScripts('planner.js');

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== 'stack-pilot:plan' || !sender.tab) return;
  try {
    reply({ plan: TetrisPlanner.plan(message.state, message.options) });
  } catch (error) {
    reply({ error: error.message || 'Move search failed.' });
  }
});
