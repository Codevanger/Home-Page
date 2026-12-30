import { SiteController } from './util/classes/site/controller.ts';

document.addEventListener(
  'DOMContentLoaded',
  async () => {
    try {
      await new SiteController().init();
    } finally {
      window.dispatchEvent(new Event('desktop-ready'));
    }
  },
  { once: true },
);
