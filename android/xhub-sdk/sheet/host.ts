import { post } from '../../../src/web/bridge.js';
import { bridgeGameBackend, mountXHubSheet } from '../../../src/web/index.js';
import type { Bank } from '../../../src/web/types.js';

/** Банки СБП с логотипами, их вставляет build.mjs. */
declare const BANKS: readonly Bank[];

if (CSS.supports('inset', '0px')) {
  mountXHubSheet({ backend: bridgeGameBackend(), locale: navigator.language.startsWith('ru') ? 'ru' : 'en' }, BANKS);
} else {
  post({ v: 1, type: 'closed', result: { status: 'failed', reason: 'WEBVIEW_OUTDATED' } });
}
