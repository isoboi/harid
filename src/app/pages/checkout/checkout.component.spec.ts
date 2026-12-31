import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { of, Subject, throwError } from 'rxjs';
import { CheckoutComponent, readLastAddress } from './checkout.component';
import { MarketApi } from '../../core/market-api.service';
import { CartService } from '../../core/cart.service';
import { AuthService } from '../../core/auth.service';
import { CLOCK } from '../../core/clock';
import { OrderAccessStore, REDIRECT } from '../../core/online-payment';
import { LANG_COOKIE, LANG_DICT } from '../../core/i18n';
import { TG } from '../../i18n/tg';

// 04:00Z = 09:00 в Душанбе: все слоты доступны; 13:00Z = 18:00 — вечерний на сегодня уже скрыт
const MORNING = new Date('2026-11-17T04:00:00Z');
const EVENING = new Date('2026-11-17T13:00:00Z');

const product = { id: '16', shop_handle: 'technomir.tj', title: 'Наушники', price: 320, old_price: null, image: '', category: null, description: '', sizes: [], in_stock: true, posted_at: '' };

async function setup(placeOrder: jest.Mock, now = MORNING, min = 0) {
  localStorage.clear();
  await TestBed.configureTestingModule({ imports: [CheckoutComponent], providers: [provideRouter([]), { provide: MarketApi, useValue: { placeOrder, settings: () => of({ min_order_amount: min }) } }, { provide: CLOCK, useValue: () => now }] }).compileComponents();
  TestBed.inject(CartService).hydrate();
  TestBed.inject(AuthService).hydrate();
  TestBed.inject(CartService).add(product, null, 2);
  const f = TestBed.createComponent(CheckoutComponent);
  f.detectChanges();
  const c = f.componentInstance;
  c.form.setValue({ name: 'Фаррух', phone: '93 111 00 02', district: 'Сино', address: 'ул. Рудаки 10', comment: '', slot: 'Сегодня, 18:00–21:00' });
  return { f, c };
}

