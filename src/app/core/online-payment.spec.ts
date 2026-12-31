import { TestBed } from '@angular/core/testing';
import { Order } from './models';
import { openExternal, OrderAccessStore, paymentState } from './online-payment';

const online: Order = { number: 'R-1', stage: 'placed', payment: 'online', payment_status: 'pending', payment_url: 'https://pay.test/i/1', items_total: 640, delivery_total: 15, created_at: '2026-11-17T05:08:07Z', slot: 'Сегодня, 18:00–21:00', customer: { name: 'Ф', phone: '+992 93 111 00 02', district: 'Сино', address: 'ул' }, lines: [], shops: [] };

describe('paymentState', () => {
  it('наличный заказ (в том числе со старого сервера) — про оплату нечего показывать', () => {
    expect(paymentState({ ...online, payment: 'cash', payment_status: undefined, payment_url: undefined })).toBeNull();
  });
  it('онлайн: оплачен или ждёт оплаты', () => {
    expect(paymentState(online)).toBe('due');
    expect(paymentState({ ...online, payment_status: 'paid', payment_url: null })).toBe('paid');
  });
  // Сервер отдаёт null и когда SmartPay не ответил или счёт протух — POST /pay выдаст новый
  it('без ссылки, но ещё не доставлен — платить всё равно можно предложить', () => {
    expect(paymentState({ ...online, payment_url: null })).toBe('due');
  });
  it('доставлен и ссылки нет — деньги взял курьер, оплату не просим', () => {
    expect(paymentState({ ...online, stage: 'delivered', payment_url: null })).toBeNull();
    expect(paymentState({ ...online, stage: 'delivered' })).toBe('due');
  });
  it('отменён: неоплаченный — ничего, оплаченный — видно, что деньги ушли', () => {
    expect(paymentState({ ...online, stage: 'cancelled' })).toBeNull();
    expect(paymentState({ ...online, stage: 'cancelled', payment_status: 'paid' })).toBe('paid');
  });
});

describe('OrderAccessStore', () => {
  let access: OrderAccessStore;
  beforeEach(() => { localStorage.clear(); access = TestBed.inject(OrderAccessStore); });

  it('запоминает, чем открыть заказ: токен или телефон', () => {
    expect(access.get('R-1')).toBeNull();
    access.remember('R-1', { token: 'tok-1' });
    access.remember('R-2', { phone: '931110002' });
    expect(access.get('R-1')).toEqual({ token: 'tok-1' });
    expect(access.get('R-2')).toEqual({ phone: '931110002' });
  });
  it('повторная запись заменяет прежнюю', () => {
    access.remember('R-1', { phone: '931110002' });
    access.remember('R-1', { token: 'tok-1' });
    expect(access.get('R-1')).toEqual({ token: 'tok-1' });
  });
  it('без токена и телефона не записывает и не стирает', () => {
    access.remember('R-1', { token: 'tok-1' });
    access.remember('R-1', {});
    expect(access.get('R-1')).toEqual({ token: 'tok-1' });
  });
  it('держит только последние 10 заказов', () => {
    for (let i = 1; i <= 11; i++) access.remember(`R-${i}`, { token: `t${i}` });
    expect(access.get('R-1')).toBeNull();
    expect(access.get('R-2')).toEqual({ token: 't2' });
    expect(access.get('R-11')).toEqual({ token: 't11' });
  });
  it('мусор в хранилище — как будто пусто', () => {
    localStorage.setItem('harid.orderAccess', JSON.stringify({ nope: 1 }));
    expect(access.get('R-1')).toBeNull();
    localStorage.setItem('harid.orderAccess', JSON.stringify([null, 5, { number: 'R-1', token: 7 }]));
    expect(access.get('R-1')).toBeNull();
    access.remember('R-2', { token: 't' });
    expect(access.get('R-2')).toEqual({ token: 't' });
  });
});

describe('openExternal', () => {
  const win = () => ({ location: { assign: jest.fn() } });
  it('уходит по http(s)-ссылке', () => {
    const w = win();
    expect(openExternal(w as unknown as Window, 'https://pay.test/i/1')).toBe(true);
    expect(w.location.assign).toHaveBeenCalledWith('https://pay.test/i/1');
  });
  it('другие схемы, пустую и относительную ссылку не открывает и сообщает об этом', () => {
    const w = win();
    for (const url of ['javascript:alert(1)', 'data:text/html,x', '', '/pay/1']) expect(openExternal(w as unknown as Window, url)).toBe(false);
    expect(openExternal(null, 'https://pay.test/i/1')).toBe(false);
    expect(w.location.assign).not.toHaveBeenCalled();
  });
});
