// Joins the public group list (newspaper lib/groups.mjs) with the private chatroom usernames in
// groups.private.mjs. groups.private.mjs is not committed; groups.example.mjs shows its shape.
import { existsSync } from 'node:fs';
import { load } from '../lib/newspaper-root.mjs';

const { groups: publicGroups, collectedGroups: publicCollectedGroups } = await load('lib/groups.mjs');
const privateFile = new URL('./groups.private.mjs', import.meta.url);

// Every public field plus `username` (primary) and `usernames` (array of 1+ rooms), in reader order.
export function joinGroups(chatrooms, list = publicGroups) {
  return list.map(group => {
    const raw = chatrooms[group.id];
    const usernames = Array.isArray(raw) ? raw : (raw ? [raw] : []);
    if (!usernames.length) throw new Error(`No chatroom username for ${group.id}; add it to pipeline/groups.private.mjs`);
    return { ...group, username: usernames[0], usernames };
  });
}

let loaded;
// Reads groups.private.mjs on first use, so that importing a collector never requires it.
export async function privateConfig() {
  loaded ??= (async () => {
    if (!existsSync(privateFile)) {
      throw new Error('Missing pipeline/groups.private.mjs. Copy groups.example.mjs to groups.private.mjs and fill in the real values.');
    }
    const config = await import(privateFile.href);
    for (const [id, entry] of Object.entries(config.chatrooms || {})) {
      const list = Array.isArray(entry) ? entry : [entry];
      if (!list.length || list.some(u => !/^\d+@chatroom$/.test(u))) {
        throw new Error(`groups.private.mjs: ${id} still has a placeholder chatroom username`);
      }
    }
    return { chatrooms: config.chatrooms || {} };
  })();
  return loaded;
}

export const chatGroups = async () => joinGroups((await privateConfig()).chatrooms);
export const collectedChatGroups = async date => joinGroups((await privateConfig()).chatrooms, publicCollectedGroups(date));
