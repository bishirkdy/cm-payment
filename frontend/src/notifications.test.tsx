// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen} from '@testing-library/react';
import {configureStore} from '@reduxjs/toolkit';
import {Provider} from 'react-redux';
import {api} from './store';
import {notificationMiddleware, notificationsReducer, resultNotification} from './notifications';
import {ToastHost} from './components/ToastHost';

afterEach(() => {cleanup(); vi.unstubAllGlobals(); vi.useRealTimers();});

function testStore() {
  return configureStore({reducer: {[api.reducerPath]: api.reducer, notifications: notificationsReducer},
    middleware: defaults => defaults().concat(api.middleware, notificationMiddleware)});
}

it('shows a confirmation after saving and the API message after a conflict, without showing query success toasts', async () => {
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    if (request.method === 'GET') return new Response('[]', {status: 200, headers: {'Content-Type': 'application/json'}});
    if ((await request.json()).name === 'Existing') return new Response(JSON.stringify({code: 'DEPARTMENT_NAME_EXISTS', message: 'Department Existing already exists.'}),
      {status: 409, headers: {'Content-Type': 'application/json'}});
    return new Response(JSON.stringify({id: '507f1f77bcf86cd799439011', name: 'New', category: 'other'}),
      {status: 201, headers: {'Content-Type': 'application/json'}});
  }));
  const store = testStore();
  render(<Provider store={store}><ToastHost/></Provider>);
  await store.dispatch(api.endpoints.profiles.initiate('')).unwrap();
  expect(screen.queryByRole('status')).toBeNull();
  await store.dispatch(api.endpoints.createDepartment.initiate({name: 'New', category: 'other'})).unwrap();
  expect(screen.getByRole('status').textContent).toContain('Department created');
  await expect(store.dispatch(api.endpoints.createDepartment.initiate({name: 'Existing', category: 'other'})).unwrap()).rejects.toBeTruthy();
  expect(screen.getByRole('alert').textContent).toContain('Department Existing already exists.');
  fireEvent.click(screen.getByRole('button', {name: 'Dismiss error notification'}));
  expect(screen.queryByRole('alert')).toBeNull();
});

it('dismisses notifications automatically after five seconds', () => {
  vi.useFakeTimers();
  const store = testStore();
  render(<Provider store={store}><ToastHost/></Provider>);
  act(() => {store.dispatch({type: 'notifications/addNotification', payload: {id: 'test', type: 'success', message: 'Saved'}});});
  expect(screen.getByRole('status').textContent).toContain('Saved');
  // The timeout is owned by the toast and is cleared if it is dismissed manually.
  act(() => {vi.advanceTimersByTime(5000);});
  expect(store.getState().notifications.items).toHaveLength(0);
});

it('shows a load failure without notifying on the expected signed-out auth check', async () => {
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => new Response(JSON.stringify({code: 'UNAVAILABLE', message: 'Cannot load Profiles.'}),
    {status: request.url.includes('/auth/me') ? 401 : 503, headers: {'Content-Type': 'application/json'}})));
  const store = testStore();
  render(<Provider store={store}><ToastHost/></Provider>);
  await store.dispatch(api.endpoints.me.initiate()).unwrap().catch(() => undefined);
  expect(screen.queryByRole('alert')).toBeNull();
  await store.dispatch(api.endpoints.profiles.initiate('')).unwrap().catch(() => undefined);
  expect(screen.getByRole('alert').textContent).toContain('Cannot load Profiles.');
  await store.dispatch(api.endpoints.profiles.initiate('', {forceRefetch: true})).unwrap().catch(() => undefined);
  expect(screen.getAllByRole('alert')).toHaveLength(1);
});

it('treats a blocked browser print window as an error rather than a successful export', () => {
  expect(resultNotification('Print window was blocked.').payload.type).toBe('error');
  expect(resultNotification('Print preview opened.').payload.type).toBe('success');
});
