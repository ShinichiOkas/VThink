// Entry for the browser bundle served at /vendor/yjs.js (built by server/main.js with esbuild).
// The web client uses plain classic scripts; this exposes Yjs and the provider as globals.
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';

window.Y = Y;
window.YWebsocketProvider = WebsocketProvider;
