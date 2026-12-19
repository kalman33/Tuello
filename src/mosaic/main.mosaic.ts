import { provideHttpClient, withXhr } from '@angular/common/http';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { provideTranslateHttpLoader } from '@ngx-translate/http-loader';
import { MosaicShellComponent } from '../app/mosaic/mosaic-shell/mosaic-shell.component';

chrome.storage.local.get(['language'], (result) => {
  const lang = (result['language'] as string) ?? 'en';

  bootstrapApplication(MosaicShellComponent, {
    providers: [
      provideTranslateService({
        lang,
        fallbackLang: 'en',
        loader: provideTranslateHttpLoader({
          prefix: './assets/i18n/',
          suffix: '.json'
        })
      }),
      provideAnimations(),
      provideHttpClient(withXhr())
    ]
  }).catch((err) => console.error(err));
});
