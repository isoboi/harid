import { PLATFORM_ID, REQUEST } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { PullRefreshComponent } from '../../shared/pull-refresh.component';
import { provideRouter } from '@angular/router';
import { NEVER, of, throwError } from 'rxjs';
import { HomeComponent } from './home.component';
import { LANG_DICT } from '../../core/i18n';
import { TG } from '../../i18n/tg';
import { MarketApi } from '../../core/market-api.service';
import { RecentlyViewedService } from '../../core/recently-viewed.service';
import { Product, ProductQuery } from '../../core/models';
import { FEED_PAGE_SIZE as HOME_PAGE_SIZE } from '../../shared/product-feed';

const item = (id: number): Product => ({ id: String(id), title: `Товар ${id}`, price: 100, image: '', shop_handle: 'zebo.style' }) as unknown as Product;
const page = (from: number, count: number) => Array.from({ length: count }, (_, i) => item(from + i));

describe('HomeComponent: подгрузка ленты', () => {
  let observers: { cb: IntersectionObserverCallback; el?: Element }[];
  const original = (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;

  beforeEach(() => {
    observers = [];
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = class {
      private rec: { cb: IntersectionObserverCallback; el?: Element };
      constructor(cb: IntersectionObserverCallback) { this.rec = { cb }; observers.push(this.rec); }
      observe(el: Element) { this.rec.el = el; }
      disconnect() {}
    };
  });
  afterEach(() => {
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = original;
    TestBed.resetTestingModule();
  });

  async function render(products: (q: ProductQuery) => ReturnType<MarketApi['products']>) {
    const spy = jest.fn(products);
    await TestBed.configureTestingModule({
      imports: [HomeComponent],
      providers: [provideRouter([]), { provide: MarketApi, useValue: { products: spy, shops: () => of([]), categories: () => of([]) } }],
    }).compileComponents();
    const f = TestBed.createComponent(HomeComponent);
    f.detectChanges();
    const scrollToEnd = () => {
      const rec = observers.at(-1)!;
      rec.cb([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
      f.detectChanges();
    };
    const cards = () => (f.nativeElement as HTMLElement).querySelectorAll('app-product-card').length;
    return { f, spy, scrollToEnd, cards };
  }

  it('«потянуть вниз»: лента обновляется с первой страницы', async () => {
    let fresh = false;
    const { f, spy, scrollToEnd, cards } = await render((q) => of(page((fresh ? 1000 : 0) + (q.offset ?? 0), HOME_PAGE_SIZE)));
    scrollToEnd();
    expect(cards()).toBe(HOME_PAGE_SIZE * 2);
    fresh = true;
    f.debugElement.query(By.directive(PullRefreshComponent)).componentInstance.refresh.emit();
      f.detectChanges();
    expect(spy).toHaveBeenLastCalledWith({ limit: HOME_PAGE_SIZE, offset: 0 });
    expect(cards()).toBe(HOME_PAGE_SIZE);
  });

  it('первая страница — с offset 0, следующая — когда низ ленты виден', async () => {
    const { spy, scrollToEnd, cards } = await render((q) => of(page(q.offset ?? 0, HOME_PAGE_SIZE)));
    expect(spy).toHaveBeenCalledWith({ limit: HOME_PAGE_SIZE, offset: 0 });
    expect(cards()).toBe(HOME_PAGE_SIZE);
    scrollToEnd();
    expect(spy).toHaveBeenLastCalledWith({ limit: HOME_PAGE_SIZE, offset: HOME_PAGE_SIZE });
    expect(cards()).toBe(HOME_PAGE_SIZE * 2);
  });

  it('неполная страница — конец ленты, больше не запрашиваем', async () => {
    const { f, spy, cards } = await render((q) => of(page(q.offset ?? 0, 5)));
    expect(cards()).toBe(5);
    // Низ ленты убран — наблюдать нечего, второго запроса не будет
    expect((f.nativeElement as HTMLElement).querySelector('.more')).toBeNull();
    expect(observers).toHaveLength(0);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('повтор товара на стыке страниц не дублирует карточку', async () => {
    const { scrollToEnd, cards } = await render((q) => of(page(q.offset ? q.offset - 1 : 0, HOME_PAGE_SIZE)));
    scrollToEnd();
    expect(cards()).toBe(HOME_PAGE_SIZE * 2 - 1);
  });

  it('сервер без offset отдаёт ту же страницу — лента заканчивается, а не крутится', async () => {
    const { f, spy, scrollToEnd, cards } = await render(() => of(page(0, HOME_PAGE_SIZE)));
    scrollToEnd();
    expect(cards()).toBe(HOME_PAGE_SIZE);
    expect((f.nativeElement as HTMLElement).querySelector('.more')).toBeNull();
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('ошибка подгрузки — кнопка «Показать ещё» повторяет запрос', async () => {
    let fail = true;
    const { f, spy, scrollToEnd, cards } = await render((q) => {
      if (q.offset && fail) return throwError(() => new Error('x'));
      return of(page(q.offset ?? 0, HOME_PAGE_SIZE));
    });
    scrollToEnd();
    const retry = (f.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-test="more"]')!;
    expect(retry).not.toBeNull();
    fail = false;
    retry.click();
    f.detectChanges();
    expect(spy).toHaveBeenCalledTimes(3);
    expect(cards()).toBe(HOME_PAGE_SIZE * 2);
  });

  it('первая страница ещё грузится — заглушки карточек и коллажа, без «Пока пусто»', async () => {
    const { f } = await render(() => NEVER);
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('[data-test="skel-products"]')).not.toBeNull();
    expect(el.querySelector('[data-test="skel-collage"]')).not.toBeNull();
    expect(el.textContent).not.toContain('Пока пусто');
  });

  it('пришла первая страница — заглушек нет', async () => {
    const { f, cards } = await render(() => of(page(1, 3)));
    expect(cards()).toBe(3);
    expect((f.nativeElement as HTMLElement).querySelector('[data-test="skel-products"]')).toBeNull();
  });
});

describe('HomeComponent: «Вы смотрели»', () => {
  const original = (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;
  beforeEach(() => {
    localStorage.clear();
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = class { observe() {} disconnect() {} };
  });
  afterEach(() => {
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = original;
    TestBed.resetTestingModule();
  });

  async function render(withHistory: boolean, count = 3) {
    await TestBed.configureTestingModule({
      imports: [HomeComponent],
      providers: [provideRouter([]), { provide: MarketApi, useValue: { products: () => of(page(1, count)), shops: () => of([]), categories: () => of([]) } }],
    }).compileComponents();
    if (withHistory) TestBed.inject(RecentlyViewedService).add({ ...item(77), title: 'Снимок 77' });
    const f = TestBed.createComponent(HomeComponent);
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  }

  const after = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  it('десктоп: «Вы смотрели» над «Новое в лавках»', async () => {
    const el = await render(true);
    const strip = el.querySelector('app-recent-strip.recent-d section');
    expect(strip?.textContent).toContain('Снимок 77');
    expect(after(strip!, el.querySelector('#fresh')!)).toBe(true);
  });
  it('телефон: полоса после первых 8 товаров ленты, ниже первого экрана', async () => {
    const el = await render(true, 12);
    const strip = el.querySelector('app-recent-strip.recent-m section')!;
    expect(strip?.textContent).toContain('Снимок 77');
    const cards = el.querySelectorAll('#fresh app-product-card');
    expect(cards).toHaveLength(12);
    expect(after(cards[7], strip)).toBe(true);
    expect(after(strip, cards[8])).toBe(true);
  });
  it('телефон: товаров меньше 8 — полоса после ленты', async () => {
    const el = await render(true, 3);
    const cards = el.querySelectorAll('#fresh app-product-card');
    expect(after(cards[2], el.querySelector('app-recent-strip.recent-m section')!)).toBe(true);
  });
  it('без истории полосы нет', async () => {
    const el = await render(false);
    expect(el.textContent).not.toContain('Вы смотрели');
  });
});

describe('HomeComponent по-таджикски', () => {
  afterEach(() => TestBed.resetTestingModule());
  it('первый экран, шаги оплаты и заголовок вкладки — на тоҷикӣ; после числа — единственное число', async () => {
    const req = { headers: { get: (k: string) => (k === 'cookie' ? 'lang=tg' : null) } };
    const shops = Array.from({ length: 5 }, (_, i) => ({ handle: `s${i}`, name: `S${i}` }));
    await TestBed.configureTestingModule({
      imports: [HomeComponent],
      providers: [
        provideRouter([]),
        { provide: PLATFORM_ID, useValue: 'server' }, { provide: REQUEST, useValue: req }, { provide: LANG_DICT, useValue: TG },
        { provide: MarketApi, useValue: { products: () => of([]), shops: () => of(shops), categories: () => of([]) } },
      ],
    }).compileComponents();
    const f = TestBed.createComponent(HomeComponent);
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelector('.hero-lead')?.textContent?.trim()).toBe('5 дӯкон аллакай дар ин ҷост. Пулро ба курйер нақд диҳед, вақте ки фармоиш дар дасти шумост.');
    expect(el.querySelector('.fresh-title')?.textContent?.trim()).toBe('Навҳо дар дӯконҳо');
    expect(el.querySelector('.steps h3')?.textContent?.trim()).toBe('Фармоиш медиҳед');
    expect(el.textContent).toContain('Ҳоло холӣ');
    expect(document.title).toBe('Amu Market — мағозаҳои Instagram-и Тоҷикистон');
  });
});
