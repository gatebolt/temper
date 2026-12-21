import { defineWeb } from '@kaneo/plugin-sdk/web';
import { HelloPage } from './hello-page.js';

export default defineWeb({
  pages: [{ id: 'hello', title: 'Console', component: HelloPage }],
});
