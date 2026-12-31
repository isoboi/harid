import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { apiErrorMessage, minOrderFrom, priceChanges } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';
import { BrowserStorage } from '../../core/browser-storage.service';
import { CartService } from '../../core/cart.service';
import { availableSlots, deliveryFor, DISTRICTS, slotLabel, SLOTS, SUBURBS } from '../../core/checkout-options';
import { CLOCK } from '../../core/clock';
import { I18n, TPipe } from '../../core/i18n';
import { MarketApi } from '../../core/market-api.service';
import { injectMinOrder } from '../../core/min-order';
import { PaymentMethod } from '../../core/models';
import { OrderAccessStore, REDIRECT } from '../../core/online-payment';
import { PHONE_PATTERN, phone9 } from '../../core/phone';
import { IconComponent } from '../../shared/icon.component';
import { MoneyPipe } from '../../shared/money.pipe';
import { SkelSummaryComponent } from '../../shared/skeleton.component';

type Field = 'name' | 'phone' | 'district' | 'address' | 'slot' | 'comment';
/** Порядок полей на странице: фокус после неудачной отправки идёт на первое неверное. */
const FIELD_ORDER: Field[] = ['name', 'phone', 'district', 'address', 'slot', 'comment'];
const money = new MoneyPipe();

/** Кто и куда получал прошлый заказ — для префилла следующего. Комментарий не храним: он про один заказ. */
export interface LastAddress { name: string; district: string; address: string }
const LAST_ADDRESS = 'harid.lastAddress';

