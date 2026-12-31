import { computed, DestroyRef, inject, Signal, signal, WritableSignal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CartService } from './cart.service';
import { MarketApi } from './market-api.service';

export interface MinOrder {
  /** Минимальная сумма товаров без доставки; 0 — ограничения нет. */
  min: WritableSignal<number>;
  /** Сколько не хватает; 0 — можно оформлять. */
  missing: Signal<number>;
  /** Из тех же настроек: сервер предлагает онлайн-оплату. */
  online: Signal<boolean>;
}

/**
 * Минимум заказа из настроек витрины. Не загрузились — не блокируем: сервер
 * всё равно проверит сумму и вернёт отказ. Вызывать из конструктора или поля компонента.
 */
export function injectMinOrder(): MinOrder {
  const cart = inject(CartService);
  const destroyRef = inject(DestroyRef);
  const min = signal(0);
  const online = signal(false);
  inject(MarketApi).settings().pipe(takeUntilDestroyed(destroyRef)).subscribe({
    next: (s) => {
      min.set(Number(s?.min_order_amount) || 0);
      online.set(!!s?.payment_methods?.includes('online'));
    },
    error: () => undefined,
  });
  return { min, online, missing: computed(() => Math.max(0, min() - cart.itemsTotal())) };
}
