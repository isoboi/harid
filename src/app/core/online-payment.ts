import { DOCUMENT } from '@angular/common';
import { inject, Injectable, InjectionToken } from '@angular/core';
import { BrowserStorage } from './browser-storage.service';
import { Order } from './models';

/** Только http(s): ссылка на оплату приходит от платёжного сервиса. false — перейти не получилось. */
export function openExternal(win: Window | null, url: string): boolean {
  if (!win || !/^https?:\/\//i.test(url)) return false;
  win.location.assign(url);
  return true;
}

/** Уход на страницу оплаты; false — ссылку открыть нельзя. В тестах подменяется. */
export const REDIRECT = new InjectionToken<(url: string) => boolean>('REDIRECT', {
  providedIn: 'root',
  factory: () => {
    const doc = inject(DOCUMENT);
    return (url: string) => openExternal(doc.defaultView, url);
  },
});

/** Что показать об оплате заказа: null — ничего (наличные или платить уже не за что). */
export function paymentState(o: Order): 'paid' | 'due' | null {
  if (o.payment !== 'online') return null;
  if (o.payment_status === 'paid') return 'paid';
  if (o.stage === 'cancelled') return null;
  // Доставлен и ссылки нет — деньги взял курьер. До доставки ссылки может не быть и потому,
  // что SmartPay не ответил или счёт протух: POST /pay выдаст новую
  if (o.stage === 'delivered' && !o.payment_url) return null;
  return 'due';
}

/** Часть лавок отменила свои товары: счёт придёт на меньшую сумму, чем сумма заказа. */
export const partlyCancelled = (o: Order): boolean => o.shops.some((s) => s.status === 'cancelled');

/** Чем открыть заказ без входа. */
export interface OrderAccess { token?: string; phone?: string }
type Saved = OrderAccess & { number: string };
const KEY = 'harid.orderAccess';
const KEEP = 10;

/**
 * SmartPay возвращает покупателя на /order/<номер> без токена и телефона —
 * поэтому перед уходом на оплату запоминаем, чем открыть заказ.
 */
@Injectable({ providedIn: 'root' })
export class OrderAccessStore {
  private readonly store = inject(BrowserStorage);

  get(number: string): OrderAccess | null {
    const found = this.read().find((x) => x.number === number);
    if (typeof found?.token === 'string') return { token: found.token };
    return typeof found?.phone === 'string' ? { phone: found.phone } : null;
  }

  remember(number: string, { token, phone }: OrderAccess): void {
    if (!token && !phone) return;
    const entry: Saved = token ? { number, token } : { number, phone };
    this.store.set(KEY, [...this.read().filter((x) => x.number !== number), entry].slice(-KEEP));
  }

  /** Выход из аккаунта: на общем устройстве заказы не должны открываться дальше. */
  clear(): void {
    this.store.remove(KEY);
  }

  private read(): Saved[] {
    const v = this.store.get<unknown>(KEY, []);
    if (!Array.isArray(v)) return [];
    return v.filter((x): x is Saved => !!x && typeof x === 'object' && typeof (x as Saved).number === 'string');
  }
}
