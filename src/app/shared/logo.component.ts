import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TPipe } from '../core/i18n';

/** Логотип: буква «А», которую пересекает река Аму, и название «Amu Market». */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-logo',
  standalone: true,
  imports: [RouterLink, TPipe],
  template: `
    <a routerLink="/" class="logo" [attr.aria-label]="'Amu Market — на главную' | t">
      <svg width="32" height="29" viewBox="4 10 92 84" aria-hidden="true" focusable="false">
        <path fill="var(--color-logo)" d="M25.48 56.42L42.63 15.88A8 8 0 0 1 57.37 15.88L77.13 62.6C74.95 61.97 72.75 60.77 70.5 59C65.78 55.29 61.28 54.08 56.7 55.38L50 39.53L40.02 63.12C36.55 63.2 33.09 61.82 29.5 59C28.14 57.93 26.81 57.08 25.48 56.42ZM19.78 69.89L15.13 80.88A8 8 0 0 0 29.87 87.12L34.19 76.89C32.65 76.21 31.09 75.25 29.5 74C26.18 71.4 22.98 70.02 19.78 69.89ZM83.57 77.81L84.87 80.88A8 8 0 0 1 70.13 87.12L62.96 70.17C65.44 70.71 67.94 71.99 70.5 74C74.97 77.51 79.24 78.78 83.57 77.81Z" />
        <path fill="none" stroke="#FFC93C" stroke-width="8" stroke-linecap="round" d="M9 66.5C16 61 22.5 61 29.5 66.5C36.5 72 43 72 50 66.5C57 61 63.5 61 70.5 66.5C77.5 72 84 72 91 66.5" />
      </svg>
      <span class="word">Amu Market</span>
    </a>
  `,
  styles: `
    :host { display: inline-flex }
    /* Поле нажатия 44px по высоте, а вёрстка шапки как у 24px-логотипа */
    .logo { display: flex; align-items: center; gap: 8px; min-height: 44px; margin-block: -10px; color: inherit }
    .word { font-size: 24px; line-height: 1; font-weight: 800; letter-spacing: -0.04em; white-space: nowrap }
  `,
})
export class LogoComponent {}