describe('CheckoutComponent', () => {
  it('итог: товары + доставка за лавку', async () => {
    const { c } = await setup(jest.fn());
    expect(c.total()).toBe(655);
  });
  it('ниже минимума: подсказка, кнопка недоступна, заказ не уходит', async () => {
    const placeOrder = jest.fn();
    const { f, c } = await setup(placeOrder, MORNING, 700);
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelector('[data-test="min-order"]')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Минимальный заказ 700 смн — добавьте ещё на 60 смн');
    expect((el.querySelector('button[type="submit"]') as HTMLButtonElement).disabled).toBe(true);
    c.submit();
    expect(placeOrder).not.toHaveBeenCalled();
  });
  it('сервер отклонил по минимуму — берём его сумму и блокируем кнопку', async () => {
    const error = new HttpErrorResponse({ status: 400, error: { error: { code: 'min_order_amount', min_order_amount: 700, missing: 60, message: 'Минимальный заказ 700 смн, добавьте ещё на 60 смн' } } });
    const { f, c } = await setup(jest.fn(() => throwError(() => error)));
    c.submit();
    f.detectChanges();
    expect(c.missing()).toBe(60);
    expect((f.nativeElement.querySelector('button[type="submit"]') as HTMLButtonElement).disabled).toBe(true);
  });
  it('отправляет заказ с наличными и строками корзины, очищает корзину и идёт на трекинг', async () => {
    const placeOrder = jest.fn(() => of({ number: 'R-221526', access_token: 'tok-1' }));
    const { c } = await setup(placeOrder);
    const nav = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    c.submit();
    expect(placeOrder).toHaveBeenCalledWith({
      customer: { name: 'Фаррух', phone: '931110002', district: 'Сино', address: 'ул. Рудаки 10' },
      slot: 'Сегодня, 18:00–21:00', payment: 'cash', lines: [{ product_id: 16, qty: 2, price: 320 }],
    });
    expect(TestBed.inject(CartService).count()).toBe(0);
    // В адресе токен заказа, а не телефон
    expect(nav).toHaveBeenCalledWith(['/order', 'R-221526'], { queryParams: { t: 'tok-1', fresh: 1 } });
  });
  it('старый бэкенд без access_token — переход с телефоном, как раньше', async () => {
    const { c } = await setup(jest.fn(() => of({ number: 'R-221526' })));
    const nav = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    c.submit();
    expect(nav).toHaveBeenCalledWith(['/order', 'R-221526'], { queryParams: { phone: '931110002', fresh: 1 } });
  });
  it('телефон: type=tel, autocomplete=tel и неизменяемый префикс +992 в поле', async () => {
    const { f } = await setup(jest.fn());
    const el: HTMLElement = f.nativeElement;
    const input = el.querySelector('input[formControlName="phone"]')!;
    expect(input.getAttribute('type')).toBe('tel');
    expect(input.getAttribute('inputmode')).toBe('tel');
    expect(input.getAttribute('autocomplete')).toBe('tel');
    const prefix = input.parentElement!.querySelector('.tel-prefix');
    expect(prefix?.textContent?.trim()).toBe('+992');
    expect(prefix?.tagName).not.toBe('INPUT');
  });
  it('autocomplete имени и адреса', async () => {
    const { f } = await setup(jest.fn());
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelector('input[formControlName="name"]')?.getAttribute('autocomplete')).toBe('name');
    expect(el.querySelector('input[formControlName="address"]')?.getAttribute('autocomplete')).toBe('street-address');
  });
  it('поля в двух группах: «Кто получит» и «Куда и когда»', async () => {
    const { f } = await setup(jest.fn());
    const sets = Array.from((f.nativeElement as HTMLElement).querySelectorAll('fieldset'));
    expect(sets.map((s) => s.querySelector('legend')?.textContent?.trim())).toEqual(['Кто получит', 'Куда и когда']);
    const names = (s: Element) => Array.from(s.querySelectorAll('[formControlName]')).map((n) => n.getAttribute('formControlName'));
    expect(names(sets[0])).toEqual(['name', 'phone']);
    expect(names(sets[1])).toEqual(['district', 'address', 'slot', 'comment']);
  });
  it('у района объяснена цена доставки', async () => {
    const { f } = await setup(jest.fn());
    const select = (f.nativeElement as HTMLElement).querySelector('select[formControlName="district"]')!;
    const hint = (f.nativeElement as HTMLElement).querySelector('#' + select.getAttribute('aria-describedby'));
    expect(hint?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Доставка 15 смн, в Вахдат и Ҳисор — 25 смн');
  });
  it('кнопка доступна и при пустой форме; отправка показывает ошибки и ставит фокус на первое неверное поле', async () => {
    const placeOrder = jest.fn();
    const { f, c } = await setup(placeOrder);
    c.form.patchValue({ name: '', phone: '93 11', address: '' });
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    document.body.appendChild(el);
    const btn: HTMLButtonElement = el.querySelector('button[type="submit"]')!;
    expect(btn.disabled).toBe(false);
    btn.click();
    f.detectChanges();
    expect(placeOrder).not.toHaveBeenCalled();
    const t = el.textContent!;
    expect(t).toContain('Укажите имя');
    expect(t).toContain('Нужен номер из 9 цифр');
    expect(t).toContain('Укажите адрес');
    expect(document.activeElement).toBe(el.querySelector('input[formControlName="name"]'));
    expect(el.querySelector('input[formControlName="phone"]')?.getAttribute('aria-invalid')).toBe('true');
    el.remove();
  });
  it('фокус уходит на первое неверное поле, даже если оно не первое', async () => {
    const { f, c } = await setup(jest.fn());
    c.form.patchValue({ phone: '123' });
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    document.body.appendChild(el);
    c.submit();
    f.detectChanges();
    expect(document.activeElement).toBe(el.querySelector('input[formControlName="phone"]'));
    el.remove();
  });
  it('до отправки ошибки не показываются', async () => {
    const { f, c } = await setup(jest.fn());
    c.form.patchValue({ name: '' });
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).textContent).not.toContain('Укажите имя');
  });
  it('утром по Душанбе — все слоты, по умолчанию «Сегодня»', async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({ imports: [CheckoutComponent], providers: [provideRouter([]), { provide: MarketApi, useValue: { placeOrder: jest.fn(), settings: () => of({ min_order_amount: 0 }) } }, { provide: CLOCK, useValue: () => MORNING }] }).compileComponents();
    TestBed.inject(CartService).hydrate();
    TestBed.inject(CartService).add(product, null, 1);
    const f = TestBed.createComponent(CheckoutComponent);
    f.detectChanges();
    f.detectChanges();
    expect(f.componentInstance.slots()).toContain('Сегодня, 18:00–21:00');
    expect(f.componentInstance.form.getRawValue().slot).toBe('Сегодня, 18:00–21:00');
  });
  it('вечером по Душанбе «Сегодня» скрыт, и форма не держит скрытый слот', async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({ imports: [CheckoutComponent], providers: [provideRouter([]), { provide: MarketApi, useValue: { placeOrder: jest.fn(), settings: () => of({ min_order_amount: 0 }) } }, { provide: CLOCK, useValue: () => EVENING }] }).compileComponents();
    TestBed.inject(CartService).hydrate();
    TestBed.inject(CartService).add(product, null, 1);
    const f = TestBed.createComponent(CheckoutComponent);
    f.detectChanges();
    f.detectChanges();
    const opts = Array.from((f.nativeElement as HTMLElement).querySelectorAll('select[formControlName="slot"] option')).map((o) => o.textContent?.trim());
    expect(opts).not.toContain('Сегодня, 18:00–21:00');
    expect(f.componentInstance.form.getRawValue().slot).toBe('Завтра, 10:00–14:00');
  });
  it('кнопка называет сумму и способ оплаты', async () => {
    const { f } = await setup(jest.fn());
    f.detectChanges();
    const btn: HTMLButtonElement = f.nativeElement.querySelector('button[type="submit"]');
    expect(btn.textContent?.replace(/\s+/g, ' ').trim()).toBe('Заказать — 655 смн наличными курьеру');
  });
  it('обещание оплаты стоит над кнопкой', async () => {
    const { f } = await setup(jest.fn());
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    const promise = el.querySelector('[data-test="cash-promise"]');
    const btn = el.querySelector('button[type="submit"]');
    expect(promise?.textContent).toContain('без предоплаты');
    expect(promise && btn && promise.compareDocumentPosition(btn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('ошибка бэкенда показывается как есть, корзина не очищается', async () => {
    const err = new HttpErrorResponse({ status: 400, error: { error: { message: 'Товар уже снят с продажи — обновите корзину', errors: [] } } });
    const { f, c } = await setup(jest.fn(() => throwError(() => err)));
    c.submit(); f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Товар уже снят с продажи — обновите корзину');
    expect(TestBed.inject(CartService).count()).toBe(2);
  });
  it('409 «Цена изменилась» — цены в корзине обновлены, сообщение вместо общей ошибки, без перехода', async () => {
    const err = new HttpErrorResponse({
      status: 409,
      error: {
        success: false, statusCode: 409,
        error: { message: 'Цена изменилась — проверьте корзину', errors: [], changed: [{ product_id: 16, price: 350, old_price: null, promo_ends_at: null }] },
      },
    });
    const { f, c } = await setup(jest.fn(() => throwError(() => err)));
    const nav = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    c.submit(); f.detectChanges();
    const cart = TestBed.inject(CartService);
    expect(cart.items()[0].product.price).toBe(350);
    expect(cart.count()).toBe(2);
    expect(c.error()).toBe('Цена изменилась — проверьте корзину');
    expect(c.busy()).toBe(false);
    // Новая сумма на кнопке: 2 × 350 + доставка 15.
    expect(c.total()).toBe(715);
    expect(JSON.parse(localStorage.getItem('harid.cart') ?? '[]')[0].product.price).toBe(350);
    expect(nav).not.toHaveBeenCalled();
  });
  it('409 без changed — обычная ошибка, корзина не меняется', async () => {
    const err = new HttpErrorResponse({ status: 409, error: { error: { message: 'Конфликт', errors: [] } } });
    const { c } = await setup(jest.fn(() => throwError(() => err)));
    c.submit();
    expect(c.error()).toBe('Конфликт');
    expect(TestBed.inject(CartService).items()[0].product.price).toBe(320);
  });
  it('до гидратации корзины не показывает «Корзина пуста»', async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({ imports: [CheckoutComponent], providers: [provideRouter([]), { provide: MarketApi, useValue: { placeOrder: jest.fn(), settings: () => of({ min_order_amount: 0 }) } }] }).compileComponents();
    const f = TestBed.createComponent(CheckoutComponent);
    f.detectChanges();
    const t: string = f.nativeElement.textContent;
    expect(t).not.toContain('Корзина пуста');
    expect(t).toContain('Загрузка');
    expect(f.nativeElement.querySelector('[data-test="skel-checkout"]')).not.toBeNull();
  });
  it('префилл имени и телефона после готовности auth, введённое пользователем не перетирается', async () => {
    localStorage.clear();
    localStorage.setItem('harid.buyer', JSON.stringify({ id: 1, phone: '927000000', name: 'Фаррух' }));
    localStorage.setItem('harid.lastPhone', JSON.stringify('931110002'));
    await TestBed.configureTestingModule({ imports: [CheckoutComponent], providers: [provideRouter([]), { provide: MarketApi, useValue: { placeOrder: jest.fn(), settings: () => of({ min_order_amount: 0 }) } }] }).compileComponents();
    TestBed.inject(CartService).hydrate();
    TestBed.inject(AuthService).hydrate();
    TestBed.inject(CartService).add(product, null, 1);
    const f = TestBed.createComponent(CheckoutComponent);
    const c = f.componentInstance;
    c.form.controls.name.markAsDirty();
    c.form.controls.name.setValue('Иван');
    c.form.controls.phone.markAsDirty();
    c.form.controls.phone.setValue('935550000');
    f.detectChanges();
    expect(c.form.getRawValue()).toMatchObject({ name: 'Иван', phone: '935550000' });
  });
  it('телефон вошедшего покупателя важнее последнего номера, но не трогает введённый вручную', async () => {
    localStorage.clear();
    localStorage.setItem('harid.buyer', JSON.stringify({ id: 1, phone: '+992927000000', name: 'Фаррух' }));
    localStorage.setItem('harid.lastPhone', JSON.stringify('931110002'));
    await TestBed.configureTestingModule({ imports: [CheckoutComponent], providers: [provideRouter([]), { provide: MarketApi, useValue: { placeOrder: jest.fn(), settings: () => of({ min_order_amount: 0 }) } }] }).compileComponents();
    TestBed.inject(CartService).hydrate();
    TestBed.inject(AuthService).hydrate();
    TestBed.inject(CartService).add(product, null, 1);
    const f = TestBed.createComponent(CheckoutComponent);
    f.detectChanges();
    expect(f.componentInstance.form.getRawValue().phone).toBe('927000000');
  });
  it('поля ограничены лимитами бэкенда', async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({ imports: [CheckoutComponent], providers: [provideRouter([]), { provide: MarketApi, useValue: { placeOrder: jest.fn(), settings: () => of({ min_order_amount: 0 }) } }] }).compileComponents();
    TestBed.inject(CartService).hydrate();
    TestBed.inject(AuthService).hydrate();
    TestBed.inject(CartService).add(product, null, 1);
    const f = TestBed.createComponent(CheckoutComponent);
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelector('input[formControlName="name"]')?.getAttribute('maxlength')).toBe('100');
    expect(el.querySelector('input[formControlName="address"]')?.getAttribute('maxlength')).toBe('255');
    expect(el.querySelector('textarea[formControlName="comment"]')?.getAttribute('maxlength')).toBe('500');
  });
  it('без покупателя телефон берётся из последнего заказа', async () => {
    localStorage.clear();
    localStorage.setItem('harid.lastPhone', JSON.stringify('931110002'));
    await TestBed.configureTestingModule({ imports: [CheckoutComponent], providers: [provideRouter([]), { provide: MarketApi, useValue: { placeOrder: jest.fn(), settings: () => of({ min_order_amount: 0 }) } }] }).compileComponents();
    TestBed.inject(CartService).hydrate();
    TestBed.inject(AuthService).hydrate();
    TestBed.inject(CartService).add(product, null, 1);
    const f = TestBed.createComponent(CheckoutComponent);
    f.detectChanges();
    expect(f.componentInstance.form.getRawValue().phone).toBe('931110002');
  });
  it('после заказа запоминает имя, район и адрес (без комментария)', async () => {
    const { c } = await setup(jest.fn(() => of({ number: 'R-1', access_token: 't' })));
    jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    c.form.controls.district.setValue('Вахдат');
    c.form.controls.address.setValue('  ул. Рудаки 10  ');
    c.form.controls.comment.setValue('домофон 12');
    c.submit();
    expect(JSON.parse(localStorage.getItem('harid.lastAddress')!)).toEqual({ name: 'Фаррух', district: 'Вахдат', address: 'ул. Рудаки 10' });
  });
  it('ошибка заказа — адрес не запоминается', async () => {
    const { c } = await setup(jest.fn(() => throwError(() => new HttpErrorResponse({ status: 500 }))));
    c.submit();
    expect(localStorage.getItem('harid.lastAddress')).toBeNull();
  });
  async function prefilled(last: unknown, buyer?: unknown, touch?: (c: CheckoutComponent) => void) {
    localStorage.clear();
    localStorage.setItem('harid.lastAddress', JSON.stringify(last));
    if (buyer) localStorage.setItem('harid.buyer', JSON.stringify(buyer));
    await TestBed.configureTestingModule({ imports: [CheckoutComponent], providers: [provideRouter([]), { provide: MarketApi, useValue: { placeOrder: jest.fn(), settings: () => of({ min_order_amount: 0 }) } }] }).compileComponents();
    TestBed.inject(CartService).hydrate();
    TestBed.inject(AuthService).hydrate();
    TestBed.inject(CartService).add(product, null, 1);
    const f = TestBed.createComponent(CheckoutComponent);
    touch?.(f.componentInstance);
    f.detectChanges();
    return f.componentInstance;
  }
  it('префилл имени, района и адреса из прошлого заказа; доставка пересчитана по району', async () => {
    const c = await prefilled({ name: 'Фаррух', district: 'Вахдат', address: 'ул. Рудаки 10' });
    expect(c.form.getRawValue()).toMatchObject({ name: 'Фаррух', district: 'Вахдат', address: 'ул. Рудаки 10' });
    expect(c.delivery()).toBe(25);
  });
  it('имя из профиля важнее имени из прошлого заказа', async () => {
    const c = await prefilled({ name: 'Старое', district: 'Сино', address: 'ул' }, { id: 1, phone: '+992927000000', name: 'Мадина' });
    expect(c.form.getRawValue().name).toBe('Мадина');
  });
  it('введённое вручную не перетирается сохранённым адресом', async () => {
    const c = await prefilled({ name: 'Фаррух', district: 'Вахдат', address: 'ул. Рудаки 10' }, undefined, (c) => {
      c.form.controls.address.markAsDirty();
      c.form.controls.address.setValue('пр. Сомони 5');
    });
    expect(c.form.getRawValue().address).toBe('пр. Сомони 5');
  });
  it('readLastAddress: мусор и неизвестный район отбрасываются', () => {
    expect(readLastAddress(null)).toEqual({});
    expect(readLastAddress(['x'])).toEqual({});
    expect(readLastAddress({ name: 5, district: 'Марс', address: '  ' })).toEqual({});
    expect(readLastAddress({ name: ' Фаррух ', district: 'Сино', address: 'ул' })).toEqual({ name: 'Фаррух', district: 'Сино', address: 'ул' });
  });
});

