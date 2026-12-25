import {createSlice, isFulfilled, isRejected, type Middleware} from '@reduxjs/toolkit';

export type Notification = {id: string; type: 'success' | 'error'; message: string};
export type NotificationState = {items: Notification[]};

const notifications = createSlice({
  name: 'notifications',
  initialState: {items: []} as NotificationState,
  reducers: {
    addNotification(state, action: {payload: Notification}) {
      state.items = [...state.items, action.payload].slice(-3);
    },
    dismissNotification(state, action: {payload: string}) {
      state.items = state.items.filter(item => item.id !== action.payload);
    },
  },
});

export const {addNotification, dismissNotification} = notifications.actions;
export const notificationsReducer = notifications.reducer;

const specialSuccess: Record<string, string> = {
  login: 'Logged in', logout: 'Logged out', switchDepartment: 'Department switched',
  receive: 'Payment received', assignDepartments: 'Department assignments saved',
  renameDepartment: 'Department configuration saved', provisionUser: 'Staff account created',
  authorizeUrgentIssue: 'Urgent Book Issue authorized',
};

export function successMessage(endpoint: string): string {
  if (specialSuccess[endpoint]) return specialSuccess[endpoint];
  const words = endpoint.replace(/([a-z])([A-Z])/g, '$1 $2');
  const match = /^(create|save|update|add|delete|complete|configure|generate|move|edit|cancel|pay|return|attach|done|revise|receive|unmap|map)(.*)$/.exec(endpoint);
  if (!match) return `${words[0]?.toUpperCase() ?? ''}${words.slice(1)} completed`;
  const label = match[2].replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  const verb: Record<string, string> = {create: 'created', save: 'saved', update: 'updated', add: 'added', delete: 'deleted',
    complete: 'completed', configure: 'configured', generate: 'generated', move: 'updated', edit: 'updated', cancel: 'cancelled',
    pay: 'paid', return: 'returned', attach: 'attached', done: 'completed', revise: 'revised', receive: 'received',
    unmap: 'unmapped', map: 'mapped'};
  return `${label || 'Operation'} ${verb[match[1]]}`;
}

export function failureMessage(reason: unknown): string {
  if (reason && typeof reason === 'object') {
    const error = reason as {status?: unknown; data?: {message?: string; code?: string}};
    if (typeof error.data?.message === 'string' && error.data.message) return error.data.message;
    if (typeof error.data?.code === 'string') {
      const words = error.data.code.replaceAll('_', ' ').toLowerCase();
      return words[0].toUpperCase() + words.slice(1);
    }
    if (error.status === 'FETCH_ERROR' || error.status === 'TIMEOUT_ERROR') return 'Cannot reach the server. Check your connection and try again.';
    if (error.status === 409) return 'Conflict. Reload and try again.';
  }
  return 'The operation failed. Please try again.';
}

let nextId = 0;
export function showNotification(type: Notification['type'], message: string) {
  return addNotification({id: String(++nextId), type, message});
}

export function resultNotification(message: string) {
  return showNotification(/blocked|cancelled|unavailable|allow pop-ups/i.test(message) ? 'error' : 'success', message);
}

const recentQueryErrors = new Map<string, number>();
export const notificationMiddleware: Middleware = store => next => action => {
  const result = next(action);
  if (isFulfilled(action) || isRejected(action)) {
    const arg = action.meta.arg as {type?: string; endpointName?: string};
    if (!arg?.endpointName || (isRejected(action) && (action.meta.aborted || action.meta.condition))) return result;
    const queryFailure = arg.type === 'query' && isRejected(action) && arg.endpointName !== 'me';
    if (arg.type !== 'mutation' && !queryFailure) return result;
    if (queryFailure) {
      const payload = 'payload' in action ? action.payload as {status?: unknown} | undefined : undefined;
      if (payload?.status === 401) return result;
      const now = Date.now();
      if (now - (recentQueryErrors.get(arg.endpointName) ?? 0) < 10_000) return result;
      recentQueryErrors.set(arg.endpointName, now);
    }
    if (isFulfilled(action) && /Export$/.test(arg.endpointName)) return result;
    const type = isFulfilled(action) ? 'success' : 'error';
    const message = type === 'success' ? successMessage(arg.endpointName)
      : failureMessage('payload' in action ? action.payload : undefined);
    store.dispatch(showNotification(type, message));
  }
  return result;
};
