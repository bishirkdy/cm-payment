import {useEffect} from 'react';
import {useDispatch, useSelector} from 'react-redux';
import {dismissNotification, type Notification, type NotificationState} from '../notifications';

function Toast({item}: {item: Notification}) {
  const dispatch = useDispatch();
  useEffect(() => {
    const timer = window.setTimeout(() => dispatch(dismissNotification(item.id)), 5000);
    return () => window.clearTimeout(timer);
  }, [dispatch, item.id]);
  return <div className={`cm-toast cm-toast--${item.type}`} role={item.type === 'error' ? 'alert' : 'status'}>
    <span>{item.message}</span>
    <button type="button" aria-label={`Dismiss ${item.type} notification`} onClick={() => dispatch(dismissNotification(item.id))}>×</button>
  </div>;
}

export function ToastHost() {
  const items = useSelector((state: {notifications: NotificationState}) => state.notifications.items);
  return <div className="cm-toast-stack" aria-label="Notifications">{items.map(item => <Toast key={item.id} item={item}/>)}</div>;
}