describe('CheckoutComponent по-таджикски', () => {
  beforeEach(() => { localStorage.clear(); document.cookie = `${LANG_COOKIE}=tg; path=/`; });
  afterEach(() => { TestBed.resetTestingModule(); document.cookie = `${LANG_COOKIE}=; path=/; max-age=0`; });

  it('подписи слотов переведены, а в форму и заказ уходит русский слот', async () => {
    const placeOrder = jest.fn(() => of({ number: 'R-1', access_token: 't' }));
    await TestBed.configureTestingModule({
      imports: [CheckoutComponent],
      providers: [provideRouter([]), { provide: MarketApi, useValue: { placeOrder, settings: () => of({ min_order_amount: 0 }) } }, { provide: CLOCK, useValue: () => MORNING }, { provide: LANG_DICT, useValue: TG }],
    }).compileComponents();
    TestBed.inject(CartService).hydrate();
    TestBed.inject(AuthService).hydrate();
    TestBed.inject(CartService).add(product, null, 2);
    const f = TestBed.createComponent(CheckoutComponent);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const opts = Array.from(el.querySelectorAll<HTMLOptionElement>('select[formControlName="slot"] option'));
    expect(opts.map((o) => o.textContent?.trim())).toEqual(['Имрӯз, 18:00–21:00', 'Пагоҳ, 10:00–14:00', 'Пагоҳ, 14:00–18:00', 'Пагоҳ, 18:00–21:00']);
    expect(opts.map((o) => o.value)).toEqual(['Сегодня, 18:00–21:00', 'Завтра, 10:00–14:00', 'Завтра, 14:00–18:00', 'Завтра, 18:00–21:00']);
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('Фармоиш додан');
    expect(el.querySelector('button[type="submit"]')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Фармоиш додан — 655 смн нақд ба курйер');
    expect(el.textContent).toContain('Расонидан 15 смн, ба Вахдат ва Ҳисор — 25 смн');
    jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    f.componentInstance.form.patchValue({ name: 'Фаррух', phone: '93 111 00 02', address: 'кӯчаи Рӯдакӣ 10', slot: 'Завтра, 14:00–18:00' });
    f.componentInstance.submit();
    expect(placeOrder).toHaveBeenCalledWith(expect.objectContaining({ slot: 'Завтра, 14:00–18:00', customer: expect.objectContaining({ district: 'Сино', address: 'кӯчаи Рӯдакӣ 10' }) }));
  });
});

describe('CheckoutComponent: способ оплаты', () => {
  beforeEach(() => localStorage.clear());
  const METHODS = ['cash', 'online'];
  const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim();

  async function open(placeOrder: jest.Mock, settings: object = { payment_methods: METHODS }) {
    const redirect = jest.fn(() => true);
    await TestBed.configureTestingModule({
      imports: [CheckoutComponent],
      providers: [provideRouter([]), { provide: MarketApi, useValue: { placeOrder, settings: () => of({ min_order_amount: 0, ...settings }) } }, { provide: CLOCK, useValue: () => MORNING }, { provide: REDIRECT, useValue: redirect }],
    }).compileComponents();
    TestBed.inject(CartService).hydrate();
    TestBed.inject(AuthService).hydrate();
    TestBed.inject(CartService).add(product, null, 2);
    const f = TestBed.createComponent(CheckoutComponent);
    f.detectChanges();
    const c = f.componentInstance;
    c.form.setValue({ name: 'Фаррух', phone: '93 111 00 02', district: 'Сино', address: 'ул. Рудаки 10', comment: '', slot: 'Сегодня, 18:00–21:00' });
    const el = f.nativeElement as HTMLElement;
    const nav = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const radio = (v: string) => el.querySelector<HTMLInputElement>(`input[type="radio"][value="${v}"]`);
    const choose = (v: string) => { radio(v)!.click(); f.detectChanges(); };
    const button = () => text(el.querySelector('button[type="submit"]'));
    const submit = async () => { c.submit(); await new Promise((r) => setTimeout(r)); f.detectChanges(); };
    return { f, c, el, nav, redirect, radio, choose, button, submit };
  }
  const placed = (extra: object = {}) => jest.fn(() => of({ number: 'R-1', access_token: 'tok-1', payment: 'online', payment_status: 'pending', payment_url: 'https://pay.test/i/1', ...extra }));

  it.each([['только наличные', { payment_methods: ['cash'] }], ['старый сервер без payment_methods', {}]])('%s — выбора нет, всё как раньше', async (_n, settings) => {
    const { el, button } = await open(jest.fn(), settings);
    expect(el.querySelector('input[type="radio"]')).toBeNull();
    expect(el.querySelectorAll('fieldset').length).toBe(2);
    expect(button()).toBe('Заказать — 655 смн наличными курьеру');
  });

  it('сервер предлагает онлайн — выбор «Как оплатить», по умолчанию наличные', async () => {
    const { el, radio, button } = await open(jest.fn());
    expect(Array.from(el.querySelectorAll('legend')).map(text)).toEqual(['Кто получит', 'Куда и когда', 'Как оплатить']);
    expect(radio('cash')!.checked).toBe(true);
    expect(radio('online')!.checked).toBe(false);
    expect(button()).toBe('Заказать — 655 смн наличными курьеру');
  });

  it('выбрали онлайн — подписи и кнопка не обещают наличные', async () => {
    const { el, choose, button } = await open(jest.fn());
    choose('online');
    expect(button()).toBe('Заказать и оплатить 655 смн');
    expect(text(el.querySelector('.total dt'))).toBe('Итого к оплате онлайн');
    expect(text(el.querySelector('[data-test="cash-promise"]'))).toBeUndefined();
    expect(text(el.querySelector('[data-test="online-promise"]'))).toBe('После оформления откроется страница оплаты SmartPay');
    choose('cash');
    expect(button()).toBe('Заказать — 655 смн наличными курьеру');
    expect(el.querySelector('[data-test="cash-promise"]')).not.toBeNull();
  });

  it('онлайн: заказ с payment online, затем страница заказа и переход на оплату', async () => {
    const placeOrder = placed();
    const { choose, submit, nav, redirect } = await open(placeOrder);
    choose('online');
    await submit();
    expect(placeOrder).toHaveBeenCalledWith(expect.objectContaining({ payment: 'online' }));
    // Сначала страница заказа: по «Назад» из SmartPay покупатель попадёт на неё, а не в пустое оформление
    expect(nav).toHaveBeenCalledWith(['/order', 'R-1'], { queryParams: { t: 'tok-1', fresh: 1 } });
    expect(redirect).toHaveBeenCalledWith('https://pay.test/i/1');
    expect(nav.mock.invocationCallOrder[0]).toBeLessThan(redirect.mock.invocationCallOrder[0]);
    // SmartPay вернёт на /order/R-1 без токена
    expect(TestBed.inject(OrderAccessStore).get('R-1')).toEqual({ token: 'tok-1' });
  });

  it('SmartPay не дал ссылку — остаёмся на странице заказа, доступ всё равно запомнен', async () => {
    const { choose, submit, nav, redirect } = await open(placed({ payment_url: null }));
    choose('online');
    await submit();
    expect(nav).toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
    expect(TestBed.inject(OrderAccessStore).get('R-1')).toEqual({ token: 'tok-1' });
  });

  it('ушли с оформления, пока заказ оформлялся, — на оплату не уводим, доступ запомнен', async () => {
    const response = new Subject<object>();
    const { f, c, choose, redirect } = await open(jest.fn(() => response));
    choose('online');
    c.submit();
    f.destroy();
    response.next({ number: 'R-1', access_token: 'tok-1', payment: 'online', payment_url: 'https://pay.test/i/1' });
    await new Promise((r) => setTimeout(r));
    expect(redirect).not.toHaveBeenCalled();
    expect(TestBed.inject(OrderAccessStore).get('R-1')).toEqual({ token: 'tok-1' });
  });

  it('переход на страницу заказа перебит другим — на оплату не уводим', async () => {
    const { choose, submit, nav, redirect } = await open(placed());
    nav.mockResolvedValue(false);
    choose('online');
    await submit();
    expect(redirect).not.toHaveBeenCalled();
  });

  it('страница заказа не загрузилась — на оплату всё равно уводим', async () => {
    const { choose, submit, nav, redirect } = await open(placed());
    nav.mockRejectedValue(new Error('chunk'));
    choose('online');
    await submit();
    expect(redirect).toHaveBeenCalledWith('https://pay.test/i/1');
  });

  it('без access_token доступ запоминается по телефону', async () => {
    const { choose, submit } = await open(placed({ access_token: undefined }));
    choose('online');
    await submit();
    expect(TestBed.inject(OrderAccessStore).get('R-1')).toEqual({ phone: '931110002' });
  });

  it('наличный заказ при доступном онлайне: без перехода на оплату и без записи доступа', async () => {
    const placeOrder = jest.fn(() => of({ number: 'R-1', access_token: 'tok-1', payment: 'cash' }));
    const { submit, redirect } = await open(placeOrder);
    await submit();
    expect(placeOrder).toHaveBeenCalledWith(expect.objectContaining({ payment: 'cash' }));
    expect(redirect).not.toHaveBeenCalled();
    expect(TestBed.inject(OrderAccessStore).get('R-1')).toBeNull();
  });

  it('400 «онлайн недоступен» — сообщение сервера, можно выбрать наличные', async () => {
    const message = 'Не все лавки из корзины принимают оплату онлайн — выберите оплату наличными';
    const placeOrder = jest.fn(() => throwError(() => new HttpErrorResponse({ status: 400, error: { error: { message } } })));
    const { el, choose, submit, button, redirect } = await open(placeOrder);
    choose('online');
    await submit();
    expect(el.textContent).toContain(message);
    expect(TestBed.inject(CartService).count()).toBe(2);
    expect(redirect).not.toHaveBeenCalled();
    choose('cash');
    expect(button()).toBe('Заказать — 655 смн наличными курьеру');
  });
});
