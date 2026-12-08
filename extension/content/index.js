// Entry point of dist/content.js. The popup injects the bundle into a frame, then calls globalThis.Alfred.
import { runApplication } from './application.js';

globalThis.Alfred = { runApplication };