/** Сохранённый адрес, если он цел; район вне текущего списка (список поменяли) — без района. */
export function readLastAddress(v: unknown): Partial<LastAddress> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const o = v as Record<string, unknown>;
  const str = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim() : undefined);
  const out: Partial<LastAddress> = {};
  const name = str(o['name']); if (name) out.name = name;
  const address = str(o['address']); if (address) out.address = address;
  const district = str(o['district']); if (district && DISTRICTS.includes(district)) out.district = district;
  return out;
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-checkout',
  standalone: true,
  imports: [ReactiveFormsModule, RouterLink, MoneyPipe, IconComponent, SkelSummaryComponent, TPipe],
  template: `
    <div class="wrap page-top">
      <h1 class="page-title head">{{ 'Оформление заказа' | t }}</h1>
      @if (!cart.ready()) {
        <!-- Заглушка до чтения корзины: два блока полей формы и сводка справа -->
        <div class="layout" role="status" data-test="skel-checkout">
          <span class="sr-only">{{ 'Загрузка…' | t }}</span>
          <div class="sets" aria-hidden="true">
            @for (set of skelSets; track $index) {
              <div class="skel-set">
                <span class="skel skel--line legend-skel"></span>
                <div class="grid two">
                  @for (n of set; track $index) { <div class="field"><span class="skel skel--line label-skel"></span><span class="skel control-skel"></span></div> }
                </div>
              </div>
            }
          </div>
          <app-skel-summary class="side" />
        </div>
      }
      @else if (!cart.count()) { <p class="empty">{{ 'Корзина пуста.' | t }} <a routerLink="/">{{ 'К товарам' | t }}</a></p> }
      @else {
        <!-- novalidate: ошибки показываем свои, на языке страницы и под полем, а не всплывашкой браузера -->
        <form [formGroup]="form" (ngSubmit)="submit()" class="layout" novalidate>
          <div class="sets">
            <fieldset>
              <legend>{{ 'Кто получит' | t }}</legend>
              <div class="grid two">
                <div class="field">
                  <label for="co-name">{{ 'Имя' | t }}</label>
                  <input id="co-name" class="field-control" formControlName="name" autocomplete="name" maxlength="100"
                    [attr.aria-invalid]="bad('name') || null" [attr.aria-describedby]="bad('name') ? 'co-name-err' : null" />
                  @if (bad('name')) { <p class="field-error" id="co-name-err">{{ 'Укажите имя' | t }}</p> }
                </div>
                <div class="field">
                  <label for="co-phone">{{ 'Телефон' | t }}</label>
                  <div class="tel">
                    <span class="tel-prefix" id="co-phone-prefix">+992</span>
                    <input id="co-phone" class="field-control" formControlName="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="93 123 45 67"
                      [attr.aria-invalid]="bad('phone') || null" [attr.aria-describedby]="bad('phone') ? 'co-phone-prefix co-phone-err' : 'co-phone-prefix co-phone-hint'" />
                  </div>
                  @if (bad('phone')) { <p class="field-error" id="co-phone-err">{{ 'Нужен номер из 9 цифр' | t }}</p> }
                  @else { <p class="field-hint" id="co-phone-hint">{{ 'Лавка и курьер позвонят на этот номер' | t }}</p> }
                </div>
              </div>
            </fieldset>
            <fieldset>
              <legend>{{ 'Куда и когда' | t }}</legend>
              <div class="grid where">
                <div class="field">
                  <label for="co-district">{{ 'Район' | t }}</label>
                  <select id="co-district" class="field-control" formControlName="district" aria-describedby="co-district-hint">
                    @for (d of districts; track d) { <option [value]="d">{{ d }}</option> }
                  </select>
                  <p class="field-hint" id="co-district-hint">{{ deliveryHint }}</p>
                </div>
                <div class="field">
                  <label for="co-address">{{ 'Улица, дом, квартира' | t }}</label>
                  <input id="co-address" class="field-control" formControlName="address" autocomplete="street-address" maxlength="255"
                    [attr.aria-invalid]="bad('address') || null" [attr.aria-describedby]="bad('address') ? 'co-address-err' : null" />
                  @if (bad('address')) { <p class="field-error" id="co-address-err">{{ 'Укажите адрес' | t }}</p> }
                </div>
              </div>
              <div class="grid two">
                <div class="field">
                  <label for="co-slot">{{ 'Когда привезти' | t }}</label>
                  <select id="co-slot" class="field-control" formControlName="slot">
                    <!-- value — русский слот, он уходит в заказ; подпись — на языке страницы -->
                    @for (s of slots(); track s) { <option [value]="s">{{ slotText(s) }}</option> }
                  </select>
                </div>
              </div>
              <div class="field">
                <label for="co-comment">{{ 'Комментарий курьеру' | t }} <span class="opt">{{ '— необязательно' | t }}</span></label>
                <textarea id="co-comment" class="field-control" formControlName="comment" rows="2" maxlength="500"></textarea>
              </div>
            </fieldset>
            <!-- Выбор есть, только когда сервер предлагает онлайн; иначе оформление как было -->
            @if (minOrder.online()) {
              <fieldset>
                <legend>{{ 'Как оплатить' | t }}</legend>
                <div class="grid two">
                  <label class="method"><input type="radio" name="payment" value="cash" [checked]="payment() === 'cash'" (change)="payment.set('cash')" />{{ 'Наличными курьеру' | t }}</label>
                  <label class="method"><input type="radio" name="payment" value="online" [checked]="payment() === 'online'" (change)="payment.set('online')" />{{ 'Онлайн через SmartPay' | t }}</label>
                </div>
              </fieldset>
            }
          </div>
          <aside class="summary side">
            <dl>
              <div><dt>{{ 'Товары, {n} шт.' | t: { n: cart.count() } }}</dt><dd>{{ cart.itemsTotal() | money }}</dd></div>
              <div><dt>{{ cart.groups().length > 1 ? ('Доставка ({n} {shops})' | t: { n: cart.groups().length, shops: i18n.plural(cart.groups().length, shopForms) }) : ('Доставка' | t) }}</dt><dd>{{ delivery() | money }}</dd></div>
              <div class="total"><dt>{{ (online() ? 'Итого к оплате онлайн' : 'Итого наличными курьеру') | t }}</dt><dd>{{ total() | money }}</dd></div>
            </dl>
            @if (online()) {
              <p class="cash promise" data-test="online-promise"><app-icon name="shield-check" [size]="20" /><span>{{ 'После оформления откроется страница оплаты SmartPay' | t }}</span></p>
            } @else {
              <p class="cash promise" data-test="cash-promise"><app-icon name="banknote" [size]="20" /><span>{{ 'Оплата наличными курьеру · без предоплаты · проверяете товар при курьере' | t }}</span></p>
            }
            @if (error()) { <p class="field-error err" role="alert">{{ error() }}</p> }
            @if (missing()) { <p class="min-order" data-test="min-order">{{ 'Минимальный заказ {min} — добавьте ещё на {missing}' | t: { min: (minOrder.min() | money), missing: (missing() | money) } }}</p> }
            <!-- Неверная форма кнопку не отключает: она объясняет себя ошибками под полями. Отключает только минимум заказа -->
            <button class="btn submit" type="submit" [disabled]="busy() || missing() > 0">@if (busy()) { {{ 'Отправляем…' | t }} } @else if (online()) { {{ 'Заказать и оплатить {total}' | t: { total: (total() | money) } }} } @else { {{ 'Заказать — {total} наличными курьеру' | t: { total: (total() | money) } }} }</button>
          </aside>
        </form>
      }
    </div>
  `,
  styles: `
    .head { margin-bottom: 32px }
    .empty a { color: var(--color-lapis); text-decoration: underline; text-underline-offset: 2px }
    .layout { display: grid; align-items: start; gap: 40px }
    @media (min-width: 1024px) { .layout { grid-template-columns: minmax(0, 1fr) 360px } .side { position: sticky; top: 96px } }
    .sets { display: flex; flex-direction: column; gap: 40px }
    fieldset { display: flex; flex-direction: column; gap: 16px; margin: 0; padding: 0; border: 0 }
    /* legend «плавает» над рамкой — отступ даём ему самому */
    legend { margin-bottom: 16px; font-size: 20px; font-weight: 700 }
    .grid { display: grid; gap: 16px }
    @media (min-width: 640px) { .two { grid-template-columns: repeat(2, minmax(0, 1fr)) } .where { grid-template-columns: 220px minmax(0, 1fr) } }
    .opt { font-weight: 400; color: var(--color-ink-soft) }
    .promise { margin-top: 20px; font-size: 14px }
    .err { margin-top: 12px }
    .min-order { margin-top: 12px; font-size: 14px; font-weight: 500 }
    .method { display: flex; align-items: center; gap: 12px; min-height: 48px; padding: 0 14px; border: 1px solid var(--color-line); border-radius: 10px; font-weight: 500; cursor: pointer }
    .method:has(input:checked) { border-color: var(--color-ink) }
    .method input { width: 18px; height: 18px; accent-color: var(--color-lapis) }
    /* Заглушка загрузки: легенда 20px, подпись 14px и поле 48px — как у настоящих полей */
    .skel-set { display: flex; flex-direction: column; gap: 16px }
    .legend-skel { width: 140px; height: 20px; margin-block: 5px 11px }
    .label-skel { width: 90px; margin-block: 3px }
    .control-skel { display: block; height: 48px }
    .submit { min-height: 48px; height: auto; padding-block: 12px; text-wrap: balance }
  `,
})
export class CheckoutComponent {
  private readonly api = inject(MarketApi);
  private readonly router = inject(Router);
  private readonly store = inject(BrowserStorage);
  private readonly auth = inject(AuthService);
  private readonly access = inject(OrderAccessStore);
  private readonly redirect = inject(REDIRECT);
  /** Покупатель ушёл с оформления, не дождавшись ответа. */
  private left = false;
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  readonly cart = inject(CartService);
  readonly minOrder = injectMinOrder();
  readonly missing = this.minOrder.missing;
  /** Сколько полей в каждом блоке заглушки: «Кто получит» и «Куда и когда». */
  readonly skelSets = [[1, 2], [1, 2, 3, 4]];
  protected readonly i18n = inject(I18n);
  readonly shopForms: [string, string, string] = ['лавка', 'лавки', 'лавок'];
  readonly districts = DISTRICTS;
  /** «Доставка 15 смн, в Вахдат и Ҳисор — 25 смн» — цены из той же deliveryFor, что и итог. */
  readonly deliveryHint = this.i18n.t('Доставка {price}, в {places} — {suburbPrice}', {
    price: money.transform(deliveryFor(DISTRICTS[0])), places: SUBURBS.join(` ${this.i18n.t('и')} `), suburbPrice: money.transform(deliveryFor(SUBURBS[0])),
  });
  /** На сервере и в первом рендере — все слоты; по часам Душанбе фильтруем только после гидратации. */
  readonly slots = signal<string[]>(SLOTS);
  readonly busy = signal(false);
  readonly payment = signal<PaymentMethod>('cash');
  /** Платим онлайн: выбрано и сервер это предлагает. */
  readonly online = computed(() => this.minOrder.online() && this.payment() === 'online');
  readonly error = signal('');
  readonly form = inject(FormBuilder).nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2)]],
    // Пользователь вводит 9 цифр после «+992»; автозаполнение с +992 тоже проходит, phone9 его срежет
    phone: ['', [Validators.required, Validators.pattern(PHONE_PATTERN)]],
    district: [DISTRICTS[0], Validators.required],
    address: ['', [Validators.required, Validators.minLength(3)]],
    comment: [''],
    slot: [SLOTS[0], Validators.required],
  });
  private readonly district = toSignal(this.form.controls.district.valueChanges, { initialValue: this.form.controls.district.value });
  readonly delivery = computed(() => this.cart.deliveryTotal(this.district()));
  readonly total = computed(() => this.cart.itemsTotal() + this.delivery());

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.left = true));
    const clock = inject(CLOCK);
    // Только в браузере: время сервера и момент рендера не равны времени покупателя
    afterNextRender(() => {
      const list = availableSlots(clock());
      this.slots.set(list);
      const slot = this.form.controls.slot;
      if (!list.includes(slot.value)) slot.setValue(list[0]);
    });
    // Префилл только после гидратации auth и только в поля, которых пользователь ещё не трогал.
    effect(() => {
      if (!this.auth.ready()) return;
      untracked(() => {
        const { name, phone, district, address } = this.form.controls;
        const last = readLastAddress(this.store.get<unknown>(LAST_ADDRESS, null));
        // Имя из профиля важнее имени из прошлого заказа
        const buyerName = this.auth.buyer()?.name || last.name;
        // Телефон вошедшего покупателя важнее последнего номера из прошлого заказа
        const buyerPhone = phone9(this.auth.buyer()?.phone ?? '');
        const lastPhone = this.store.get<unknown>('harid.lastPhone', '');
        const prefill = buyerPhone || (typeof lastPhone === 'string' ? lastPhone : '');
        if (name.pristine && buyerName) name.setValue(buyerName);
        if (phone.pristine && prefill) phone.setValue(prefill);
        if (district.pristine && last.district) district.setValue(last.district);
        if (address.pristine && last.address) address.setValue(last.address);
      });
    });
  }

  /** Подпись слота в списке; в форме и заказе остаётся русское значение. */
  slotText(slot: string): string { return slotLabel(slot, this.i18n); }

  /** Ошибку поля показываем после касания или попытки отправки, не с первого взгляда. */
  bad(field: Field): boolean {
    const c = this.form.controls[field];
    return c.invalid && c.touched;
  }

  submit(): void {
    if (this.busy() || this.missing()) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.focusFirstInvalid();
      return;
    }
    const v = this.form.getRawValue();
    const phone = phone9(v.phone);
    this.busy.set(true); this.error.set('');
    this.api.placeOrder({
      customer: { name: v.name.trim(), phone, district: v.district, address: v.address.trim(), ...(v.comment.trim() ? { comment: v.comment.trim() } : {}) },
      slot: v.slot, payment: this.online() ? 'online' : 'cash', lines: this.cart.toOrderLines(),
    }).subscribe({
      next: (o) => {
        this.cart.clear();
        this.store.set('harid.lastPhone', phone);
        this.store.set(LAST_ADDRESS, { name: v.name.trim(), district: v.district, address: v.address.trim() } satisfies LastAddress);
        this.busy.set(false);
        // fresh=1 — страница заказа покажет благодарность и следующие шаги; переживает перезагрузку.
        // Телефона в адресе нет: заказ открывается токеном. Старый бэкенд токен не отдаёт — тогда по телефону.
        const queryParams = o.access_token ? { t: o.access_token, fresh: 1 } : { phone, fresh: 1 };
        const online = o.payment === 'online';
        // SmartPay вернёт на /order/<номер> без токена и телефона — запоминаем, чем открыть заказ
        if (online) this.access.remember(o.number, o.access_token ? { token: o.access_token } : { phone });
        // Ушедшего на другую страницу на оплату не уводим. Читаем до перехода: он сам уничтожает компонент
        const url = online && !this.left ? o.payment_url : null;
        const pay = () => { if (url) this.redirect(url); };
        // Сначала страница заказа: по «Назад» из SmartPay покупатель попадёт на неё, а не в пустое оформление.
        // Ссылки может не быть — тогда на странице заказа есть «Оплатить».
        // false — переход перебит другим; ошибка — страница заказа не загрузилась, оплату это не отменяет
        this.router.navigate(['/order', o.number], { queryParams }).then((ok) => { if (ok) pay(); }, pay);
      },
      error: (e) => {
        this.busy.set(false);
        // 409 «Цена изменилась»: корзина получает цены сервера, покупатель видит новую сумму и жмёт ещё раз.
        const changed = priceChanges(e);
        if (changed) this.cart.applyPrices(changed);
        // Минимум подняли, пока покупатель оформлял, или настройки не загрузились.
        const min = minOrderFrom(e);
        if (min !== null) this.minOrder.min.set(min);
        this.error.set(apiErrorMessage(e, this.i18n));
      },
    });
  }

  /** Фокус и прокрутка к первому неверному полю — по порядку на странице. */
  private focusFirstInvalid(): void {
    const first = FIELD_ORDER.find((f) => this.form.controls[f].invalid);
    const el = first && this.host.nativeElement.querySelector<HTMLElement>(`[formControlName="${first}"]`);
    if (!el) return;
    el.focus({ preventScroll: true });
    // По центру экрана: у края его закрыла бы липкая шапка. В jsdom scrollIntoView нет
    el.scrollIntoView?.({ block: 'center' });
  }
}
