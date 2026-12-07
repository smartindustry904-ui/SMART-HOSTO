import React, { useState, useEffect } from 'react';
import { Bell, BellOff } from 'lucide-react';
import {
  isDesktopNotificationSupported,
  getDesktopNotificationPermission,
  isDesktopNotificationsEnabled,
  toggleDesktopNotifications,
  subscribeDesktopNotificationPref,
} from '../../src/utils/desktopNotifications';

interface DesktopNotificationToggleProps {
  variant?: 'pill' | 'compact';
  theme?: 'light' | 'dark';
  className?: string;
}

export const DesktopNotificationToggle: React.FC<DesktopNotificationToggleProps> = ({
  variant = 'compact',
  theme = 'light',
  className = '',
}) => {
  const [supported] = useState(() => isDesktopNotificationSupported());
  const [enabled, setEnabled] = useState(() => isDesktopNotificationsEnabled());
  const [permission, setPermission] = useState(() => getDesktopNotificationPermission());

  useEffect(() => {
    const sync = () => {
      setEnabled(isDesktopNotificationsEnabled());
      setPermission(getDesktopNotificationPermission());
    };
    return subscribeDesktopNotificationPref(sync);
  }, []);

  if (!supported) return null;

  const handleClick = async () => {
    const res = await toggleDesktopNotifications();
    setEnabled(res.enabled);
    setPermission(res.permission);

    if (res.permission === 'denied') {
      window.dispatchEvent(
        new CustomEvent('app-notification', {
          detail: {
            message: 'Notifications bloquées par le navigateur/Windows. Autorisez-les dans les paramètres du site.',
            type: 'error',
          },
        })
      );
    }
  };

  const isDark = theme === 'dark';
  const title =
    permission === 'denied'
      ? 'Notifications bureau bloquées (autoriser dans le navigateur)'
      : enabled
      ? 'Notifications bureau Windows actives (cliquer pour couper)'
      : 'Activer les notifications bureau Windows';

  if (variant === 'pill') {
    return (
      <button
        type="button"
        onClick={handleClick}
        title={title}
        className={`w-11 h-11 rounded-2xl flex items-center justify-center transition-all border cursor-pointer ${
          enabled
            ? 'bg-emerald-500/15 text-emerald-500 dark:text-emerald-300 border-emerald-400/40 shadow-[0_0_12px_rgba(16,185,129,0.2)]'
            : isDark
            ? 'bg-gradient-to-b from-zinc-800 to-zinc-900 text-zinc-400 hover:text-white border-white/15'
            : 'bg-white text-slate-500 hover:text-blue-600 border-slate-200/90 shadow-sm'
        } ${className}`}
      >
        {enabled ? <Bell size={19} /> : <BellOff size={19} />}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      title={title}
      className={`inline-flex items-center justify-center h-7 w-7 rounded-xl border transition-all cursor-pointer ${
        enabled
          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-400/40'
          : isDark
          ? 'bg-zinc-800/90 text-zinc-400 hover:text-zinc-100 border-white/15'
          : 'bg-white text-slate-500 hover:text-blue-600 border-slate-200/90'
      } ${className}`}
    >
      {enabled ? <Bell size={13} /> : <BellOff size={13} />}
    </button>
  );
};
